import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { ApiError } from "../../../utils/api-error";
import { id, object } from "./custom-field-contract";
import { lockCustomFields } from "./task-custom-fields";
import { normalizeTemplateConfig, templateName, templateVersion, assertTemplateVersion, canReadTemplate } from "./task-template-contract";
function validate<T>(fn:()=>T):T {try{return fn();}catch(e){if(e instanceof ApiError)throw e;throw new ApiError(e instanceof Error?e.message:"Template tidak valid.",400);}}
const summary={id:true,name:true,archivedAt:true,createdAt:true,updatedAt:true} satisfies Prisma.TaskTemplateSelect;
export async function listTaskTemplates(db:PrismaService,canManage:boolean){return {canManage,templates:await db.taskTemplate.findMany({where:canManage?{}:{archivedAt:null},select:summary,orderBy:[{name:"asc"},{id:"asc"}]})};}
export async function getTaskTemplate(db:PrismaService,canManage:boolean,templateId:string){
 const row=await db.taskTemplate.findUnique({where:{id:validate(()=>id(templateId))},select:{...summary,config:true}});
 if(!row||!canReadTemplate(row.archivedAt,canManage))throw new ApiError("Template tidak ditemukan.",404);return row;
}
function checkVersion(raw:unknown,actual:Date){const version=validate(()=>templateVersion(raw));if(version!==actual.getTime())throw new ApiError("Template telah berubah. Muat ulang.",409);}
export async function saveTaskTemplate(db:PrismaService,actorId:string,raw:unknown,templateId?:string){
 const body=validate(()=>object(raw));if(Object.keys(body).some(k=>!["name","config","archived","expectedUpdatedAt"].includes(k)))throw new ApiError("Payload template tidak valid.",400);
 if(body.archived!==undefined&&typeof body.archived!=="boolean")throw new ApiError("Status arsip tidak valid.",400);
 return db.$transaction(async tx=>{
   // Same catalog lock and ordering as custom field writes, before any project lock.
   await lockCustomFields(tx);
   const old=templateId?await tx.taskTemplate.findUnique({where:{id:validate(()=>id(templateId))}}):null;
   if(templateId&&!old)throw new ApiError("Template tidak ditemukan.",404);
   if(old)checkVersion(body.expectedUpdatedAt,old.updatedAt);
   if(!old&&await tx.taskTemplate.count()>=100)throw new ApiError("Maksimal 100 template termasuk arsip.",400);
   const named=validate(()=>templateName(body.name??old?.name));
   const duplicate=await tx.taskTemplate.findUnique({where:{nameKey:named.nameKey},select:{id:true}});
   if(duplicate&&duplicate.id!==old?.id)throw new ApiError("Nama template sudah digunakan.",409);
   const archivedAt=body.archived===true?(old?.archivedAt??new Date()):body.archived===false?null:old?.archivedAt??null;
   const fields=await tx.taskCustomField.findMany({where:{archivedAt:null}});
   const config=old&&body.config===undefined&&body.archived!==false?old.config as Prisma.InputJsonValue:validate(()=>normalizeTemplateConfig(body.config??old?.config,fields)) as unknown as Prisma.InputJsonValue;
   const updatedAt=new Date(Math.max(Date.now(),(old?.updatedAt.getTime()??0)+1));
   const data={...named,archivedAt,config,updatedAt};
   const row=old?await tx.taskTemplate.update({where:{id:old.id},data,select:{...summary,config:true}}):await tx.taskTemplate.create({data,select:{...summary,config:true}});
   await tx.auditLog.create({data:{userId:actorId,action:old?"UPDATE":"CREATE",entity:"TaskTemplate",entityId:row.id,details:{name:row.name,archived:!!row.archivedAt}}});return row;
 });
}
export async function readTemplateForCreate(tx:Prisma.TransactionClient,selection:{id:string;version:number}){
 const row=await tx.taskTemplate.findUnique({where:{id:selection.id}});if(!row||row.archivedAt)throw new ApiError("Template tidak tersedia atau diarsipkan.",404);
 try{assertTemplateVersion(selection.version,row.updatedAt);}catch(e){throw new ApiError(e instanceof Error?e.message:"Template telah berubah.",409);}
 const fields=await tx.taskCustomField.findMany({where:{archivedAt:null}});
 return {id:row.id,config:validate(()=>normalizeTemplateConfig(row.config,fields))};
}
