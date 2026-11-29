// Prueba exclusiva del entorno local EV3. Nunca usa credenciales de AWS.
import { chromium, expect } from '@playwright/test';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const accounts=JSON.parse(await readFile(new URL('../../banco-cloud-backend/infra/local/secrets/cuentas-locales.json',import.meta.url),'utf8'));
const output=new URL('../tmp/evidencias-streaming/',import.meta.url);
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
try {
  const admin=await login(accounts.admin);
  const client=await login(accounts.cliente);
  await call(client,'GET','/kafka/topics',undefined,403);
  await call(client,'GET','/analitica/resumen',undefined,403);
  const cluster=await call(admin,'GET','/kafka/cluster');expect(cluster.brokers).toHaveLength(3);
  for(const name of ['banco.inscripciones.v1','banco.beneficios.v1']){
    const topic=await call(admin,'GET','/kafka/topics/'+name);expect(topic.partitions).toHaveLength(3);
    for(const p of topic.partitions){expect(p.replicas).toHaveLength(3);expect(p.isr).toHaveLength(3);}
  }
  console.log('PASS seguridad y dos topicos con 3 particiones, 3 replicas e ISR=3');
  const stamp=Date.now();
  const benefit=await call(admin,'POST','/beneficios',{nombre:'Streaming '+stamp,descripcion:'Beneficio de prueba de analitica',descuento:25},201);
  await expect.poll(async()=>{const s=await call(admin,'GET','/analitica/resumen');return s.beneficios.some(b=>b.beneficioId===benefit.id);},{timeout:60000}).toBe(true);
  let profile;
  const me=await client.context.request.get(base+'/api/usuarios/me',{headers:{Authorization:client.token()}});
  if(me.status()===404){await client.page.getByRole('button',{name:/Solicitar acceso/}).click();await expect(client.page.getByText('En revisión',{exact:true})).toBeVisible();}
  profile=await call(client,'GET','/usuarios/me');
  if(profile.estado==='PENDIENTE')await call(admin,'PATCH','/usuarios/'+profile.usuarioSub+'/aprobar');
  if(profile.estado==='INACTIVO')await call(admin,'PATCH','/usuarios/'+profile.usuarioSub+'/reactivar');
  const inscription=await call(client,'POST','/inscripciones',{beneficioId:benefit.id},201);
  await expect.poll(async()=>(await call(client,'GET','/inscripciones/'+inscription.id+'/comprobante')).estado,{timeout:60000}).toBe('GENERADO');
  await expect.poll(async()=>(await call(admin,'GET','/analitica/resumen')).beneficios.find(b=>b.beneficioId===benefit.id)?.inscripciones,{timeout:60000}).toBe(1);
  console.log('PASS inscripcion real -> outbox RabbitMQ -> comprobante y outbox Kafka -> analitica');
  await call(admin,'PATCH','/beneficios/'+benefit.id+'/disponibilidad',{disponible:false});
  await expect.poll(async()=>(await call(admin,'GET','/analitica/resumen')).beneficios.find(b=>b.beneficioId===benefit.id)?.disponible,{timeout:60000}).toBe(false);
  console.log('PASS cambio de disponibilidad se propaga por segundo topico');
  await admin.page.goto(base+'/admin/analitica');
  await expect(admin.page.getByRole('heading',{name:benefit.nombre,exact:true})).toBeVisible({timeout:30000});
  await admin.page.screenshot({path:fileURLToPath(new URL('analitica-desktop.png',output)),fullPage:true});
  await admin.page.setViewportSize({width:390,height:844});
  expect(await admin.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await admin.page.screenshot({path:fileURLToPath(new URL('analitica-mobile.png',output)),fullPage:true});
  await admin.page.setViewportSize({width:1440,height:1000});
  await admin.page.goto(base+'/admin/kafka');
  await expect(admin.page.getByRole('heading',{name:'Controla el flujo.'})).toBeVisible();
  const name='banco.admin.e2e-'+stamp;
  await admin.page.getByLabel('Nombre del tópico',{exact:true}).fill(name);
  await admin.page.getByRole('button',{name:'Crear tópico',exact:true}).click();
  await expect(admin.page.getByRole('status')).toContainText('Tópico creado',{timeout:30000});
  await admin.page.getByLabel('Tópico',{exact:true}).selectOption(name);
  await admin.page.getByLabel('Retención en horas',{exact:true}).fill('48');
  await admin.page.getByLabel('Política de limpieza',{exact:true}).selectOption('compact,delete');
  await admin.page.getByRole('button',{name:'Guardar configuración'}).click();
  await expect(admin.page.getByRole('status')).toContainText('Configuración actualizada');
  expect((await call(admin,'GET','/kafka/topics/'+name)).configs['retention.ms']).toBe('172800000');
  await admin.page.getByLabel('Nuevo total').fill('4');await admin.page.getByRole('button',{name:'Ampliar',exact:true}).click();
  await expect(admin.page.getByRole('status')).toContainText('Particiones ampliadas');
  expect((await call(admin,'GET','/kafka/topics/'+name)).partitions).toHaveLength(4);
  await call(admin,'DELETE','/kafka/topics/banco.inscripciones.v1',undefined,400);
  await admin.page.getByRole('button',{name:'Eliminar tópico',exact:true}).click();
  await admin.page.getByRole('button',{name:'Confirmar eliminación',exact:true}).click();
  await expect(admin.page.getByRole('status')).toContainText('Tópico eliminado');
  console.log('PASS CRUD topicos: crear, configurar, aumentar particiones y eliminar desde Angular; negocio protegido');
  await admin.page.getByLabel('Tópico',{exact:true}).selectOption('banco.inscripciones.v1');
  await admin.page.getByLabel('Grupo de consumidores').selectOption('banco-analitica-v1');
  for(const group of ['banco-analitica-v1','banco-auditoria-v1']){
    await expect.poll(async()=>{const g=await call(admin,'GET','/kafka/groups/'+group);return g.offsets.reduce((n,o)=>n+o.lag,0);},{timeout:60000}).toBe(0);
    const g=await call(admin,'GET','/kafka/groups/'+group);expect(g.members.length).toBeGreaterThan(0);expect(g.offsets.length).toBe(6);
  }
  await admin.page.screenshot({path:fileURLToPath(new URL('kafka-desktop.png',output)),fullPage:true});
  await admin.page.setViewportSize({width:390,height:844});
  expect(await admin.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await admin.page.screenshot({path:fileURLToPath(new URL('kafka-mobile.png',output)),fullPage:true});
  console.log('PASS grupos independientes, seis offsets por grupo, lag cero y vistas desktop/mobile');
  const ui=await browser.newPage({viewport:{width:1440,height:1000}});await ui.goto('http://localhost:8090');
  await ui.getByRole('link',{name:'Topics',exact:true}).click();
  await expect(ui.getByText('banco.inscripciones.v1',{exact:true})).toBeVisible({timeout:30000});
  await ui.screenshot({path:fileURLToPath(new URL('kafka-ui.png',output)),fullPage:true});
  console.log('PASS Kafka UI disponible con topicos reales');
} finally {await browser.close();}
