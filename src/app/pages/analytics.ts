import { Component, inject, signal, OnDestroy } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { Api, message } from '../core/api';

interface Demand {beneficioId:string;nombre:string;inscripciones:number;disponible:boolean;descuento?:number}
interface Summary {totalInscripciones:number;totalBeneficios:number;eventosAuditados:number;consultadoEn:string;beneficios:Demand[]}
@Component({selector:'app-analytics',imports:[DatePipe,DecimalPipe],styleUrl:'./streaming.css',template:`
  <div class="page-heading"><div><p class="eyebrow">INTELIGENCIA DE BENEFICIOS</p><h1>Observa lo que <em>importa.</em></h1><p>La demanda de tus beneficios, actualizada cada cinco segundos.</p></div><button class="button secondary" [disabled]="busy()" (click)="refresh()">Actualizar</button></div>
  @if(error()){<p class="notice error" role="alert">{{error()}}</p>}
  @if(data();as s){
    <section class="metrics" aria-label="Resumen de actividad">
      <article class="metric main"><span>INSCRIPCIONES RECIBIDAS</span><strong>{{s.totalInscripciones|number}}</strong><small>Eventos únicos procesados</small></article>
      <article class="metric"><span>CATÁLOGO OBSERVADO</span><strong>{{s.totalBeneficios|number}}</strong><small>Beneficios sincronizados</small></article>
      <article class="metric"><span>EVENTOS AUDITADOS</span><strong>{{s.eventosAuditados|number}}</strong><small>Seguimiento independiente</small></article>
    </section>
    <div class="section-heading"><h2>Demanda por beneficio</h2><span class="count-label">Consulta: {{s.consultadoEn|date:'HH:mm:ss'}}</span></div>
    <section class="stream-panel">
      @for(row of s.beneficios;track row.beneficioId){
        <article class="demand-row"><div><h3>{{row.nombre}}</h3><span class="badge" [class.active]="row.disponible">{{row.disponible?'Disponible':'No disponible'}}</span></div><div class="demand-value"><strong>{{row.inscripciones|number}}</strong><span>inscripciones</span><div class="bar" aria-hidden="true"><i [style.width.%]="s.totalInscripciones?100*row.inscripciones/s.totalInscripciones:0"></i></div></div></article>
      }@empty{<div class="empty-state"><h3>Aún no hay actividad.</h3><p>Los nuevos beneficios e inscripciones aparecerán aquí cuando se procesen.</p></div>}
    </section>
    <p class="stream-note">Esta vista refleja los eventos recibidos desde que se activó la integración. La sincronización puede tardar unos segundos.</p>
  }@else if(!error()){<p role="status">Cargando actividad…</p>}
`})
export class Analytics implements OnDestroy {
  private readonly api=inject(Api);readonly data=signal<Summary|null>(null);readonly error=signal('');readonly busy=signal(false);
  private readonly timer=setInterval(()=>void this.refresh(),5000);
  constructor(){void this.refresh();}
  async refresh(){if(this.busy())return;this.busy.set(true);try{this.data.set(await this.api.get<Summary>('/analitica/resumen'));this.error.set('');}catch(e){this.error.set(message(e));}finally{this.busy.set(false);}}
  ngOnDestroy(){clearInterval(this.timer);}
}
