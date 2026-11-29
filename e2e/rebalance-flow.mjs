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
const {spawn}=await import('node:child_process');
const {openSync,closeSync}=await import('node:fs');
const {writeFile}=await import('node:fs/promises');
const backend=fileURLToPath(new URL('../../banco-cloud-backend/',import.meta.url));
const settings=Object.fromEntries((await readFile(new URL('../../banco-cloud-backend/infra/local/.env',import.meta.url),'utf8')).split(/\r?\n/).filter(l=>l.includes('=')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1)]));
const destination=new URL('../tmp/evidencias-reequilibrio/',import.meta.url);
await mkdir(destination,{recursive:true});
const log=openSync(new URL('segunda-instancia.log',destination),'w');
let child;let ended;
const proof={};
const groupPath='/kafka/groups/banco-analitica-v1';
function assigned(g){return g.members.flatMap(m=>m.partitions);}
function assertAssignments(g){const p=assigned(g);expect(p.length).toBe(6);expect(new Set(p).size).toBe(6);expect(g.state).toBe('Stable');}
try{
 const admin=await login(accounts.admin);
 proof.before=await call(admin,'GET',groupPath);assertAssignments(proof.before);
 const ids=new Set(proof.before.members.map(m=>m.id));
 child=spawn('java',['-Xms64m','-Xmx256m','-jar',backend+'/ms-analitica/target/ms-analitica-0.1.0-SNAPSHOT.jar','--server.port=18086','--banco.streaming.concurrency=1'],{cwd:backend,windowsHide:true,stdio:['ignore',log,log],env:{...process.env,SERVER_ADDRESS:'127.0.0.1',DB_URL:'jdbc:postgresql://127.0.0.1:5435/banco_local?currentSchema=analitica',DB_USERNAME:'banco_local',DB_PASSWORD:settings.LOCAL_DB_PASSWORD,KEYCLOAK_ISSUER:'http://localhost:8080/realms/banco-cloud',KEYCLOAK_JWKS:'http://localhost:8080/realms/banco-cloud/protocol/openid-connect/certs',KAFKA_BOOTSTRAP_SERVERS:'localhost:19092,localhost:19093,localhost:19094'}});
 ended=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
 await expect.poll(async()=>{const g=await call(admin,'GET',groupPath);return g.state==='Stable'&&g.members.length===proof.before.members.length+2&&g.members.some(m=>!ids.has(m.id)&&m.partitions.length>0);},{timeout:90000,intervals:[1000,2000]}).toBe(true);
 proof.scaled=await call(admin,'GET',groupPath);assertAssignments(proof.scaled);
 const benefit=await call(admin,'POST','/beneficios',{nombre:'Reequilibrio '+Date.now(),descripcion:'Dos instancias consumidoras del mismo grupo',descuento:8},201);
 await expect.poll(async()=>(await call(admin,'GET','/analitica/resumen')).beneficios.some(b=>b.beneficioId===benefit.id),{timeout:30000}).toBe(true);
 console.log('PASS segunda instancia recibe particiones; seis asignaciones unicas y nuevo evento procesado');
 child.kill();await ended;child=null;
 await expect.poll(async()=>{const g=await call(admin,'GET',groupPath);return g.state==='Stable'&&g.members.length===proof.before.members.length&&g.offsets.every(o=>o.lag===0);},{timeout:90000,intervals:[1000,2000]}).toBe(true);
 proof.recovered=await call(admin,'GET',groupPath);assertAssignments(proof.recovered);
 expect(proof.recovered.members.every(m=>ids.has(m.id))).toBe(true);
 console.log('PASS al detener segunda instancia, grupo original recupera seis particiones con lag cero');
 proof.checkedAt=new Date().toISOString();await writeFile(new URL('resultados.json',destination),JSON.stringify(proof,null,2));
}finally{if(child){child.kill();await ended.catch(()=>{});}closeSync(log);await browser.close();}
