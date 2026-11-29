// Prueba exclusiva del entorno local EP3. Nunca usa credenciales de AWS.
import { chromium, expect } from '@playwright/test';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const accounts=JSON.parse(await readFile(new URL('../../banco-cloud-backend/infra/local/secrets/cuentas-locales.json',import.meta.url),'utf8'));
const output=new URL('../tmp/evidencias-locales/',import.meta.url);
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
try{
  const admin=await login(accounts.admin);
  await expect(admin.page).toHaveURL(/admin\/beneficios/);
  console.log('PASS login ADMIN con Authorization Code + PKCE desde Angular');
  const client=await login(accounts.cliente);
  let profile;
  const profileResponse=await client.context.request.get(base+'/api/usuarios/me',{headers:{Authorization:client.token()}});
  if(profileResponse.status()===404){
    await client.page.getByRole('button',{name:/Solicitar acceso/}).click();
    await expect(client.page.getByText('En revisión',{exact:true})).toBeVisible();
  }
  profile=await call(client,'GET','/usuarios/me');
  if(profile.estado==='PENDIENTE')await call(admin,'PATCH','/usuarios/'+profile.usuarioSub+'/aprobar');
  if(profile.estado==='INACTIVO')await call(admin,'PATCH','/usuarios/'+profile.usuarioSub+'/reactivar');
  await call(client,'GET','/mensajeria/queues',undefined,403);
  const unauthorized=await client.context.request.get(base+'/api/mensajeria/queues');
  expect(unauthorized.status()).toBe(401);
  console.log('PASS cliente registrado/aprobado; API devuelve 401 sin token y 403 con rol CLIENTE');
  const stamp=Date.now();
  const benefit=await call(admin,'POST','/beneficios',{nombre:'Prueba EP3 '+stamp,descripcion:'Beneficio de prueba local de mensajeria',descuento:15},201);
  await client.page.locator('nav').getByRole('link',{name:/Explorar beneficios/}).click();
  const card=client.page.locator('article').filter({hasText:benefit.nombre});
  await card.getByRole('button',{name:/Inscribirme/}).click();
  await client.page.getByRole('button',{name:'Confirmar inscripción',exact:true}).click();
  await expect(client.page.getByRole('status')).toContainText('Ya estás inscrito');
  const inscriptions=await call(client,'GET','/inscripciones/me');
  const inscription=inscriptions.contenido.find(i=>i.beneficioId===benefit.id);
  expect(inscription).toBeTruthy();
  await expect.poll(async()=> (await call(client,'GET','/inscripciones/'+inscription.id+'/comprobante')).estado,{timeout:30000}).toBe('GENERADO');
  await client.page.locator('nav').getByRole('link',{name:/Mis inscripciones/}).click();
  const ticket=client.page.locator('article').filter({hasText:benefit.id});
  await ticket.getByRole('button',{name:/Consultar comprobante/}).click();
  await expect(ticket.getByText('Comprobante generado',{exact:true})).toBeVisible();
  await client.page.screenshot({path:fileURLToPath(new URL('comprobante.png',output)),fullPage:true});
  console.log('PASS inscripcion desde UI -> PostgreSQL/outbox -> RabbitMQ -> comprobante visible');
  await admin.page.locator('nav').getByRole('link',{name:'Mensajería',exact:true}).click();
  await expect(admin.page.getByRole('heading',{name:'Conecta la mensajería.'})).toBeVisible();
  const name='banco.admin.ui'+stamp;
  await admin.page.getByLabel('Nombre de cola',{exact:true}).fill(name);
  await admin.page.getByRole('button',{name:'Crear cola',exact:true}).click();
  await expect(admin.page.getByRole('status')).toContainText('Cola creada');
  await admin.page.getByLabel('Nombre de exchange',{exact:true}).fill(name);
  await admin.page.getByLabel('Tipo de enrutamiento').selectOption('topic');
  await admin.page.getByRole('button',{name:'Crear exchange',exact:true}).click();
  await expect(admin.page.getByRole('status')).toContainText('Exchange creado');
  await admin.page.getByLabel('Exchange de origen').selectOption(name);
  await admin.page.getByLabel('Cola de destino').selectOption(name);
  await admin.page.getByLabel('Routing key',{exact:true}).fill('evento.#');
  await admin.page.getByRole('button',{name:'Crear binding',exact:true}).click();
  await expect(admin.page.getByRole('status')).toContainText('Binding creado');
  await admin.page.getByRole('button',{name:'Consultar bindings',exact:true}).click();
  await expect(admin.page.getByRole('button',{name:'Eliminar binding',exact:true})).toBeVisible();
  await admin.page.screenshot({path:fileURLToPath(new URL('mensajeria.png',output)),fullPage:true});
  await admin.page.setViewportSize({width:390,height:844});
  expect(await admin.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await admin.page.screenshot({path:fileURLToPath(new URL('mensajeria-movil.png',output)),fullPage:true});
  await admin.page.getByRole('button',{name:'Eliminar binding',exact:true}).click();
  await admin.page.getByRole('button',{name:'Confirmar eliminación',exact:true}).click();
  await expect(admin.page.getByRole('status')).toContainText('Recurso eliminado');
  await call(admin,'DELETE','/mensajeria/queues/'+name,undefined,204);
  await call(admin,'DELETE','/mensajeria/exchanges/'+name,undefined,204);
  console.log('PASS panel RabbitMQ: crear cola/exchange/binding, eliminar binding topic y recursos propios; viewport movil sin overflow');
  await client.page.getByRole('button',{name:/Salir/}).click();
  await expect(client.page.getByRole('button',{name:/Ingresar a mi cuenta/})).toBeVisible({timeout:20000});
  console.log('PASS logout con retorno a localhost:4200');
  console.log('Resultado: recorrido local completo aprobado. Beneficio/inscripcion de prueba conservados como evidencia.');
} finally {await browser.close();}
