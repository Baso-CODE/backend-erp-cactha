import { taskAssignmentSelect } from "./task-assignment-scope";
import { Prisma, TaskStatus } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import type { PrismaService } from "../../prisma/prisma.service";
import { authorize, draftFromRow, lock, select, validateDraft } from "./recurring-schedules";
import { assertCatchupAllowed, BacklogExpiredError, assertExecutionDatabase, executionEnabled, failurePlan, nextFairAttempt, nextOccurrence, occurrenceAt, requireExecutionEnabled, taskDate } from "./recurring-execution-contract";
import { normalizeBriefDocument } from "./brief-document";
import { captureInitialBrief } from "./brief-history";
import { captureAutomationCreated } from "./automation-events";
import { writeCustomValues } from "./task-custom-fields";

type Candidate={id:string;version:number;nextRunAt:Date|null};
const transactionOptions={timeout:20000,isolationLevel:"Serializable" as const};
// No outer TaskService.create() call: that method opens its own transaction. Reuse its
// shared template/custom-field primitives and match project lock, counter, position and audit conventions.
export async function executeRecurring(db:PrismaService,candidate:Candidate,now=new Date()){
 requireExecutionEnabled();
 return db.$transaction(async tx=>{
  await assertExecutionDatabase(tx);await lock(tx);
  const row=await tx.taskRecurringSchedule.findUnique({where:{id:candidate.id},select});
  if(!row||row.archivedAt||row.status!=="ACTIVE"||row.version!==candidate.version||!row.nextRunAt||!candidate.nextRunAt||row.nextRunAt.getTime()!==candidate.nextRunAt.getTime()||row.nextRunAt>now||!row.nextAttemptAt||row.nextAttemptAt>now)return "SKIPPED" as const;
  if(!row.ownerId)throw new ApiError("Owner jadwal tidak tersedia.",409);
  const actorId=row.ownerId;
  await authorize(tx,actorId);
  const draft=draftFromRow(row);
  if(row.pinnedAssigneeId!==row.assigneeId)throw new ApiError("Assignee jadwal berubah.",409);
  const {template,publication}=await validateDraft(tx,actorId,draft);
  const occurrence=occurrenceAt(draft.recurrence,row.nextRunAt),next=nextOccurrence(draft.recurrence,row.nextRunAt);
  const advance=async()=>{const changed=await tx.taskRecurringSchedule.updateMany({where:{id:row.id,version:row.version,status:"ACTIVE",archivedAt:null},data:{status:next?"ACTIVE":"COMPLETED",nextRunAt:next,nextAttemptAt:nextFairAttempt(next,now),attempts:0,lastFailure:null,version:{increment:1}}});if(changed.count!==1)throw new ApiError("Cursor jadwal telah berubah.",409);};
  const recorded=await tx.taskRecurringOccurrence.findUnique({where:{scheduleId_scheduledFor:{scheduleId:row.id,scheduledFor:row.nextRunAt}},select:{id:true}});
  // A deleted generated task leaves a tombstone; never recreate it.
  if(recorded){await advance();return "RECORDED" as const;}
  assertCatchupAllowed(row.nextRunAt,now);
  const projects=await tx.$queryRaw<{id:string;projectManagerId:string;status:string}[]>`SELECT "id", "projectManagerId", "status"::text AS status FROM "Project" WHERE "id"=${draft.projectId} FOR UPDATE`;
  const project=projects[0];if(!project||["COMPLETED","CANCELLED","ON_HOLD"].includes(project.status))throw new ApiError("Project tidak dapat menerima task.",409);
  const last=await tx.task.findFirst({where:{projectId:draft.projectId,status:TaskStatus.TODO},orderBy:[{position:"desc"},{id:"desc"}],select:{position:true}});
  const prior=last?.position??0,position=prior+1024;if(!Number.isFinite(position)||position<=prior)throw new ApiError("Posisi task perlu dinormalisasi.",409);
  const counter=await tx.counter.upsert({where:{key:"TASK"},update:{value:{increment:1}},create:{key:"TASK",value:1}});
  const config=template.config;
  const task=await tx.task.create({data:{taskCode:`TASK-${String(counter.value).padStart(6,"0")}`,title:config.title,description:config.description||null,brief:normalizeBriefDocument(config.briefDocument).plain,referenceUrls:config.referenceUrls,...(config.briefDocument?{briefDocument:config.briefDocument as unknown as Prisma.InputJsonValue}:{}),projectId:draft.projectId,assigneeId:draft.assigneeId,priority:config.priority,status:TaskStatus.TODO,position,startDate:taskDate(occurrence.startDate),dueDate:taskDate(occurrence.dueDate)},include:{project:{select:{projectManagerId:true}},assignments:taskAssignmentSelect}});
  if(config.checklist.length)await tx.taskChecklist.createMany({data:config.checklist.map((description,i)=>({taskId:task.id,description,position:i+1,isCompleted:false}))});
  const values=[...config.customValues,...(occurrence.publicationDate!==null&&publication?[{fieldId:publication.id,value:occurrence.publicationDate}]:[])];
  if(values.length)await writeCustomValues(tx,actorId,task,{expectedUpdatedAt:task.updatedAt.toISOString(),values});
  await captureInitialBrief(tx, task, actorId, "RECURRING");
  await captureAutomationCreated(tx, task.id, actorId);
  await tx.taskRecurringOccurrence.create({data:{scheduleId:row.id,scheduledFor:row.nextRunAt,taskId:task.id}});
  if(task.assigneeId&&task.assigneeId!==actorId)await tx.notification.create({data:{recipientId:task.assigneeId,type:"TASK_ASSIGNED",title:"Task berulang ditugaskan",message:`Anda ditugaskan ke ${task.taskCode} - ${task.title}`,entity:"Task",entityId:task.id,actionUrl:"/internal/tasks",metadata:{taskCode:task.taskCode,projectId:task.projectId}}});
  await tx.auditLog.create({data:{userId:actorId,action:"CREATE",entity:"Task",entityId:task.id,details:{type:"TASK_RECURRING_GENERATED",scheduledFor:occurrence.scheduledFor,ordinal:occurrence.ordinal,taskCode:task.taskCode}}});
  await advance();return "GENERATED" as const;
 },transactionOptions);
}
export async function recordRecurringFailure(db:PrismaService,candidate:Candidate,permanent:boolean,now=new Date(),reason?:"BACKLOG_EXPIRED"){
 requireExecutionEnabled();
 return db.$transaction(async tx=>{
  await assertExecutionDatabase(tx);await lock(tx);
  const row=await tx.taskRecurringSchedule.findUnique({where:{id:candidate.id},select});
  if(!row||row.archivedAt||row.status!=="ACTIVE"||row.version!==candidate.version||!row.nextRunAt||!candidate.nextRunAt||row.nextRunAt.getTime()!==candidate.nextRunAt.getTime())return false;
  const plan=failurePlan(row.attempts,now,permanent||reason==="BACKLOG_EXPIRED");
  const result=await tx.taskRecurringSchedule.updateMany({where:{id:row.id,version:row.version,status:"ACTIVE",archivedAt:null},data:{...plan,lastFailure:reason??(permanent?"VALIDATION_FAILED":"EXECUTION_FAILED"),version:{increment:1}}});
  // Avoid logging raw exceptions, SQL, task content, or credentials. Owner may have been deleted.
  if(result.count===1&&row.ownerId)await tx.auditLog.create({data:{userId:row.ownerId,action:"UPDATE",entity:"TaskRecurringSchedule",entityId:row.id,details:{event:"EXECUTION_FAILED",attempts:plan.attempts,status:plan.status,reason:reason??(permanent?"VALIDATION_FAILED":"EXECUTION_FAILED")}}});
  return result.count===1;
 },transactionOptions);
}
export async function runRecurringBatch(db:PrismaService,now=new Date()){
 if(!executionEnabled())return {processed:0,generated:0,failed:0,skipped:0};
 const candidates=await db.$transaction(async tx=>{await assertExecutionDatabase(tx);return tx.taskRecurringSchedule.findMany({where:{status:"ACTIVE",archivedAt:null,nextRunAt:{lte:now},nextAttemptAt:{lte:now}},orderBy:[{nextAttemptAt:"asc"},{id:"asc"}],take:10,select:{id:true,version:true,nextRunAt:true}});});
 let generated=0,failed=0,skipped=0;
 for(const c of candidates){try{const result=await executeRecurring(db,c,now);if(result==="GENERATED")generated++;else skipped++;}catch(e){
  // Serialization failures and deadlocks are contention, not invalid schedule configuration.
  const code=typeof e==="object"&&e!==null&&"code" in e?e.code:undefined;
  const sql=typeof e==="object"&&e!==null&&"meta" in e&&typeof e.meta==="object"&&e.meta!==null&&"code" in e.meta?e.meta.code:undefined;
  if(code==="P2034"||(code==="P2010"&&(sql==="40001"||sql==="40P01"))){skipped++;continue;}
  try{if(await recordRecurringFailure(db,c,e instanceof ApiError&&e.status>=400&&e.status<500,now,e instanceof BacklogExpiredError?"BACKLOG_EXPIRED":undefined))failed++;else skipped++;}catch{failed++;console.error("[CRON][RECURRING_TASKS] Failure state could not be persisted");}
 }}return {processed:candidates.length,generated,failed,skipped};
}
