import { assertCatchupAllowed, firstOccurrence, requireExecutionEnabled, assertExecutionDatabase, lifecycleCommand } from "./recurring-execution-contract";
import { normalizePreview, planPreview, previewWindow } from "./recurring-planner";
import { AccessScope, Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import { PrismaService } from "../../prisma/prisma.service";
import { lockCustomFields } from "./task-custom-fields";
import { readTemplateForCreate } from "./task-templates";
import { templateRequirements } from "./task-template-contract";
import { normalizeDraft, normalizeEdit, normalizeArchive, normalizeList, uuid, type Draft } from "./recurrence-contract";

function validate<T>(fn:()=>T):T {try{return fn();}catch(e){throw new ApiError(e instanceof Error?e.message:"Jadwal tidak valid.",400);}}
const basePermissions=["task.read","task.manage","task.create"];
const forbiddenProjectStatuses=["COMPLETED","CANCELLED","ON_HOLD"];
export const select={status:true,nextRunAt:true,nextAttemptAt:true,activatedAt:true,attempts:true,lastFailure:true,pinnedAssigneeId:true,id:true,ownerId:true,projectId:true,templateId:true,templateVersion:true,assigneeId:true,name:true,recurrence:true,version:true,archivedAt:true,createdAt:true,updatedAt:true} satisfies Prisma.TaskRecurringScheduleSelect;
export async function authorize(tx:Prisma.TransactionClient,actorId:string,permissions:string[]=basePermissions){
 const actor=await tx.user.findFirst({where:{id:actorId,isActive:true,AND:[{roles:{none:{role:{code:"CLIENT",isActive:true}}}},...permissions.map(code=>({roles:{some:{role:{isActive:true,permissions:{some:{scope:AccessScope.ALL,permission:{code}}}}}}}))]},select:{id:true}});
 if(!actor)throw new ApiError("Recurring Tasks memerlukan akun internal dengan scope ALL.",403);
}
export async function validateDraft(tx:Prisma.TransactionClient,actorId:string,draft:Draft){
 const project=await tx.project.findUnique({where:{id:draft.projectId},select:{id:true,status:true}});
 if(!project)throw new ApiError("Project tidak ditemukan.",404);
 if(forbiddenProjectStatuses.includes(project.status))throw new ApiError("Project selesai, dibatalkan, atau ditahan.",409);
 const template=await readTemplateForCreate(tx,{id:draft.templateId,version:Date.parse(draft.templateVersion)});
 const requirements=templateRequirements(template.config);
 await authorize(tx,actorId,[...basePermissions,...(draft.assigneeId&&draft.assigneeId!==actorId?["task.assign"]:[]),...(requirements.update||draft.recurrence.publicationOffsetDays!==null?["task.update"]:[]),...(requirements.checklist?["task.checklist.create"]:[])]);
 if(draft.assigneeId){const user=await tx.user.findFirst({where:{id:draft.assigneeId,isActive:true,AND:[{roles:{none:{role:{code:"CLIENT",isActive:true}}}},...(["task.read","task.update"].map(code=>({roles:{some:{role:{isActive:true,permissions:{some:{permission:{code}}}}}}})))]},select:{id:true}});if(!user)throw new ApiError("Assignee tidak aktif atau tidak memenuhi permission task.",400);}
 // Publication date must be calculated per occurrence, not copied from a template.
 const publication=await tx.taskCustomField.findFirst({where:{systemKey:"PUBLICATION_DATE",type:"DATE",archivedAt:null},select:{id:true}});
 if(draft.recurrence.publicationOffsetDays!==null&&!publication)throw new ApiError("Publication Date system field belum tersedia.",409);
 if(publication&&template.config.customValues.some(v=>v.fieldId===publication.id))throw new ApiError("Hapus default Publication Date dari template; gunakan publicationOffsetDays.",400);
 return {template,publication};
}
function data(draft:Draft){return {...draft,templateVersion:new Date(draft.templateVersion),recurrence:draft.recurrence as unknown as Prisma.InputJsonValue};}
export async function lock(tx:Prisma.TransactionClient){await lockCustomFields(tx);await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(73160425)`;}
export async function listRecurring(db:PrismaService,actorId:string,raw:unknown){const q=validate(()=>normalizeList(raw));return db.$transaction(async tx=>{await authorize(tx,actorId);const where={ownerId:actorId,archivedAt:q.archived?{not:null}:null};const [rows,total]=await Promise.all([tx.taskRecurringSchedule.findMany({where,select,skip:(q.page-1)*q.limit,take:q.limit,orderBy:[{createdAt:"desc"},{id:"desc"}]}),tx.taskRecurringSchedule.count({where})]);return {rows,total,page:q.page,limit:q.limit};});}
export async function getRecurring(db:PrismaService,actorId:string,rawId:unknown){const id=validate(()=>uuid(rawId));return db.$transaction(async tx=>{await authorize(tx,actorId);const row=await tx.taskRecurringSchedule.findFirst({where:{id,ownerId:actorId},select});if(!row)throw new ApiError("Jadwal tidak ditemukan.",404);return row;});}
export async function createRecurring(db:PrismaService,actorId:string,raw:unknown){const draft=validate(()=>normalizeDraft(raw));return db.$transaction(async tx=>{await authorize(tx,actorId);await lock(tx);await validateDraft(tx,actorId,draft);if(await tx.taskRecurringSchedule.count({where:{ownerId:actorId}})>=200)throw new ApiError("Maksimal 200 jadwal termasuk arsip.",409);const row=await tx.taskRecurringSchedule.create({data:{...data(draft),ownerId:actorId},select});await tx.auditLog.create({data:{userId:actorId,action:"CREATE",entity:"TaskRecurringSchedule",entityId:row.id,details:{version:row.version}}});return row;},{timeout:20000});}
export async function editRecurring(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){const id=validate(()=>uuid(rawId)),input=validate(()=>normalizeEdit(raw));return db.$transaction(async tx=>{await authorize(tx,actorId);await lock(tx);const old=await tx.taskRecurringSchedule.findFirst({where:{id,ownerId:actorId},select});if(!old)throw new ApiError("Jadwal tidak ditemukan.",404);if(old.archivedAt||old.status!=="DRAFT")throw new ApiError("Hanya draft yang dapat diedit; arsipkan dan buat jadwal baru untuk mengubah konfigurasi aktif.",409);if(old.version!==input.expectedVersion)throw new ApiError("Jadwal telah berubah. Muat ulang.",409);await validateDraft(tx,actorId,input.draft);const result=await tx.taskRecurringSchedule.updateMany({where:{id,ownerId:actorId,version:input.expectedVersion,archivedAt:null},data:{...data(input.draft),version:{increment:1}}});if(result.count!==1)throw new ApiError("Jadwal telah berubah.",409);const row=await tx.taskRecurringSchedule.findUniqueOrThrow({where:{id},select});await tx.auditLog.create({data:{userId:actorId,action:"UPDATE",entity:"TaskRecurringSchedule",entityId:id,details:{version:row.version}}});return row;},{timeout:20000});}
export async function archiveRecurring(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){const id=validate(()=>uuid(rawId)),expectedVersion=validate(()=>normalizeArchive(raw));return db.$transaction(async tx=>{await authorize(tx,actorId);await lock(tx);const old=await tx.taskRecurringSchedule.findFirst({where:{id,ownerId:actorId},select});if(!old)throw new ApiError("Jadwal tidak ditemukan.",404);if(old.archivedAt||old.version!==expectedVersion)throw new ApiError("Jadwal telah berubah atau diarsipkan.",409);const result=await tx.taskRecurringSchedule.updateMany({where:{id,ownerId:actorId,version:expectedVersion,archivedAt:null},data:{archivedAt:new Date(),status:"ARCHIVED",nextRunAt:null,nextAttemptAt:null,version:{increment:1}}});if(result.count!==1)throw new ApiError("Jadwal telah berubah.",409);const row=await tx.taskRecurringSchedule.findUniqueOrThrow({where:{id},select});await tx.auditLog.create({data:{userId:actorId,action:"UPDATE",entity:"TaskRecurringSchedule",entityId:id,details:{event:"ARCHIVE",version:row.version}}});return row;},{timeout:20000});}

// Read-only planning: catalog -> recurring advisory lock, same order as RT1–RT2 writes.
// No activation, task writes, occurrence reservation or audit mutation.
export async function previewRecurring(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){
 const id=validate(()=>uuid(rawId)),now=new Date(),q=validate(()=>normalizePreview(raw,now));
 return db.$transaction(async tx=>{
  await authorize(tx,actorId);await lock(tx);
  const row=await tx.taskRecurringSchedule.findFirst({where:{id,ownerId:actorId},select});
  if(!row)throw new ApiError("Jadwal tidak ditemukan.",404);
  if(row.archivedAt)throw new ApiError("Jadwal diarsipkan.",409);
  const draft=validate(()=>normalizeDraft({name:row.name,projectId:row.projectId,templateId:row.templateId,templateVersion:row.templateVersion.toISOString(),assigneeId:row.assigneeId,recurrence:row.recurrence}));
  await validateDraft(tx,actorId,draft);
  const window=previewWindow(now,q.lookbackDays);
  const recorded=await tx.taskRecurringOccurrence.findMany({where:{scheduleId:id,scheduledFor:{gte:window.from,lte:window.to}},select:{scheduledFor:true}});
  return {scheduleId:id,version:row.version,...validate(()=>planPreview(draft.recurrence,q,now,recorded.map(r=>r.scheduledFor)))};
 },{timeout:20000});
}

export function draftFromRow(row: {name:string;projectId:string|null;templateId:string|null;templateVersion:Date;assigneeId:string|null;recurrence:unknown}):Draft {
 return validate(()=>normalizeDraft({name:row.name,projectId:row.projectId,templateId:row.templateId,templateVersion:row.templateVersion.toISOString(),assigneeId:row.assigneeId,recurrence:row.recurrence}));
}
export async function changeRecurringState(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){
 const id=validate(()=>uuid(rawId)),cmd=validate(()=>lifecycleCommand(raw));
 if(cmd.action!=="PAUSE")requireExecutionEnabled();
 return db.$transaction(async tx=>{
  await lock(tx);await authorize(tx,actorId);
  if(cmd.action!=="PAUSE")await assertExecutionDatabase(tx);
  const row=await tx.taskRecurringSchedule.findFirst({where:{id,ownerId:actorId},select});
  if(!row)throw new ApiError("Jadwal tidak ditemukan.",404);
  if(row.archivedAt||row.version!==cmd.expectedVersion)throw new ApiError("Jadwal telah berubah atau diarsipkan.",409);
  const now=new Date();let changes:Prisma.TaskRecurringScheduleUpdateManyMutationInput;
  if(cmd.action==="PAUSE"){
   if(row.status!=="ACTIVE")throw new ApiError("Hanya jadwal aktif yang dapat dijeda.",409);
   changes={status:"PAUSED",nextAttemptAt:null};
  }else{
   const allowed=cmd.action==="ACTIVATE"?"DRAFT":cmd.action==="RESUME"?"PAUSED":"FAILED";
   if(row.status!==allowed)throw new ApiError("Transisi status tidak valid.",409);
   const draft=draftFromRow(row);await validateDraft(tx,actorId,draft);
   if(row.status!=="DRAFT"&&row.pinnedAssigneeId!==row.assigneeId)throw new ApiError("Assignee jadwal berubah; buat jadwal baru.",409);
   // Activation/resume start at now (no historical/paused-period backfill). RETRY preserves the failed occurrence.
   const next=cmd.action==="RETRY"?row.nextRunAt:firstOccurrence(draft.recurrence,now);
   if(!next&&cmd.action==="RETRY")throw new ApiError("Cursor gagal tidak tersedia.",409);
   if(next&&cmd.action==="RETRY")assertCatchupAllowed(next,now);
   changes={status:next?"ACTIVE":"COMPLETED",nextRunAt:next,nextAttemptAt:next?new Date(Math.max(next.getTime(),now.getTime())):null,attempts:0,lastFailure:null,...(cmd.action==="ACTIVATE"?{activatedAt:now,pinnedAssigneeId:draft.assigneeId}:{})};
  }
  const result=await tx.taskRecurringSchedule.updateMany({where:{id,ownerId:actorId,version:row.version,archivedAt:null},data:{...changes,version:{increment:1}}});
  if(result.count!==1)throw new ApiError("Jadwal telah berubah.",409);
  const updated=await tx.taskRecurringSchedule.findUniqueOrThrow({where:{id},select});
  await tx.auditLog.create({data:{userId:actorId,action:"UPDATE",entity:"TaskRecurringSchedule",entityId:id,details:{event:cmd.action,status:updated.status,version:updated.version}}});
  return updated;
 },{timeout:20000,isolationLevel:"Serializable"});
}
// Called only after TaskService.getById has enforced task.read scope.
// Never expose a private schedule to another task reader, even with ALL scope.
export async function recurringProvenance(db:PrismaService,actorId:string,taskId:string){
 return db.$transaction(async tx=>{
  const occurrence=await tx.taskRecurringOccurrence.findFirst({where:{taskId,schedule:{ownerId:actorId}},select:{schedule:{select:{id:true,name:true,status:true,recurrence:true}}}});
  if(!occurrence)return null;
  try{await authorize(tx,actorId);}catch(error){if(error instanceof ApiError&&error.status===403)return null;throw error;}
  return occurrence.schedule;
 });
}
export async function recurringHistory(db:PrismaService,actorId:string,rawId:unknown,raw:unknown){
 const id=validate(()=>uuid(rawId)),q=validate(()=>normalizeList(raw));
 if(raw&&typeof raw==="object"&&"archived" in raw)throw new ApiError("Filter history tidak valid.",400);
 return db.$transaction(async tx=>{await authorize(tx,actorId);const row=await tx.taskRecurringSchedule.findFirst({where:{id,ownerId:actorId},select:{id:true}});if(!row)throw new ApiError("Jadwal tidak ditemukan.",404);const where={scheduleId:id};const rows=await tx.taskRecurringOccurrence.findMany({where,select:{id:true,scheduledFor:true,taskId:true,createdAt:true,task:{select:{id:true,taskCode:true,title:true}}},orderBy:[{scheduledFor:"desc"},{id:"desc"}],skip:(q.page-1)*q.limit,take:q.limit});const total=await tx.taskRecurringOccurrence.count({where});return {rows,total,page:q.page,limit:q.limit};});
}
