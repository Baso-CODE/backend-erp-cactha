import { Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import { timelineReadScope } from "./task-timeline";
import { normalizeAssigneeIds } from "./task-assignment-write-contract";

export async function replaceTaskAssignments(tx:Prisma.TransactionClient,taskId:string,ids:readonly string[]){
 const normalized=normalizeAssigneeIds(ids);
 const removed=await tx.taskAssignment.findMany({where:{taskId},select:{userId:true}});
 const removedIds=removed.map(a=>a.userId).filter(id=>!normalized.includes(id));
 if(removedIds.length&&await tx.taskTimeTimer.findFirst({where:{taskId,userId:{in:removedIds}},select:{userId:true}}))throw new ApiError("Hentikan timer aktif sebelum melepas assignee.",409);
 // The DB function locks the row, diffs memberships, sets the singleton-only compatibility shadow,
 // and bumps task.updatedAt. Parameterize every user ID.
 const arr=normalized.length?Prisma.sql`ARRAY[${Prisma.join(normalized)}]::text[]`:Prisma.sql`ARRAY[]::text[]`;
 await tx.$queryRaw`SELECT public.catha_tr3b_replace_assignments(${taskId},${arr}) AS changed`;
}
export async function canReadAssignedTask(tx:Prisma.TransactionClient,userId:string,taskId:string,permission="task.read"){
 try{const scope=await timelineReadScope(tx,userId,permission);return !!await tx.task.findFirst({where:{AND:[scope,{id:taskId}]},select:{id:true}});}
 catch(e){if(e instanceof ApiError&&e.status===403)return false;throw e;}
}
export async function assertNewAssigneesReachable(tx:Prisma.TransactionClient,taskId:string,ids:readonly string[]){
 for(const id of ids)if(!await canReadAssignedTask(tx,id,taskId)||!await canReadAssignedTask(tx,id,taskId,"task.update"))throw new ApiError("Assignee tidak memiliki akses baca dan update pada task hasil penugasan.",403);
}
