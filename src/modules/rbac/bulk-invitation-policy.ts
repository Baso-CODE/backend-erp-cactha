import { ApiError } from "../../utils/api-error";
import { parseEmail, parseRoleIds } from "./invitation-contract";
import type { ManagedRole } from "./user-admin-policy";

export const MAX_BULK_ROWS=5;
const MAX_BYTES=16*1024;
export type BulkRow = {index:number;email:string;roleIds:string[]};
export type BulkIssue = {index:number;email?:string;status:"INVALID"|"DUPLICATE_IN_BATCH"|"EXISTING_ACCOUNT"|"EXISTING_INVITATION"|"FORBIDDEN_ROLE"|"DELIVERY_UNAVAILABLE"|"UNKNOWN"|"NOT_PROCESSED"};
export type BulkCreated = {index:number;email:string;status:"CREATED";id:string;revision:number;deliveryStatus:string};
export type BulkResult = BulkIssue|BulkCreated;
export function parseBulk(input:unknown):{rows:BulkRow[];issues:BulkIssue[];count:number} {
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==1||!("rows" in input))throw new ApiError("Payload bulk tidak valid.",400);
 const raw=input.rows;
 if(!Array.isArray(raw)||raw.length<1||raw.length>MAX_BULK_ROWS||Buffer.byteLength(JSON.stringify(input),"utf8")>MAX_BYTES)throw new ApiError("Pilih 1–5 penerima dengan payload valid.",400);
 const candidates=raw.map((value:unknown,index:number)=>{
  let email:string|undefined;
  let roleIds:string[]|undefined;
  if(value&&typeof value==="object"&&!Array.isArray(value)){
   const row=value as Record<string,unknown>;
   try{email=parseEmail(row.email);}catch{}
   if(Object.keys(row).length===2&&"email" in row&&"roleIds" in row)try{roleIds=parseRoleIds(row.roleIds);}catch{}
  }
  return {index,email,roleIds};
 });
 const counts=new Map<string,number>();
 for(const r of candidates)if(r.email)counts.set(r.email,(counts.get(r.email)??0)+1);
 const rows:BulkRow[]=[],issues:BulkIssue[]=[];
 for(const r of candidates){
  if(r.email&&(counts.get(r.email)??0)>1)issues.push({index:r.index,email:r.email,status:"DUPLICATE_IN_BATCH"});
  else if(!r.email||!r.roleIds)issues.push({index:r.index,email:r.email,status:"INVALID"});
  else rows.push({index:r.index,email:r.email,roleIds:r.roleIds});
 }
 return {rows,issues,count:raw.length};
}
const blocked=new Set(["OWNER","ADMIN","CLIENT"]);
// Team directory read is an existing operational permission (e.g. PROJECT_MANAGER).
// Keep the admin namespace fail-closed for every other permission.
const allowedAdministrativeReads=new Set(["admin.team.read"]);
export function assertBulkRoles(roles:ManagedRole[]) {
 if(roles.some(r=>!r.isActive||blocked.has(r.code)||r.permissions.some(g=>g.permission.code.startsWith("admin.")&&!allowedAdministrativeReads.has(g.permission.code))))throw new ApiError("Role administratif atau CLIENT tidak tersedia melalui bulk.",403);
}
// Process-local guard: bounded and deliberately no parallel SMTP batches.
const WINDOW_MS=15*60*1000, MAX_ROWS=20, MAX_ACTORS=1000;
const windows=new Map<string,{ends:number;used:number}>();
let busy=false;
export function acquireBulkBudget(actorId:string,count:number,now=Date.now()):()=>void {
 if(busy)throw new ApiError("Batch lain sedang diproses. Coba lagi nanti.",429);
 if(!Number.isInteger(count)||count<1||count>MAX_BULK_ROWS)throw new ApiError("Jumlah penerima tidak valid.",400);
 for(const [key,entry] of windows)if(entry.ends<=now)windows.delete(key);
 let entry=windows.get(actorId);
 if(!entry){if(windows.size>=MAX_ACTORS)throw new ApiError("Bulk sementara sibuk.",429);entry={ends:now+WINDOW_MS,used:0};}
 if(entry.used+count>MAX_ROWS)throw new ApiError("Maksimal 20 penerima bulk per 15 menit.",429);
 entry.used+=count;windows.set(actorId,entry);busy=true;
 let released=false;
 return ()=>{if(!released){released=true;busy=false;}};
}
