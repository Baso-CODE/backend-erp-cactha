import { Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import { PrismaService } from "../../prisma/prisma.service";
import { mentionAccessWhere } from "./task-mention-access";
import { refreshOptionSortKeys } from "./sort-key";
import { fieldName, fieldType, id, indexValue, normalizeValue, object, parseOptions, readOptions, version, checkPlatformCategories, type Field, type Value } from "./custom-field-contract";

function validate<T>(fn:()=>T):T {try{return fn();}catch(e){throw new ApiError(e instanceof Error?e.message:"Data custom field tidak valid.",400);}}
export async function lockCustomFields(tx:Prisma.TransactionClient){await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(73160421)`;}
export async function readCustomFields(db:PrismaService,canManage:boolean){const rows=await db.taskCustomField.findMany({where:canManage?{}:{archivedAt:null},orderBy:[{createdAt:"asc"},{id:"asc"}]});const rank=(key:string|null)=>key==="PLATFORM"?0:key==="PLATFORM_CATEGORY"?1:2;return rows.sort((a,b)=>rank(a.systemKey)-rank(b.systemKey));}
export async function readCustomValues(db:PrismaService,taskId:string){return db.taskCustomFieldValue.findMany({where:{taskId,field:{archivedAt:null}},select:{fieldId:true,value:true}});}
export async function writeCustomField(db:PrismaService,actorId:string,raw:unknown,fieldId?:string){
 const input=validate(()=>object(raw));
 return db.$transaction(async tx=>{
  await lockCustomFields(tx);
  const prior=fieldId?await tx.taskCustomField.findUnique({where:{id:validate(()=>id(fieldId))}}):null;
  if(fieldId&&!prior)throw new ApiError("Field tidak ditemukan.",404);
  if(prior&&validate(()=>version(input.expectedUpdatedAt))!==prior.updatedAt.getTime())throw new ApiError("Field telah berubah. Muat ulang.",409);
  if(!prior&&await tx.taskCustomField.count()>=100)throw new ApiError("Maksimal 100 field termasuk arsip.",400);
  const type=validate(()=>fieldType(prior?.type??input.type));
  if(prior&&input.type!==undefined&&input.type!==prior.type)throw new ApiError("Tipe field tidak dapat diubah.",400);
  const systemKey=prior?.systemKey??null;
  if(systemKey&&input.name!==undefined&&input.name!==prior?.name)throw new ApiError("Nama field sistem tidak dapat diubah.",400);
  if(systemKey&&input.archived===true)throw new ApiError("Field platform tidak dapat diarsipkan.",400);
  if(input.archived!==undefined&&typeof input.archived!=="boolean")throw new ApiError("Status arsip tidak valid.",400);
  const named=validate(()=>fieldName(input.name??prior?.name,!!systemKey));
  const duplicate=await tx.taskCustomField.findUnique({where:{nameKey:named.nameKey},select:{id:true}});
  if(duplicate&&duplicate.id!==prior?.id)throw new ApiError("Nama field sudah digunakan.",409);
  const platform=systemKey==="PLATFORM_CATEGORY"?await tx.taskCustomField.findUnique({where:{systemKey:"PLATFORM"}}):null;
  const options=validate(()=>parseOptions(input.options??prior?.options??[],type,systemKey,platform?readOptions(platform):[],prior?readOptions(prior):[]));
  const archivedAt=input.archived===true?(prior?.archivedAt??new Date()):input.archived===false?null:prior?.archivedAt??null;
  const updatedAt=new Date(Math.max(Date.now(),(prior?.updatedAt.getTime()??0)+1));
  const data={...named,type,options:options as unknown as Prisma.InputJsonValue,archivedAt,updatedAt};
  const field=prior?await tx.taskCustomField.update({where:{id:prior.id},data}):await tx.taskCustomField.create({data});
  if(prior && (type==="SELECT" || type==="MULTI_SELECT")) await refreshOptionSortKeys(tx, field.id);
  await tx.auditLog.create({data:{userId:actorId,action:prior?"UPDATE":"CREATE",entity:"TaskCustomField",entityId:field.id,details:{type:"CUSTOM_FIELD_DEFINITION",name:field.name,fieldType:field.type,archived:!!field.archivedAt}}});
  return field;
 });
}
export async function customFieldPeople(db:PrismaService,task:{assigneeId:string|null;project:{projectManagerId:string|null}},raw:unknown){
 if(raw!==undefined&&(typeof raw!=="string"||raw.length>100))throw new ApiError("Pencarian tidak valid.",400);
 const q=typeof raw==="string"?raw.trim():"";
 return db.user.findMany({where:{AND:[mentionAccessWhere(task),...(q?[{OR:[{name:{contains:q,mode:"insensitive" as const}},{email:{contains:q,mode:"insensitive" as const}}]}]:[])]},select:{id:true,name:true,email:true},orderBy:[{name:"asc"},{id:"asc"}],take:20});
}
export async function writeCustomValues(tx:Prisma.TransactionClient,actorId:string,task:{id:string;updatedAt:Date;assigneeId:string|null;project:{projectManagerId:string|null}},raw:unknown){
 const input=validate(()=>object(raw));if(validate(()=>version(input.expectedUpdatedAt))!==task.updatedAt.getTime())throw new ApiError("Task telah berubah. Muat ulang.",409);
 if(!Array.isArray(input.values)||!input.values.length||input.values.length>100)throw new ApiError("Perubahan harus berisi 1–100 field.",400);
 const changes=validate(()=> (input.values as unknown[]).map(rawValue=>{const item=object(rawValue);if(!Object.prototype.hasOwnProperty.call(item,"value"))throw new Error("Value wajib diisi.");return {fieldId:id(item.fieldId),value:item.value};}));
 if(new Set(changes.map(c=>c.fieldId)).size!==changes.length)throw new ApiError("Field duplikat.",400);
 const fields=await tx.taskCustomField.findMany({where:{archivedAt:null}});
 const existing=await tx.taskCustomFieldValue.findMany({where:{taskId:task.id}});
 const before=new Map<string,unknown>(existing.map(v=>[v.fieldId,v.value]));const next=new Map(before);
 const prepared:{field:Field;value:Value|null}[]=[];
 for(const change of changes){const field=fields.find(f=>f.id===change.fieldId);if(!field)throw new ApiError("Field tidak ditemukan atau diarsipkan.",400);const old=before.get(field.id);let value=validate(()=>normalizeValue(field,change.value,old));
  if(field.type==="PERSON"&&typeof value==="string"){
   const prior=old&&typeof old==="object"&&!Array.isArray(old)?old as {id?:string;label?:string}:null;
   if(prior?.id===value&&typeof prior.label==="string")value={id:value,label:prior.label};
   else{const person=await tx.user.findFirst({where:{AND:[{id:value},mentionAccessWhere(task)]},select:{id:true,name:true}});if(!person)throw new ApiError("User tidak aktif atau tidak memiliki akses task.",400);value={id:person.id,label:person.name};}
  }
  next.set(field.id,value);prepared.push({field,value});
 }
 validate(()=>checkPlatformCategories(fields,next));
 for(const {field,value} of prepared){if(value===null){await tx.taskCustomFieldValue.deleteMany({where:{taskId:task.id,fieldId:field.id}});continue;}const data={value:value as unknown as Prisma.InputJsonValue,...indexValue(field,value)};await tx.taskCustomFieldValue.upsert({where:{taskId_fieldId:{taskId:task.id,fieldId:field.id}},create:{taskId:task.id,fieldId:field.id,...data},update:data});}
 for(const {field,value} of prepared) if(value!==null && (field.type==="SELECT" || field.type==="MULTI_SELECT")) await refreshOptionSortKeys(tx,field.id,task.id);
 const updatedAt=new Date(Math.max(Date.now(),task.updatedAt.getTime()+1));await tx.task.update({where:{id:task.id},data:{updatedAt}});
 await tx.auditLog.create({data:{userId:actorId,action:"UPDATE",entity:"Task",entityId:task.id,details:{type:"TASK_CUSTOM_FIELDS",fieldIds:prepared.map(p=>p.field.id)}}});
 return {updatedAt,values:await tx.taskCustomFieldValue.findMany({where:{taskId:task.id,field:{archivedAt:null}},select:{fieldId:true,value:true}})};
}
