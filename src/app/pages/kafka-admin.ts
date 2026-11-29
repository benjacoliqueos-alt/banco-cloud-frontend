import { Component, inject, signal, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, message } from '../core/api';
interface Topic {name:string;partitions:{partition:number;leader:number;replicas:number[];isr:number[]}[];configs:Record<string,string>}
interface Group {groupId:string;state:string;members:{id:string;clientId:string;partitions:string[]}[];offsets:{topic:string;partition:number;committedOffset:number;endOffset:number;lag:number}[]}
@Component({selector:'app-kafka-admin',imports:[FormsModule],templateUrl:'./kafka-admin.html',styleUrl:'./streaming.css'})
export class KafkaAdmin implements OnDestroy {
  private readonly api=inject(Api);readonly topics=signal<string[]>([]);readonly groups=signal<string[]>([]);readonly brokers=signal(0);
  readonly detail=signal<Topic|null>(null);readonly group=signal<Group|null>(null);readonly busy=signal(false);readonly error=signal('');readonly note=signal('');readonly removal=signal('');
  topic='';groupId='';name='banco.admin.';partitions=3;retentionHours=24;cleanup='delete';editHours=24;editCleanup='delete';newPartitions=3;
  private readonly timer=setInterval(()=>{if(this.groupId&&!this.busy())void this.readGroup();},5000);
  constructor(){void this.refresh();}
  ngOnDestroy(){clearInterval(this.timer);}
  managed(){return /^banco\.admin\.[a-z0-9-]{1,60}$/.test(this.topic);}
  valid(){return /^banco\.admin\.[a-z0-9-]{1,60}$/.test(this.name)&&Number.isInteger(this.partitions)&&this.partitions>=1&&this.partitions<=12&&this.retentionHours>=1&&this.retentionHours<=720;}
  async refresh(){try{const [topics,groups,cluster]=await Promise.all([this.api.get<string[]>('/kafka/topics'),this.api.get<string[]>('/kafka/groups'),this.api.get<{brokers:unknown[]}>('/kafka/cluster')]);this.topics.set(topics);this.groups.set(groups);this.brokers.set(cluster.brokers.length);}catch(e){this.error.set(message(e));}}
  async inspect(){this.detail.set(null);if(!this.topic)return;try{const d=await this.api.get<Topic>('/kafka/topics/'+encodeURIComponent(this.topic));this.detail.set(d);this.editHours=Math.max(1,Number(d.configs['retention.ms'])/3600000);this.editCleanup=d.configs['cleanup.policy'];this.newPartitions=d.partitions.length;this.error.set('');}catch(e){this.error.set(message(e));}}
  async readGroup(){if(!this.groupId){this.group.set(null);return;}try{this.group.set(await this.api.get<Group>('/kafka/groups/'+encodeURIComponent(this.groupId)));this.error.set('');}catch(e){this.error.set(message(e));}}
  private async mutate(action:()=>Promise<unknown>,note:string){if(this.busy())return;this.busy.set(true);this.error.set('');this.note.set('');try{await action();this.note.set(note);this.removal.set('');await this.refresh();}catch(e){this.error.set(message(e));}finally{this.busy.set(false);}}
  create(){if(!this.valid())return;return this.mutate(()=>this.api.post('/kafka/topics',{name:this.name,partitions:this.partitions,replicas:3,retentionMs:this.retentionHours*3600000,cleanupPolicy:this.cleanup}),'Tópico creado.');}
  configure(){if(!this.managed()||this.editHours<1||this.editHours>720)return;return this.mutate(async()=>{await this.api.patch('/kafka/topics/'+this.topic+'/config',{retentionMs:this.editHours*3600000,cleanupPolicy:this.editCleanup});await this.inspect();},'Configuración actualizada.');}
  increase(){if(!this.managed()||!Number.isInteger(this.newPartitions)||this.newPartitions<= (this.detail()?.partitions.length??0)||this.newPartitions>12)return;return this.mutate(async()=>{await this.api.patch('/kafka/topics/'+this.topic+'/partitions',{count:this.newPartitions});await this.inspect();},'Particiones ampliadas.');}
  remove(){const name=this.removal();if(!name)return;return this.mutate(async()=>{await this.api.delete('/kafka/topics/'+name);this.topic='';this.detail.set(null);},'Tópico eliminado.');}
}
