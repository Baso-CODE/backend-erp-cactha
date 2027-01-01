import { dateRange, dayLabels, timelineBar, UUID } from './timeline-contract';
export const MAX_TASKS=1000, MAX_RESOURCES=200, MAX_WORKLOAD_DAYS=31;
export function parseWorkloadQuery(raw:unknown){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Query workload tidak valid.');
 const q=raw as Record<string,unknown>;
 if(Object.keys(q).some(k=>!['from','to','projectId'].includes(k)))throw Error('Parameter workload tidak didukung.');
 const range=dateRange(q.from,q.to);
 if(range.days>MAX_WORKLOAD_DAYS)throw Error('Rentang workload maksimal 31 hari.');
 if(q.projectId!==undefined&&q.projectId!==''&&(typeof q.projectId!=='string'||!UUID.test(q.projectId)))throw Error('Project ID tidak valid.');
 return {...range,projectId:typeof q.projectId==='string'&&q.projectId?q.projectId.toLowerCase():undefined};
}
export type WorkloadTask={id:string;startDate:Date|string|null;dueDate:Date|string|null;assignee:{id:string;name:string}|null;assignees?:readonly {id:string;name:string}[]};
export type WorkloadRow={assigneeId:string|null;name:string;daily:number[];scheduled:number;partial:number;unscheduled:number;invalid:number;peak:number;taskDays:number};
export function summarizeWorkload(tasks:readonly WorkloadTask[],from:string,to:string,visibleIds:readonly string[]|null=null){
 const {days}=parseWorkloadQuery({from,to});
 if(tasks.length>MAX_TASKS)throw Error('Terlalu banyak task. Pilih satu project atau persempit rentang.');
 const totals={scheduled:0,partial:0,unscheduled:0,invalid:0,taskDays:0};
 const rows=new Map<string|null,WorkloadRow>(),ids=new Set<string>();
 for(const t of tasks){
  if(ids.has(t.id))throw Error('Data workload tidak konsisten.');ids.add(t.id);
  const start=t.startDate instanceof Date?t.startDate.toISOString():t.startDate;
  const due=t.dueDate instanceof Date?t.dueDate.toISOString():t.dueDate;
  const b=timelineBar(start,due,from,to);
  if(b.kind==='outside')continue;
  const members=t.assignees??(t.assignee?[t.assignee]:[]);
  const visible=members.length?members.filter(m=>visibleIds===null||visibleIds.includes(m.id)):(visibleIds===null?[null]:[]);
  if(!visible.length)continue;
  if(b.kind==='range'){totals.scheduled++;totals.taskDays+=b.length;}else if(b.kind==='start'||b.kind==='due')totals.partial++;else if(b.kind==='unscheduled')totals.unscheduled++;else totals.invalid++;
  for(const member of visible){
  const key=member?.id??null;
  let row=rows.get(key);
  if(!row){row={assigneeId:key,name:member?.name??'Tanpa assignee',daily:Array<number>(days).fill(0),scheduled:0,partial:0,unscheduled:0,invalid:0,peak:0,taskDays:0};rows.set(key,row);}
  if(rows.size>MAX_RESOURCES)throw Error('Terlalu banyak assignee. Pilih satu project.');
  if(b.kind==='range'){row.scheduled++;for(let i=b.offset;i<b.offset+b.length;i++)row.daily[i]++;row.taskDays+=b.length;}
  else if(b.kind==='start'||b.kind==='due')row.partial++;
  else if(b.kind==='unscheduled')row.unscheduled++;
  else row.invalid++;
  }
 }
 const result=[...rows.values()].map(r=>({...r,peak:Math.max(0,...r.daily)})).sort((a,b)=>Number(a.assigneeId===null)-Number(b.assigneeId===null)||a.name.localeCompare(b.name)||(a.assigneeId??'').localeCompare(b.assigneeId??''));
 return {from,to,days:dayLabels(from,to),rows:result,totals};
}

import {splitAssigneeEffort as shares} from "./task-assignee-effort-contract";
export function splitAssigneeEffort(total:number|null,ids:readonly string[],id:string|null):number|null{return total===null?null:shares(total,ids).find(s=>s.userId===id)?.minutes??0;}
