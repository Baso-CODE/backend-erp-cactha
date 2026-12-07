import { AccessScope, Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import { PrismaService } from "../../prisma/prisma.service";
import { AccessScopeService } from "../../../helpers/access-scope.service";
import { id, object } from "./custom-field-contract";
import { normalizeViewConfig, viewName, visibility, canEditView, canReadView, scopeKey, assertVersion } from "./saved-view-contract";
import { lockCustomFields } from "./task-custom-fields";

function validate<T>(fn:()=>T):T{try{return fn();}catch(e){throw new ApiError(e instanceof Error?e.message:"Saved view tidak valid.",400);}}
async function access(scopes:AccessScopeService,actorId:string){
 const read=await scopes.getPermissionScope(actorId,"task.read");
 if(read===AccessScope.CLIENT)throw new ApiError("Scope CLIENT tidak didukung untuk task.",403);
 let manage=false;
 try{manage=(await scopes.getPermissionScope(actorId,"task.manage"))===AccessScope.ALL;}catch(e){if(!(e instanceof ApiError)||e.status!==403)throw e;}
 return manage;
}
const selection={id:true,name:true,ownerId:true,visibility:true,config:true,createdAt:true,updatedAt:true} satisfies Prisma.TaskSavedViewSelect;
function output<T extends {ownerId:string;visibility:string}>(row:T,actorId:string,manage:boolean){const {ownerId,...rest}=row;return {...rest,canEdit:canEditView(row,actorId,manage),isOwner:ownerId===actorId};}
export async function listTaskSavedViews(db:PrismaService,scopes:AccessScopeService,actorId:string){
 const canManageShared=await access(scopes,actorId);
 const rows=await db.taskSavedView.findMany({where:{OR:[{visibility:"SHARED"},{visibility:"PERSONAL",ownerId:actorId}]},select:selection,orderBy:[{visibility:"asc"},{name:"asc"},{id:"asc"}]});
 return {canManageShared,views:rows.map(row=>output(row,actorId,canManageShared))};
}
async function lockViews(tx:Prisma.TransactionClient){await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(73160422)`;}
function checkExpected(raw:unknown,updatedAt:Date){try{assertVersion(raw,updatedAt);}catch(e){throw new ApiError(e instanceof Error?e.message:"View telah berubah.",409);}}
export async function saveTaskSavedView(db:PrismaService,scopes:AccessScopeService,actorId:string,raw:unknown,viewId?:string){
 const manage=await access(scopes,actorId),body=validate(()=>object(raw));
 if(Object.keys(body).some(k=>!["name","visibility","config","expectedUpdatedAt"].includes(k)))throw new ApiError("Payload saved view tidak valid.",400);
 return db.$transaction(async tx=>{
  await lockViews(tx);
  const old=viewId?await tx.taskSavedView.findUnique({where:{id:validate(()=>id(viewId))}}):null;
  if(viewId&&(!old||!canReadView(old,actorId)))throw new ApiError("View tidak ditemukan.",404);
  if(old&&!canEditView(old,actorId,manage))throw new ApiError("Tidak memiliki izin mengubah view.",403);
  if(old)checkExpected(body.expectedUpdatedAt,old.updatedAt);
  const kind=validate(()=>visibility(old?.visibility??body.visibility));
  if(old&&body.visibility!==undefined&&body.visibility!==kind)throw new ApiError("Visibilitas tidak dapat diubah. Buat salinan baru.",400);
  if(kind==="SHARED"&&!manage)throw new ApiError("Shared view memerlukan task.manage scope ALL.",403);
  const namespace=scopeKey(old?.ownerId??actorId,kind);
  if(!old&&await tx.taskSavedView.count({where:{namespace}})>=50)throw new ApiError("Maksimal 50 view pada setiap scope.",400);
  const named=validate(()=>viewName(body.name??old?.name));
  const duplicate=await tx.taskSavedView.findUnique({where:{namespace_nameKey:{namespace,nameKey:named.nameKey}},select:{id:true}});
  if(duplicate&&duplicate.id!==old?.id)throw new ApiError("Nama view sudah digunakan.",409);
  // Rename does not revalidate an old snapshot; save configuration validates against the live catalog.
  let config:Prisma.InputJsonValue;
  if(old&&body.config===undefined)config=old.config as Prisma.InputJsonValue;
  else{await lockCustomFields(tx);const fields=await tx.taskCustomField.findMany();config=validate(()=>normalizeViewConfig(body.config,fields)) as unknown as Prisma.InputJsonValue;}
  const updatedAt=new Date(Math.max(Date.now(),(old?.updatedAt.getTime()??0)+1));
  const data={...named,config,updatedAt};
  const row=old?await tx.taskSavedView.update({where:{id:old.id},data,select:selection}):await tx.taskSavedView.create({data:{...data,ownerId:actorId,visibility:kind,namespace},select:selection});
  await tx.auditLog.create({data:{userId:actorId,action:old?"UPDATE":"CREATE",entity:"TaskSavedView",entityId:row.id,details:{name:row.name,visibility:kind}}});
  return output(row,actorId,manage);
 });
}
export async function deleteTaskSavedView(db:PrismaService,scopes:AccessScopeService,actorId:string,viewId:string,raw:unknown){
 const manage=await access(scopes,actorId),body=validate(()=>object(raw));
 return db.$transaction(async tx=>{await lockViews(tx);const old=await tx.taskSavedView.findUnique({where:{id:validate(()=>id(viewId))}});
  if(!old||!canReadView(old,actorId))throw new ApiError("View tidak ditemukan.",404);
  if(!canEditView(old,actorId,manage))throw new ApiError("Tidak memiliki izin menghapus view.",403);
  checkExpected(body.expectedUpdatedAt,old.updatedAt);
  await tx.taskSavedView.delete({where:{id:old.id}});
  await tx.auditLog.create({data:{userId:actorId,action:"DELETE",entity:"TaskSavedView",entityId:old.id,details:{name:old.name,visibility:old.visibility}}});
  return {message:"View dihapus. Task tidak berubah."};
 });
}
