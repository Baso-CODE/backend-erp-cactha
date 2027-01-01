import {sameSnapshotAssignees} from "./automation-contract";
import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {normalizeRule,normalizeEvent,MAX_RULES,MAX_DEPTH,type Rule,type Snapshot,type Kind,type Scalar} from './automation-contract';
import {automationEnabled,requireAutomationDatabase,automationProjectAllowed,automationTaskWhere} from './automation-runtime';
import {SAFE_FIELD_TYPES,validScalar,changedFields,dueKey,overdue,MAX_ROOT_EVENTS,type TaskShape,type Envelope} from './automation-event-contract';
export type Lineage={rootEventId:string;chain:string[]};
const selectTask={id:true,projectId:true,status:true,priority:true,assigneeId:true,updatedAt:true,dueDate:true} as const;
export async function currentAutomationTask(tx:Prisma.TransactionClient,id:string){return tx.task.findUniqueOrThrow({where:{id},select:selectTask});}
export async function activeRules(tx:Prisma.TransactionClient,projectId:string):Promise<Rule[]>{
 if(!await automationProjectAllowed(tx,projectId))return [];
 const rows=await tx.taskAutomationRule.findMany({where:{projectId,status:'ACTIVE',...(process.env.NODE_ENV==='development'?{project:{name:{startsWith:'TA QA '}}}:{})},select:{id:true,projectId:true,ownerId:true,revision:true,status:true,trigger:true,conditions:true,actions:true},orderBy:{id:'asc'},take:MAX_RULES+1});
 if(rows.length>MAX_RULES)throw Error('Automation rule budget exceeded');return rows.map(normalizeRule);
}
export function projectedFields(rules:Rule[]){const ids=new Set<string>();for(const r of rules){if(r.trigger.fieldId)ids.add(r.trigger.fieldId);for(const c of r.conditions)if(c.kind==='CUSTOM_FIELD_IS')ids.add(c.fieldId);}if(ids.size>50)throw Error('Automation custom field budget exceeded');return [...ids].sort();}
export async function automationSnapshot(tx:Prisma.TransactionClient,task:TaskShape,fields:string[]):Promise<Snapshot>{
 const custom:Record<string,Scalar>={};
 if(fields.length){const catalog=await tx.taskCustomField.findMany({where:{id:{in:fields},archivedAt:null,type:{in:[...SAFE_FIELD_TYPES]}},select:{id:true}});
 for(const f of catalog)custom[f.id]=null;
 const values=await tx.taskCustomFieldValue.findMany({where:{taskId:task.id,fieldId:{in:Object.keys(custom)}},select:{fieldId:true,value:true}});
 for(const v of values){if(validScalar(v.value))custom[v.fieldId]=v.value;else delete custom[v.fieldId];}}
 const members=await tx.taskAssignment.findMany({where:{taskId:task.id},select:{userId:true},orderBy:{userId:"asc"}});
 return {status:task.status,priority:task.priority,assigneeId:task.assigneeId,assigneeIds:members.map(a=>a.userId),custom};
}
export type Capture={rules:Rule[];fields:string[];before:Snapshot};
export async function beginAutomationCapture(tx:Prisma.TransactionClient,task:TaskShape):Promise<Capture|null>{
 if(!automationEnabled())return null;await requireAutomationDatabase(tx);if(!await automationProjectAllowed(tx,task.projectId))return null;if(process.env.NODE_ENV==='development'&&!await tx.task.findFirst({where:{id:task.id,projectId:task.projectId,...automationTaskWhere()},select:{id:true}}))return null;const rules=await activeRules(tx,task.projectId);if(!rules.length)return null;const fields=projectedFields(rules);return {rules,fields,before:await automationSnapshot(tx,task,fields)};
}
// Caller holds the existing project row lock; every event write shares the task transaction.
async function emit(tx:Prisma.TransactionClient,task:TaskShape,rules:Rule[],kind:Kind,before:Snapshot|null,after:Snapshot,actorId:string|null,lineage?:Lineage,fieldId?:string,key?:string){
 if(!await automationProjectAllowed(tx,task.projectId))return false;if(process.env.NODE_ENV==='development'&&!await tx.task.findFirst({where:{id:task.id,projectId:task.projectId,...automationTaskWhere()},select:{id:true}}))return false;
 const pins=rules.filter(r=>r.trigger.kind===kind&&(kind!=='CUSTOM_FIELD_CHANGED'||r.trigger.fieldId===fieldId)).map(r=>({id:r.id,revision:r.revision}));if(!pins.length)return false;
 if(lineage){if(lineage.chain.length>MAX_DEPTH)return false;const count=await tx.taskAutomationEvent.count({where:{projectId:task.projectId,payload:{path:['event','rootEventId'],equals:lineage.rootEventId}}});if(count>=MAX_ROOT_EVENTS)return false;}
 const id=randomUUID();const event=normalizeEvent({id,projectId:task.projectId,taskId:task.id,kind,rootEventId:lineage?.rootEventId??id,chain:lineage?.chain??[],before,after,...(fieldId?{fieldId}:{})});
 const payload:Envelope={event,taskUpdatedAt:task.updatedAt.toISOString(),dueDate:task.dueDate?.toISOString()??null,rules:pins};
 const result=await tx.taskAutomationEvent.createMany({data:[{id,projectId:task.projectId,taskId:task.id,actorId,kind,dedupeKey:key??id,payload:payload as unknown as Prisma.InputJsonValue}],skipDuplicates:true});return result.count===1;
}
export async function captureAutomationCreated(tx:Prisma.TransactionClient,taskId:string,actorId:string,lineage?:Lineage){
 if(!automationEnabled())return;const task=await currentAutomationTask(tx,taskId);await requireAutomationDatabase(tx);if(!await automationProjectAllowed(tx,task.projectId))return;const rules=await activeRules(tx,task.projectId);if(!rules.some(r=>r.trigger.kind==='TASK_CREATED'))return;const after=await automationSnapshot(tx,task,projectedFields(rules));await emit(tx,task,rules,'TASK_CREATED',null,after,actorId,lineage);
}
export async function finishAutomationCapture(tx:Prisma.TransactionClient,taskId:string,actorId:string,capture:Capture|null,lineage?:Lineage){
 if(!capture)return;const task=await currentAutomationTask(tx,taskId);if(capture.rules.some(r=>r.projectId!==task.projectId))throw Error('Cross-project capture');const after=await automationSnapshot(tx,task,capture.fields),before=capture.before;
 if(before.status!==after.status)await emit(tx,task,capture.rules,'STATUS_CHANGED',before,after,actorId,lineage);
 if(!sameSnapshotAssignees(before,after))await emit(tx,task,capture.rules,'ASSIGNEE_CHANGED',before,after,actorId,lineage);
 for(const fieldId of changedFields(before,after))await emit(tx,task,capture.rules,'CUSTOM_FIELD_CHANGED',before,after,actorId,lineage,fieldId);
 if(before.status!=='COMPLETED'&&after.status==='COMPLETED'&&capture.rules.some(r=>r.trigger.kind==='DEPENDENCIES_COMPLETED')){
  const edges=await tx.taskDependency.findMany({where:{kind:'BLOCKS',sourceTaskId:task.id,targetTask:{projectId:task.projectId,status:{not:'COMPLETED'}}},select:{targetTaskId:true},take:101});if(edges.length>100)throw Error('Dependency fan-out exceeded');
  for(const edge of edges){const target=await currentAutomationTask(tx,edge.targetTaskId);const remaining=await tx.taskDependency.count({where:{kind:'BLOCKS',targetTaskId:target.id,sourceTask:{status:{not:'COMPLETED'}}}});if(remaining===0){const snap=await automationSnapshot(tx,target,capture.fields);await emit(tx,target,capture.rules,'DEPENDENCIES_COMPLETED',snap,snap,actorId,lineage);}}
 }
}
// Explicit, bounded scan in TA3/4. Caller holds project lock; no scheduler yet.
export async function captureAutomationOverdue(tx:Prisma.TransactionClient,task:TaskShape,now:Date){await requireAutomationDatabase(tx);if(!overdue(task,now))return false;const rules=await activeRules(tx,task.projectId);if(!rules.some(r=>r.trigger.kind==='DUE_DATE_OVERDUE'))return false;const snap=await automationSnapshot(tx,task,projectedFields(rules));return emit(tx,task,rules,'DUE_DATE_OVERDUE',snap,snap,null,undefined,undefined,dueKey(task));}
