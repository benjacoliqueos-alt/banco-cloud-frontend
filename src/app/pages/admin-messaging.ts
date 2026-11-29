import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Api, message } from '../core/api';

interface Queue {name:string;type:string;messages?:number;consumers?:number}
interface Exchange {name:string;type:string}
interface Binding {routing_key:string;properties_key:string;arguments:Record<string,unknown>}
type Removal={kind:'queues'|'exchanges';name:string}|{kind:'bindings';name:string;exchange:string;queue:string;routingKey:string};
export const RESOURCE_PATTERN='banco\\.admin\\.[A-Za-z0-9][A-Za-z0-9._-]{0,79}';
export const bindingQuery=(exchange:string,queue:string,routingKey?:string)=>new URLSearchParams({exchange,queue,...(routingKey===undefined?{}:{routingKey})}).toString();

@Component({selector:'app-admin-messaging',imports:[FormsModule],templateUrl:'./admin-messaging.html',styleUrl:'./admin-messaging.css'})
export class AdminMessaging {
  private readonly api=inject(Api);
  readonly pattern=RESOURCE_PATTERN;
  readonly queues=signal<Queue[]>([]);readonly exchanges=signal<Exchange[]>([]);readonly bindings=signal<Binding[]>([]);
  readonly busy=signal(false);readonly error=signal('');readonly note=signal('');readonly loaded=signal(false);
  readonly bindingsLoaded=signal(false);readonly removal=signal<Removal|null>(null);
  queueName='banco.admin.';maxLength=100;exchangeName='banco.admin.';exchangeType='direct';
  exchange='';queue='';routingKey='';
  constructor(){void this.load();}
  private async refresh(){
    const [queues,exchanges]=await Promise.all([this.api.get<Queue[]>('/mensajeria/queues'),this.api.get<Exchange[]>('/mensajeria/exchanges')]);
    this.queues.set(queues);this.exchanges.set(exchanges);this.loaded.set(true);
    if(!queues.some(q=>q.name===this.queue)) this.queue='';
    if(!exchanges.some(e=>e.name===this.exchange)) this.exchange='';
    this.clearBindings();
  }
  async load(){if(this.busy())return;this.busy.set(true);this.error.set('');this.note.set('');
    try{await this.refresh();}catch(e){this.loaded.set(false);this.queues.set([]);this.exchanges.set([]);this.clearBindings();this.error.set(message(e));}finally{this.busy.set(false);}}
  private async mutate(action:()=>Promise<unknown>,success:string){
    if(this.busy())return;this.busy.set(true);this.error.set('');this.note.set('');
    try{await action();this.removal.set(null);this.note.set(success);
      try{await this.refresh();}catch{this.loaded.set(false);this.clearBindings();this.error.set('La operación se completó, pero no pudimos actualizar las listas. Pulsa Actualizar; no repitas la operación.');}
    }catch(e){this.error.set(e instanceof HttpErrorResponse && e.status===409?'RabbitMQ rechazó la operación: el recurso puede estar en uso, contener mensajes o tener otra configuración. No fuerces su eliminación.':message(e));}
    finally{this.busy.set(false);}
  }
  createQueue(){if(!new RegExp('^'+this.pattern+'$').test(this.queueName)||!Number.isInteger(this.maxLength)||this.maxLength<1||this.maxLength>100000)return;
    return this.mutate(()=>this.api.post('/mensajeria/queues',{name:this.queueName,maxLength:this.maxLength}),'Cola creada o configuración existente confirmada.');}
  createExchange(){if(!new RegExp('^'+this.pattern+'$').test(this.exchangeName)||!['direct','topic','fanout'].includes(this.exchangeType))return;
    return this.mutate(()=>this.api.post('/mensajeria/exchanges',{name:this.exchangeName,type:this.exchangeType}),'Exchange creado o configuración existente confirmada.');}
  isFanout(){return this.exchanges().find(e=>e.name===this.exchange)?.type==='fanout';}
  clearBindings(){this.bindings.set([]);this.bindingsLoaded.set(false);}
  pairChanged(){this.clearBindings();if(this.isFanout())this.routingKey='';}
  async loadBindings(){if(this.busy()||!this.exchange||!this.queue)return;this.busy.set(true);this.error.set('');this.clearBindings();
    try{this.bindings.set(await this.api.get<Binding[]>('/mensajeria/bindings?'+bindingQuery(this.exchange,this.queue)));this.bindingsLoaded.set(true);}
    catch(e){this.error.set(message(e));}finally{this.busy.set(false);}}
  createBinding(){if(!this.exchange||!this.queue||!/^[-A-Za-z0-9._*#]{0,128}$/.test(this.routingKey)||this.isFanout()&&this.routingKey!=='')return;
    return this.mutate(()=>this.api.post('/mensajeria/bindings',{exchange:this.exchange,queue:this.queue,routingKey:this.routingKey}),'Binding creado. Puedes consultar los enlaces del par seleccionado.');}
  ask(kind:'queues'|'exchanges',name:string){this.removal.set({kind,name});this.note.set('');}
  askBinding(binding:Binding){this.removal.set({kind:'bindings',name:binding.routing_key||'(sin clave)',exchange:this.exchange,queue:this.queue,routingKey:binding.routing_key});this.note.set('');}
  confirmRemoval(){const item=this.removal();if(!item)return;
    const path=item.kind==='bindings'?'/mensajeria/bindings?'+bindingQuery(item.exchange,item.queue,item.routingKey):'/mensajeria/'+item.kind+'/'+encodeURIComponent(item.name);
    return this.mutate(()=>this.api.delete(path),'Recurso eliminado.');}
}
