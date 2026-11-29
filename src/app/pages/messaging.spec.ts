import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { describe,it,expect,vi,beforeEach } from 'vitest';
import { Api } from '../core/api';
import { AdminMessaging,bindingQuery } from './admin-messaging';
import { Receipt } from './receipt';

describe('Administración de mensajería',()=>{
  let api:{get:ReturnType<typeof vi.fn>;post:ReturnType<typeof vi.fn>;delete:ReturnType<typeof vi.fn>};
  beforeEach(()=>{api={get:vi.fn().mockResolvedValue([]),post:vi.fn().mockResolvedValue({}),delete:vi.fn().mockResolvedValue(null)};
    TestBed.configureTestingModule({providers:[{provide:Api,useValue:api}]});});
  async function setup(){const fixture=TestBed.createComponent(AdminMessaging);await fixture.whenStable();fixture.detectChanges();return fixture;}
  it('muestra listas vacías sin inventar recursos',async()=>{const f=await setup();expect(f.nativeElement.textContent).toContain('No hay colas');expect(f.nativeElement.textContent).toContain('No hay exchanges');});
  it('no crea nombres fuera del espacio ni límites fraccionarios',async()=>{const f=await setup();f.componentInstance.queueName='amq.demo';await f.componentInstance.createQueue();f.componentInstance.queueName='banco.admin.demo';f.componentInstance.maxLength=1.5;await f.componentInstance.createQueue();expect(api.post).not.toHaveBeenCalled();});
  it('crea cola con contrato backend',async()=>{const f=await setup();f.componentInstance.queueName='banco.admin.demo';await f.componentInstance.createQueue();expect(api.post).toHaveBeenCalledWith('/mensajeria/queues',{name:'banco.admin.demo',maxLength:100});});
  it('exige confirmación antes de borrar',async()=>{const f=await setup();f.componentInstance.ask('queues','banco.admin.demo');expect(api.delete).not.toHaveBeenCalled();await f.componentInstance.confirmRemoval();expect(api.delete).toHaveBeenCalledWith('/mensajeria/queues/banco.admin.demo');expect(f.componentInstance.removal()).toBeNull();});
  it('permite cancelar sin borrar',async()=>{const f=await setup();f.componentInstance.ask('queues','banco.admin.demo');f.componentInstance.removal.set(null);await f.componentInstance.confirmRemoval();expect(api.delete).not.toHaveBeenCalled();});
  it('conserva recurso y explica el rechazo por cola ocupada',async()=>{const f=await setup();api.delete.mockRejectedValue(new HttpErrorResponse({status:409}));f.componentInstance.ask('queues','banco.admin.demo');await f.componentInstance.confirmRemoval();expect(f.componentInstance.error()).toContain('contener mensajes');expect(f.componentInstance.removal()).not.toBeNull();});
  it('codifica la clave topic sin convertirla en fragmento',()=>{const query=bindingQuery('banco.admin.e','banco.admin.q','evento.#');expect(query).toContain('evento.%23');expect(new URLSearchParams(query).get('routingKey')).toBe('evento.#');});
  it('envía clave vacía en fanout',async()=>{const f=await setup();const c=f.componentInstance;c.exchanges.set([{name:'banco.admin.e',type:'fanout'}]);c.exchange='banco.admin.e';c.queue='banco.admin.q';c.routingKey='evento';c.pairChanged();await c.createBinding();expect(api.post).toHaveBeenCalledWith('/mensajeria/bindings',{exchange:'banco.admin.e',queue:'banco.admin.q',routingKey:''});});
  it('distingue creación exitosa de fallo al refrescar',async()=>{const f=await setup();api.get.mockRejectedValue(new HttpErrorResponse({status:503}));f.componentInstance.queueName='banco.admin.demo';await f.componentInstance.createQueue();expect(f.componentInstance.note()).toContain('Cola creada');expect(f.componentInstance.error()).toContain('no repitas');});
  it('no muestra estado vacío si falló la conexión',async()=>{api.get.mockRejectedValue(new HttpErrorResponse({status:503}));const f=await setup();expect(f.componentInstance.loaded()).toBe(false);expect(f.nativeElement.textContent).toContain('no está disponible');expect(f.nativeElement.textContent).not.toContain('No hay colas');});
});

describe('Comprobantes',()=>{
  const api={get:vi.fn()};
  beforeEach(()=>{api.get.mockReset();TestBed.configureTestingModule({providers:[{provide:Api,useValue:api}]});});
  function setup(){const f=TestBed.createComponent(Receipt);f.componentRef.setInput('inscriptionId','inscripcion-1');f.detectChanges();return f;}
  it('solo consulta al solicitarlo y muestra pendiente',async()=>{const f=setup();expect(api.get).not.toHaveBeenCalled();api.get.mockResolvedValue({estado:'PENDIENTE',inscripcionId:'inscripcion-1'});await f.componentInstance.load();f.detectChanges();expect(api.get).toHaveBeenCalledWith('/inscripciones/inscripcion-1/comprobante');expect(f.nativeElement.textContent).toContain('Pendiente');});
  it('muestra folio generado',async()=>{api.get.mockResolvedValue({estado:'GENERADO',inscripcionId:'inscripcion-1',folio:'BC-123',generado:'2026-10-26T12:00:00Z'});const f=setup();await f.componentInstance.load();f.detectChanges();expect(f.nativeElement.textContent).toContain('BC-123');});
  it('error de API no se presenta como pendiente',async()=>{api.get.mockRejectedValue(new HttpErrorResponse({status:403}));const f=setup();await f.componentInstance.load();f.detectChanges();expect(f.nativeElement.textContent).toContain('No tienes acceso');expect(f.nativeElement.textContent).not.toContain('Pendiente');});
});
