import {replaceTaskAssignments} from "./task-assignment-write";
import { taskAssignmentSelect, taskAssignedTo } from './task-assignment-scope';
import {AccessScope,Prisma,type TaskStatus,type Priority} from '@prisma/client';
import {randomUUID} from 'node:crypto';
import type {PrismaService} from '../../prisma/prisma.service';
import {ApiError} from '../../../utils/api-error';
import {assertDependencyTransition} from './dependency-status-guard';
import {normalizeRule,type Action,type Rule,uuid} from './automation-contract';
import {evaluateRule,type Plan} from './automation-engine';
import {requireAutomationDatabase,automationProjectAllowed,assertAutomationTask,workerEnabled} from './automation-runtime';
import {normalizeEnvelope,taskMatches,overdue,MAX_ROOT_EVENTS,type Envelope} from './automation-event-contract';
import {automationSnapshot,beginAutomationCapture,captureAutomationOverdue,currentAutomationTask,finishAutomationCapture} from './automation-events';

// Existing TaskService scope precedence, resolved against live role records in this transaction.
async function access(tx:Prisma.TransactionClient,actor:string,permission:string):Promise<Prisma.TaskWhereInput|null>{
 const user=await tx.user.findFirst({where:{id:actor,isActive:true,roles:{none:{role:{code:'CLIENT',isActive:true}}}},select:{id:true}});if(!user)return null;
 const roles=await tx.userRole.findMany({where:{userId:actor,role:{isActive:true,permissions:{some:{permission:{code:permission}}}}},select:{role:{select:{permissions:{where:{permission:{code:permission}},select:{scope:true}}}}}});
 const scopes=roles.flatMap(r=>r.role.permissions.map(p=>p.scope));
 if(scopes.includes(AccessScope.ALL))return {};
 if(scopes.includes(AccessScope.TEAM)){const teams=await tx.teamMember.findMany({where:{userId:actor,team:{isActive:true}},select:{team:{select:{members:{select:{userId:true}}}}}});return taskAssignedTo(teams.flatMap(t=>t.team.members.map(m=>m.userId)));}
 if(scopes.includes(AccessScope.PROJECT))return {project:{projectManagerId:actor}};
 if(scopes.includes(AccessScope.CLIENT)||!scopes.includes(AccessScope.OWN))return null;
 return taskAssignedTo([actor]);
}
async function allowed(tx:Prisma.TransactionClient,actor:string,taskId:string,projectId:string,permission:string){const scope=await access(tx,actor,permission);return scope!==null&&!!await tx.task.findFirst({where:{AND:[{id:taskId,projectId},scope]},select:{id:true}});}
async function assertAllowed(tx:Prisma.TransactionClient,actor:string,taskId:string,projectId:string,permission:string){if(!await allowed(tx,actor,taskId,projectId,permission))throw new ApiError('Automation permission denied.',403);}
async function lockProject(tx:Prisma.TransactionClient,projectId:string){const row=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Project" WHERE "id"=${projectId} AND (${process.env.NODE_ENV!=='development'} OR "name" LIKE 'TA QA %') FOR UPDATE`;if(!row.length)throw new ApiError('Automation project not found.',404);if(!await automationProjectAllowed(tx,projectId))throw new ApiError('Automation project not allowed.',403);}
async function qaTask(tx:Prisma.TransactionClient,id:string,projectId:string){await assertAutomationTask(tx,id,projectId);}
async function notify(tx:Prisma.TransactionClient,recipientId:string|null,taskId:string,projectId:string,ruleId:string,eventId:string,type:'SYSTEM'|'TASK_ASSIGNED'|'TASK_STATUS_CHANGED'|'TASK_COMMENTED',message:string){
 if(!recipientId||!await allowed(tx,recipientId,taskId,projectId,'task.read'))return;
 await tx.notification.create({data:{recipientId,type,title:'Task Automation',message,entity:'Task',entityId:taskId,actionUrl:'/internal/tasks',metadata:{source:'TASK_AUTOMATION',ruleId,eventId,projectId}}});
}
async function record(tx:Prisma.TransactionClient,rule:Rule,env:Envelope,plan:Plan,status:'SKIPPED'|'SUCCEEDED',reason:string|null){await tx.taskAutomationExecution.create({data:{ruleId:rule.id,ruleProjectId:rule.projectId,eventId:env.event.id,eventProjectId:env.event.projectId,ruleRevision:rule.revision,status,reason,plan:plan as unknown as Prisma.InputJsonValue,finishedAt:new Date()}});}
async function executeAction(tx:Prisma.TransactionClient,rule:Rule,env:Envelope,action:Action,chain:string[]){
 const actor=rule.ownerId!;const {taskId,projectId,id:eventId,rootEventId}=env.event;
 await assertAllowed(tx,actor,taskId,projectId,'task.read');await assertAllowed(tx,actor,taskId,projectId,'task.manage');
 const task=await tx.task.findUniqueOrThrow({where:{id:taskId},select:{id:true,projectId:true,status:true,priority:true,assigneeId:true,updatedAt:true,dueDate:true,assignments:taskAssignmentSelect,project:{select:{projectManagerId:true}}}});
 if(task.projectId!==projectId)throw new ApiError('Automation task project changed.',409);
 const pm=task.project.projectManagerId;const members=task.assignments.map(a=>a.userId);
 switch(action.kind){
 case 'NOTIFY_ASSIGNEE':case 'NOTIFY_PROJECT_MANAGER':{const recipients=action.kind==='NOTIFY_ASSIGNEE'?members:[pm];if(!recipients.length)throw new ApiError('Automation recipient unavailable.',409);for(const recipient of recipients)await notify(tx,recipient,taskId,projectId,rule.id,eventId,'SYSTEM',action.message);return;}
 case 'ADD_COMMENT':{
  await assertAllowed(tx,actor,taskId,projectId,'task.comment.create');
  const comment=await tx.taskComment.create({data:{taskId,userId:actor,comment:action.message,mentions:[],parentCommentId:null}});
  await tx.auditLog.create({data:{userId:actor,action:'COMMENT_CREATE',entity:'Task',entityId:taskId,details:{type:'TASK_AUTOMATION',ruleId:rule.id,eventId,commentId:comment.id}}});
  for(const recipient of new Set([...members,pm]))if(recipient!==actor)await notify(tx,recipient,taskId,projectId,rule.id,eventId,'TASK_COMMENTED','Komentar otomatis baru pada task.');return;
 }
 case 'CREATE_FROM_TEMPLATE':throw new ApiError('Template action is not enabled in TA3/TA4.',409);
 default:break;
 }
 await assertAllowed(tx,actor,taskId,projectId,'task.update');
 let data:Prisma.TaskUncheckedUpdateInput={};let statusChanged=false,assigneeChanged=false;
 if(action.kind==='SET_PRIORITY'){if(task.priority===action.value)return;data={priority:action.value as Priority};}
 else if(action.kind==='SET_STATUS'){
  if(task.status===action.value)return;
  await assertDependencyTransition(tx,taskId,task.status,action.value as TaskStatus);
  const last=await tx.task.findFirst({where:{projectId,status:action.value as TaskStatus,id:{not:taskId}},orderBy:[{position:'desc'},{id:'desc'}],select:{position:true}});
  const position=(last?.position??0)+1024;if(!Number.isFinite(position)||position<=(last?.position??0))throw new ApiError('Automation position invalid.',409);
  data={status:action.value as TaskStatus,position};statusChanged=true;
 }else if(action.kind==='ASSIGN_USER'||action.kind==='ASSIGN_PROJECT_MANAGER'){
  const target=action.kind==='ASSIGN_USER'?action.userId:pm;if(members.includes(target))return;if(members.length>1)throw new ApiError("Automation cannot replace multiple assignees.",409);
  await assertAllowed(tx,actor,taskId,projectId,'task.assign');
  if(!await access(tx,target,'task.read')||!await access(tx,target,'task.update'))throw new ApiError('Automation assignee ineligible.',403);
  data={assigneeId:target};assigneeChanged=true;
 }else{throw new ApiError('Unknown automation action.',400);}
 const capture=await beginAutomationCapture(tx,task);
 if(assigneeChanged){const next=data.assigneeId;if(typeof next!=="string")throw new ApiError("Automation assignee unavailable.",409);await replaceTaskAssignments(tx,taskId,[next]);data={};}
 const updated=assigneeChanged?await tx.task.findUniqueOrThrow({where:{id:taskId},select:{assigneeId:true,status:true,assignments:taskAssignmentSelect}}):await tx.task.update({where:{id:taskId},data:{...data,updatedAt:new Date(Math.max(Date.now(),task.updatedAt.getTime()+1))},select:{assigneeId:true,status:true,assignments:taskAssignmentSelect}});
 if(assigneeChanged&&updated.assigneeId){await assertAllowed(tx,updated.assigneeId,taskId,projectId,'task.read');await assertAllowed(tx,updated.assigneeId,taskId,projectId,'task.update');}
 await tx.auditLog.create({data:{userId:actor,action:'UPDATE',entity:'Task',entityId:taskId,details:{type:'TASK_AUTOMATION',ruleId:rule.id,eventId,action:action.kind}}});
 if(assigneeChanged&&updated.assigneeId!==actor)await notify(tx,updated.assigneeId,taskId,projectId,rule.id,eventId,'TASK_ASSIGNED','Task ditugaskan melalui automation.');
 if(statusChanged)for(const member of updated.assignments)if(member.userId!==actor)await notify(tx,member.userId,taskId,projectId,rule.id,eventId,'TASK_STATUS_CHANGED','Status task berubah melalui automation.');
 await finishAutomationCapture(tx,taskId,actor,capture,{rootEventId,chain});
}
// TA3/4 manual development processor. All writes for one event, including ledger,
// child events, notifications and audit, share one transaction. Any failure rolls back
// the entire event; it remains PENDING for deliberate retry, not an uncontrolled loop.
export async function processAutomationEvent(db:PrismaService,projectId:string,eventId:string,scheduled=false){uuid(projectId);uuid(eventId);if(process.env.NODE_ENV==='production'&&!scheduled)throw new ApiError('Production manual execution disabled.',403);if(scheduled&&!workerEnabled())throw new ApiError('Worker disabled.',409);
 return db.$transaction(async tx=>{
  await requireAutomationDatabase(tx);await lockProject(tx,projectId);
  await tx.$queryRaw`SELECT "id" FROM "TaskAutomationEvent" WHERE "id"=${eventId} AND "projectId"=${projectId} FOR UPDATE`;
  const row=await tx.taskAutomationEvent.findFirst({where:{id:eventId,projectId}});if(!row)throw new ApiError('Automation event not found.',404);if(row.status!=='PENDING')return {status:'ALREADY_PROCESSED',executed:0};if(scheduled&&row.nextAttemptAt>new Date())return {status:'NOT_DUE',executed:0};if(row.attempts>=3)throw new ApiError('Automation retry budget exhausted.',409);
  const env=normalizeEnvelope(row.payload);if(env.event.id!==row.id||env.event.projectId!==row.projectId||env.event.taskId!==row.taskId||env.event.kind!==row.kind)throw new ApiError('Automation event identity mismatch.',409);
  await qaTask(tx,row.taskId,projectId);
  const rules=await tx.taskAutomationRule.findMany({where:{projectId,id:{in:env.rules.map(p=>p.id)}},select:{id:true,projectId:true,ownerId:true,revision:true,status:true,trigger:true,conditions:true,actions:true},orderBy:{id:'asc'}});
  let executed=0;const fieldIds=Object.keys(env.event.after.custom);
  // Count previous root executions; rule budget is enforced even for branched chains.
  const rootCount=await tx.taskAutomationExecution.count({where:{event:{projectId,payload:{path:['event','rootEventId'],equals:env.event.rootEventId}}}});
  let budget=rootCount;
  for(const raw of rules){
   const rule=normalizeRule(raw);if(await tx.taskAutomationExecution.findUnique({where:{eventId_ruleId:{eventId,ruleId:rule.id}},select:{id:true}}))throw new ApiError('Unexpected pre-existing automation ledger.',409);
   if(budget>=MAX_ROOT_EVENTS)break;
   const plan=evaluateRule(rule,env.event);let reason:string|null=null;
   if(env.rules.find(p=>p.id===rule.id)?.revision!==rule.revision)reason='RULE_REVISION_CHANGED';
   else if(plan.status==='SKIPPED')reason=plan.reason;
   else if(plan.actions.some(a=>a.kind==='CREATE_FROM_TEMPLATE'))reason='TEMPLATE_ACTION_DEFERRED';
   else if(!rule.ownerId||!await allowed(tx,rule.ownerId,row.taskId,projectId,'task.read')||!await allowed(tx,rule.ownerId,row.taskId,projectId,'task.manage'))reason='OWNER_ACCESS_REVOKED';
   else{
    const task=await currentAutomationTask(tx,row.taskId),snap=await automationSnapshot(tx,task,fieldIds);
    if(!taskMatches(task,snap,env))reason='STALE_EVENT';
    else if(env.event.kind==='DUE_DATE_OVERDUE'&&!overdue(task,new Date()))reason='NO_LONGER_OVERDUE';
    else if(env.event.kind==='DEPENDENCIES_COMPLETED'){
     const [total,remaining]=await Promise.all([tx.taskDependency.count({where:{kind:'BLOCKS',targetTaskId:task.id}}),tx.taskDependency.count({where:{kind:'BLOCKS',targetTaskId:task.id,sourceTask:{status:{not:'COMPLETED'}}}})]);if(!total||remaining)reason='DEPENDENCIES_CHANGED';
    }
   }
   if(reason!==null){await record(tx,rule,env,plan,'SKIPPED',reason);budget++;continue;}
   for(const action of plan.actions)await executeAction(tx,rule,env,action,plan.chain);
   await record(tx,rule,env,plan,'SUCCEEDED',null);budget++;executed++;
  }
  await tx.taskAutomationEvent.update({where:{id:eventId},data:{status:'PROCESSED',processedAt:new Date(),lastFailure:null}});
  return {status:'PROCESSED',executed,budgetExhausted:budget>=MAX_ROOT_EVENTS};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:30000,maxWait:5000});
}
export async function scanAutomationOverdueTask(db:PrismaService,projectId:string,taskId:string,scheduled=false){uuid(projectId);uuid(taskId);if(process.env.NODE_ENV==='production'&&!scheduled)throw new ApiError('Production manual scan disabled.',403);if(scheduled&&!workerEnabled())throw new ApiError('Worker disabled.',409);return db.$transaction(async tx=>{await requireAutomationDatabase(tx);await lockProject(tx,projectId);await qaTask(tx,taskId,projectId);const task=await currentAutomationTask(tx,taskId);if(task.projectId!==projectId)throw new ApiError('Task project mismatch.',409);return captureAutomationOverdue(tx,task,new Date());},{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:10000,maxWait:5000});}

// Local developer-only fixture creation. No HTTP route or general rule administration.
export async function createAutomationQaRule(db:PrismaService,projectId:string,taskId:string,ownerId:string,config:unknown){if(process.env.NODE_ENV!=='development')throw new ApiError('QA only.',403);uuid(projectId);uuid(taskId);uuid(ownerId);
 if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).some(k=>!['trigger','conditions','actions'].includes(k)))throw new ApiError('Invalid QA rule config.',400);
 const x=config as Record<string,unknown>;const rule=normalizeRule({id:randomUUID(),projectId,ownerId,revision:1,status:'ACTIVE',trigger:x.trigger,conditions:x.conditions,actions:x.actions});
 if(rule.actions.some(a=>a.kind==='CREATE_FROM_TEMPLATE'))throw new ApiError('Template execution deferred.',400);
 return db.$transaction(async tx=>{await requireAutomationDatabase(tx);await lockProject(tx,projectId);await qaTask(tx,taskId,projectId);await assertAllowed(tx,ownerId,taskId,projectId,'task.read');await assertAllowed(tx,ownerId,taskId,projectId,'task.manage');
 if(await tx.taskAutomationRule.count({where:{projectId,status:'ACTIVE'}})>=20)throw new ApiError('QA rule limit reached.',400);
 const fieldIds=[...new Set([...(rule.trigger.fieldId?[rule.trigger.fieldId]:[]),...rule.conditions.flatMap(c=>c.kind==='CUSTOM_FIELD_IS'?[c.fieldId]:[])])];
 if(fieldIds.length!==await tx.taskCustomField.count({where:{id:{in:fieldIds},archivedAt:null,type:{in:['NUMBER','CHECKBOX','DATE','SELECT']}}}))throw new ApiError('Unsupported QA custom field.',400);
 const row=await tx.taskAutomationRule.create({data:{id:rule.id,projectId,ownerId,name:'TA QA '+rule.trigger.kind,status:'ACTIVE',revision:1,triggerKind:rule.trigger.kind,trigger:rule.trigger as unknown as Prisma.InputJsonValue,conditions:rule.conditions as unknown as Prisma.InputJsonValue,actions:rule.actions as unknown as Prisma.InputJsonValue}});return {id:row.id};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function pauseAutomationQaRules(db:PrismaService,projectId:string){if(process.env.NODE_ENV!=='development')throw new ApiError('QA only.',403);uuid(projectId);return db.$transaction(async tx=>{await requireAutomationDatabase(tx);await lockProject(tx,projectId);return tx.taskAutomationRule.updateMany({where:{projectId,status:'ACTIVE'},data:{status:'PAUSED',revision:{increment:1}}});});}
export async function listAutomationQaEvents(db:PrismaService,projectId:string){if(process.env.NODE_ENV!=='development')throw new ApiError('QA only.',403);uuid(projectId);return db.$transaction(async tx=>{await requireAutomationDatabase(tx);await lockProject(tx,projectId);return tx.taskAutomationEvent.findMany({where:{projectId,task:{title:{startsWith:'TA QA '}}},select:{id:true,taskId:true,kind:true,status:true,createdAt:true,processedAt:true,executions:{select:{ruleId:true,status:true,reason:true,ruleRevision:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:30});});}
