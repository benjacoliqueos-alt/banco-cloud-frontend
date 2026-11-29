import { Component, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Api, Comprobante, message } from '../core/api';

@Component({selector:'app-receipt',imports:[DatePipe],template:`
  <section class="receipt" aria-label="Comprobante de inscripción">
    <button class="text-button" (click)="load()" [disabled]="busy()">{{busy()?'Consultando…':receipt()?'Actualizar comprobante ↻':'Consultar comprobante →'}}</button>
    @if(error()){<p role="alert">{{error()}}</p>}
    @if(receipt();as item){
      @if(item.estado==='GENERADO'){
        <div role="status"><span class="badge active">Comprobante generado</span><p>Folio: <code>{{item.folio}}</code></p><p>{{item.generado | date:'dd/MM/yyyy HH:mm'}}</p></div>
      } @else {
        <p role="status"><span class="badge pending">Pendiente</span> Todavía no hay un comprobante disponible. Puedes volver a consultar; no necesitas inscribirte otra vez.</p>
      }
    }
  </section>`,styles:[`.receipt{margin-top:16px;padding-top:12px;border-top:1px solid var(--line)}p{font-size:12px;overflow-wrap:anywhere}code{overflow-wrap:anywhere}`]})
export class Receipt {
  readonly inscriptionId=input.required<string>();
  private readonly api=inject(Api);
  readonly receipt=signal<Comprobante|null>(null);readonly busy=signal(false);readonly error=signal('');
  async load(){
    if(this.busy()) return;
    this.busy.set(true);this.error.set('');this.receipt.set(null);
    try{this.receipt.set(await this.api.get<Comprobante>('/inscripciones/'+encodeURIComponent(this.inscriptionId())+'/comprobante'));}
    catch(e){this.error.set(message(e));}finally{this.busy.set(false);}
  }
}
