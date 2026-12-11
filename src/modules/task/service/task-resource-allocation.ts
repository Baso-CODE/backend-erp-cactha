import type {Prisma} from '@prisma/client';
import {ApiError} from '../../../utils/api-error';
import {timelineReadScope} from './task-timeline';
export async function requireGlobalAllocation(tx:Prisma.TransactionClient,actor:string){
 for(const permission of ['task.read','task.update','task.assign','task.manage']){
  if(Object.keys(await timelineReadScope(tx,actor,permission)).length!==0)throw new ApiError('Alokasi membutuhkan seluruh permission task dengan scope ALL.',403);
 }
}
export async function canAllocateGlobally(tx:Prisma.TransactionClient,actor:string){
 try{await requireGlobalAllocation(tx,actor);return true;}catch(e){if(e instanceof ApiError&&e.status===403)return false;throw e;}
}
export async function assertAllocationTarget(tx:Prisma.TransactionClient,id:string){
 const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public."User" WHERE id=${id} FOR SHARE`;
 if(!locked.length||!await tx.user.findFirst({where:{id,isActive:true,roles:{none:{role:{code:'CLIENT',isActive:true}}}},select:{id:true}}))throw new ApiError('Resource internal aktif diperlukan.',404);
}
