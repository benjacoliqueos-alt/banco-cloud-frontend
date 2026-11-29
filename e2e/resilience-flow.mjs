// Prueba exclusiva del entorno local EV3. Nunca usa credenciales de AWS.
import { chromium, expect } from '@playwright/test';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const accounts=JSON.parse(await readFile(new URL('../../banco-cloud-backend/infra/local/secrets/cuentas-locales.json',import.meta.url),'utf8'));
const output=new URL('../tmp/evidencias-resiliencia/',import.meta.url);
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const base='http://localhost:4200';
await expect.poll(async()=>{try{return (await fetch(base+'/api/usuarios/me')).status;}catch{return 0;}},{timeout:45000}).toBe(401);
async function login(account){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const page=await context.newPage();let token='';
  page.on('request',req=>{if(req.url().startsWith(base+'/api/')) token=req.headers()['authorization']||token;});
  await page.goto(base);
  await page.getByRole('button',{name:/Ingresar a mi cuenta/}).click();
  await page.locator('#username').fill(account.username);
  await page.locator('#password').fill(account.password);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('button',{name:/Salir/})).toBeVisible({timeout:30000});
  await expect.poll(()=>token,{timeout:15000}).not.toBe('');
  const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
  expect(claims.sub).toBeTruthy();
  return {page,context,token:()=>token};
}
async function call(actor,method,path,data,expected=200){
  const response=await actor.context.request.fetch(base+'/api'+path,{method,headers:{Authorization:actor.token()},data});
  if(response.status()!==expected)throw new Error(method+' '+path+' devolvio '+response.status()+'; esperado '+expected+'; '+(response.headers()['www-authenticate']||''));
  const text=await response.text();return text?JSON.parse(text):null;
}
// Solo opera los contenedores banco-cloud-ev5 de este proyecto.
const {spawnSync}=await import('node:child_process');
const {writeFile}=await import('node:fs/promises');
const backend=fileURLToPath(new URL('../../banco-cloud-backend/',import.meta.url));
function docker(compose,args,input){const r=spawnSync('docker',['compose','-f',compose,...args],{cwd:backend,input,encoding:'utf8',timeout:90000,windowsHide:true});if(r.status!==0)throw new Error('Docker falló: '+r.stderr);return r.stdout.trim();}
function kafka(args,input){return docker('infra/kafka/compose.yaml',['exec','-T','kafka2',...args],input);}
function send(topic,key,value){kafka(['kafka-console-producer','--bootstrap-server','kafka2:29092','--topic',topic,'--property','parse.key=true','--property','key.separator=|','--producer-property','acks=all'],key+'|'+value+'\n');}
async function settle(admin){await expect.poll(async()=>{const g=await call(admin,'GET','/kafka/groups/banco-analitica-v1');return g.offsets.reduce((sum,o)=>sum+o.lag,0);},{timeout:60000}).toBe(0);}
const proof={};let stopped=false;
try{
  const admin=await login(accounts.admin);
  const raw=docker('infra/local/compose.yaml',['exec','-T','postgres','psql','-U','banco_local','-d','banco_local','-t','-A','-c','SELECT payload FROM inscripciones.kafka_outbox ORDER BY id DESC LIMIT 1']);
  const event=JSON.parse(raw);const before=await call(admin,'GET','/analitica/resumen');
  send('banco.inscripciones.v1',event.beneficioId,raw);
  await settle(admin);
  expect((await call(admin,'GET','/analitica/resumen')).totalInscripciones).toBe(before.totalInscripciones);
  proof.duplicate={before:before.totalInscripciones,after:(await call(admin,'GET','/analitica/resumen')).totalInscripciones};
  console.log('PASS reentrega real no duplica inscripciones');
  const countDlt=()=>kafka(['kafka-get-offsets','--bootstrap-server','kafka2:29092','--topic','banco.inscripciones.v1.dlt']).split('\n').reduce((n,line)=>n+Number(line.split(':').at(-1)||0),0);
  const dltBefore=countDlt();
  send('banco.inscripciones.v1',event.beneficioId,'{JSON-roto');
  send('banco.inscripciones.v1',event.beneficioId,JSON.stringify({...event,schemaVersion:99}));
  await expect.poll(countDlt,{timeout:60000,intervals:[1000,2000]}).toBeGreaterThanOrEqual(dltBefore+4);
  send('banco.inscripciones.v1',event.beneficioId,raw);
  await settle(admin);
  expect((await call(admin,'GET','/analitica/resumen')).totalInscripciones).toBe(before.totalInscripciones);
  proof.dlt={before:dltBefore,after:countDlt(),expectedAtLeast:4};
  console.log('PASS JSON roto y version invalida a DLT en ambos grupos; evento posterior procesado');
  docker('infra/kafka/compose.yaml',['stop','kafka1','zk1']);stopped=true;
  const benefit=await call(admin,'POST','/beneficios',{nombre:'Tolerancia '+Date.now(),descripcion:'Prueba con un broker y un ZooKeeper detenidos',descuento:10},201);
  await expect.poll(async()=> (await call(admin,'GET','/analitica/resumen')).beneficios.some(b=>b.beneficioId===benefit.id),{timeout:90000}).toBe(true);
  proof.duringFailure=await call(admin,'GET','/kafka/topics/banco.beneficios.v1');
  expect(proof.duringFailure.partitions.every(p=>p.isr.length===2)).toBe(true);
  console.log('PASS produccion y consumo con 1 broker y 1 ZooKeeper detenidos, ISR=2');
  docker('infra/kafka/compose.yaml',['start','zk1','kafka1']);
  await expect.poll(async()=>{const t=await call(admin,'GET','/kafka/topics/banco.beneficios.v1');return t.partitions.every(p=>p.isr.length===3);},{timeout:120000}).toBe(true);
  proof.recovered=await call(admin,'GET','/kafka/topics/banco.beneficios.v1');
  stopped=false;
  console.log('PASS broker recuperado; tres replicas sincronizadas otra vez');
  proof.groups={};for(const group of ['banco-analitica-v1','banco-auditoria-v1'])proof.groups[group]=await call(admin,'GET','/kafka/groups/'+group);
  proof.checkedAt=new Date().toISOString();await writeFile(new URL('resultados.json',output),JSON.stringify(proof,null,2));
}finally{if(stopped)docker('infra/kafka/compose.yaml',['start','zk1','kafka1']);await browser.close();}
