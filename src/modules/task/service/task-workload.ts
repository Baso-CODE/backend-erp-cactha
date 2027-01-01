import {visibleAssignmentIds} from './task-assignment-scope';
import {Prisma} from '@prisma/client';
import type {PrismaService} from '../../prisma/prisma.service';
import {ApiError} from '../../../utils/api-error';
import {timelineReadScope} from './task-timeline';
import {canAllocateGlobally} from './task-resource-allocation';
import {allocatedMinutesForDays,dailyCapacity,utilization} from './resource-contract';
import {timelineBar} from './timeline-contract';
import {MAX_TASKS,MAX_RESOURCES,parseWorkloadQuery,summarizeWorkload,splitAssigneeEffort} from './workload-contract';
export async function readTaskWorkload(db:PrismaService,actor:string,raw:unknown){
 let q:ReturnType<typeof parseWorkloadQuery>;
 try{q=parseWorkloadQuery(raw);}catch(e){throw new ApiError(e instanceof Error?e.message:'Query workload tidak valid.',400);}
 return db.$transaction(async tx=>{
  const scope=await timelineReadScope(tx,actor);
  const full=Object.keys(scope).length===0&&!q.projectId;
  let manage=false,write:Prisma.TaskWhereInput|null=null;
  try{manage=Object.keys(await timelineReadScope(tx,actor,'task.manage')).length===0&&Object.keys(scope).length===0;}catch(e){if(!(e instanceof ApiError)||e.status!==403)throw e;}
  try{write=await timelineReadScope(tx,actor,'task.update');}catch(e){if(!(e instanceof ApiError)||e.status!==403)throw e;}
  const canAllocate=full&&manage&&await canAllocateGlobally(tx,actor);
  const range={gte:q.startAt,lt:q.endExclusive};
  const where:Prisma.TaskWhereInput={AND:[scope,{status:{not:'COMPLETED'}},...(q.projectId?[{projectId:q.projectId}]:[]),{OR:[{startDate:range},{dueDate:range},{startDate:{lt:q.startAt},dueDate:{gte:q.endExclusive}},{startDate:null,dueDate:null}]}]};
  const tasks=await tx.task.findMany({where,select:{id:true,taskCode:true,title:true,startDate:true,dueDate:true,updatedAt:true,status:true,project:{select:{id:true,name:true}},effortEstimate:{select:{minutes:true,revision:true}},assignee:{select:{id:true,name:true,isActive:true}},assignments:{select:{userId:true,user:{select:{id:true,name:true}}}}},orderBy:{id:'asc'},take:MAX_TASKS+1});
  try{
   const result=summarizeWorkload(tasks.map(t=>({...t,assignees:t.assignments.map(a=>a.user)})),q.from,q.to,visibleAssignmentIds(scope));
   const ids=tasks.map(t=>t.id);
   const editable=new Set(write?(await tx.task.findMany({where:{AND:[where,write,{id:{in:ids}}]},select:{id:true}})).map(t=>t.id):[]);
   const internalWhere:Prisma.UserWhereInput={isActive:true,roles:{none:{role:{code:'CLIENT',isActive:true}}}};
   // Only global managers can enumerate idle internal resources (no matching task).
   const idle=full&&manage?await tx.user.findMany({where:internalWhere,select:{id:true,name:true},orderBy:{id:'asc'},take:MAX_RESOURCES+1}):[];
   const seen=new Set(result.rows.map(r=>r.assigneeId));
   for(const u of idle)if(!seen.has(u.id))result.rows.push({assigneeId:u.id,name:u.name,daily:result.days.map(()=>0),scheduled:0,partial:0,unscheduled:0,invalid:0,peak:0,taskDays:0});
   if(result.rows.length>MAX_RESOURCES)throw Error('Terlalu banyak resource. Pilih satu project.');
   result.rows.sort((a,b)=>Number(a.assigneeId===null)-Number(b.assigneeId===null)||a.name.localeCompare(b.name)||(a.assigneeId??'').localeCompare(b.assigneeId??''));
   const assignees=result.rows.flatMap(r=>r.assigneeId?[r.assigneeId]:[]);
   const caps=full||manage?await tx.resourceCapacity.findMany({where:{userId:{in:assignees}},select:{userId:true,minutes:true,revision:true}}):[];
   const capById=new Map(caps.map(c=>[c.userId,c]));
   const activeInternal=new Set(full||manage?(await tx.user.findMany({where:{AND:[{id:{in:assignees}},internalWhere]},select:{id:true}})).map(u=>u.id):[]);
   const grouped=new Map<string|null,typeof tasks>();for(const t of tasks){for(const id of t.assignments.length?t.assignments.map(a=>a.userId):[null]){const list=grouped.get(id)??[];list.push(t);grouped.set(id,list);}}
   const rows=result.rows.map(row=>{
    const cap=row.assigneeId?capById.get(row.assigneeId):undefined;
    const minutes=result.days.map(()=>0),unknown=result.days.map(()=>0);let unallocated=0;
    const entries=(grouped.get(row.assigneeId)??[]).flatMap(t=>{
     const bar=timelineBar(t.startDate?.toISOString()??null,t.dueDate?.toISOString()??null,q.from,q.to);if(bar.kind==='outside')return [];
     const totalEstimate=t.effortEstimate?.minutes??null;const estimate=splitAssigneeEffort(totalEstimate,t.assignments.map(a=>a.userId),row.assigneeId);
     const dailyActive=result.days.map((_,i)=>bar.kind==='range'&&i>=bar.offset&&i<bar.offset+bar.length);
     const dailyMinutes=bar.kind==='range'&&estimate!==null?allocatedMinutesForDays(estimate,t.startDate!,t.dueDate!,result.days):result.days.map(()=>0);
     if(bar.kind==='range'){for(let i=bar.offset;i<bar.offset+bar.length;i++){if(estimate===null)unknown[i]++;else minutes[i]+=dailyMinutes[i];}}
     else if(estimate!==null)unallocated+=estimate;
     return [{id:t.id,taskCode:t.taskCode,title:t.title,project:t.project,status:t.status,updatedAt:t.updatedAt,startDate:t.startDate,dueDate:t.dueDate,minutes:totalEstimate,assignedMinutes:estimate,assignmentCount:t.assignments.length,revision:t.effortEstimate?.revision??0,canEdit:editable.has(t.id),kind:bar.kind,dailyActive,dailyMinutes}];
    });
    const capacity=result.days.map(day=>dailyCapacity(full&&row.assigneeId&&activeInternal.has(row.assigneeId)?cap?.minutes??null:null,day));
    const percent=minutes.map((n,i)=>utilization(n,capacity[i],unknown[i],full));
    return {...row,minutes,unknown,unallocated,capacity,percent,capacitySetting:manage&&row.assigneeId&&activeInternal.has(row.assigneeId)?{minutes:cap?.minutes??null,revision:cap?.revision??0}:null,entries};
   });
   return {...result,fullCapacity:full,canAllocate,rows};
  }catch(e){if(e instanceof ApiError)throw e;if(e instanceof Error&&('code' in e))throw e;throw new ApiError(e instanceof Error?e.message:'Workload tidak dapat dihitung.',422);}
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:10000,maxWait:5000});
}
