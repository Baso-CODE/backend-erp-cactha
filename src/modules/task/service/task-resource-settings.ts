import {Prisma} from '@prisma/client';
import type {PrismaService} from '../../prisma/prisma.service';
import {ApiError} from '../../../utils/api-error';
import {timelineReadScope} from './task-timeline';
import {UUID} from './timeline-contract';
import {MAX_EFFORT,MAX_CAPACITY,parseResourceValue} from './resource-contract';
const opts={isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,timeout:10000,maxWait:5000};
function input(id:unknown,raw:unknown,max:number){try{if(typeof id!=='string'||!UUID.test(id))throw Error('ID tidak valid.');return {id:id.toLowerCase(),...parseResourceValue(raw,max)};}catch(e){throw new ApiError(e instanceof Error?e.message:'Input tidak valid.',400);}}
function version(expected:number,current:number){if(expected!==current)throw new ApiError('Pengaturan telah berubah. Muat ulang.',409);}
async function taskAccess(tx:Prisma.TransactionClient,actor:string,id:string){
 const read=await timelineReadScope(tx,actor),write=await timelineReadScope(tx,actor,'task.update');
 const row=await tx.task.findFirst({where:{AND:[{id},read,write]},select:{id:true,projectId:true,status:true}});
 if(!row)throw new ApiError('Task tidak ditemukan atau tidak dapat diakses.',404);return row;
}
async function capacityAccess(tx:Prisma.TransactionClient,actor:string){
 const read=await timelineReadScope(tx,actor),manage=await timelineReadScope(tx,actor,'task.manage');
 if(Object.keys(read).length||Object.keys(manage).length)throw new ApiError('Kapasitas membutuhkan task.read dan task.manage scope ALL.',403);
}
export async function setTaskEffort(db:PrismaService,actor:string,rawId:unknown,raw:unknown){
 const q=input(rawId,raw,MAX_EFFORT);
 return db.$transaction(async tx=>{
  const before=await taskAccess(tx,actor,q.id);
  const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public."Project" WHERE id=${before.projectId} FOR UPDATE`;
  if(!locked.length)throw new ApiError('Project tidak ditemukan.',404);
  const task=await taskAccess(tx,actor,q.id);
  if(task.projectId!==before.projectId||task.status==='COMPLETED')throw new ApiError('Task berubah atau selesai. Muat ulang.',409);
  const prior=await tx.taskEffortEstimate.findUnique({where:{taskId:q.id}});version(q.expectedRevision,prior?.revision??0);
  if((prior?.minutes??null)===q.minutes)return {minutes:q.minutes,revision:prior?.revision??0};
  const row=await tx.taskEffortEstimate.upsert({where:{taskId:q.id},create:{taskId:q.id,minutes:q.minutes},update:{minutes:q.minutes,revision:{increment:1}}});
  await tx.auditLog.create({data:{userId:actor,action:'UPDATE',entity:'Task',entityId:q.id,details:{type:'TASK_EFFORT_ESTIMATE',before:prior?.minutes??null,after:row.minutes,revision:row.revision}}});
  return {minutes:row.minutes,revision:row.revision};
 },opts);
}
export async function setResourceCapacity(db:PrismaService,actor:string,rawId:unknown,raw:unknown){
 const q=input(rawId,raw,MAX_CAPACITY);
 return db.$transaction(async tx=>{
  await capacityAccess(tx,actor);
  const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public."User" WHERE id=${q.id} FOR UPDATE`;
  if(!locked.length)throw new ApiError('Resource tidak ditemukan.',404);
  await capacityAccess(tx,actor);
  const user=await tx.user.findFirst({where:{id:q.id,isActive:true,roles:{none:{role:{code:'CLIENT',isActive:true}}}},select:{id:true}});
  if(!user)throw new ApiError('Resource internal aktif diperlukan.',404);
  const prior=await tx.resourceCapacity.findUnique({where:{userId:q.id}});version(q.expectedRevision,prior?.revision??0);
  if((prior?.minutes??null)===q.minutes)return {minutes:q.minutes,revision:prior?.revision??0};
  const row=await tx.resourceCapacity.upsert({where:{userId:q.id},create:{userId:q.id,minutes:q.minutes},update:{minutes:q.minutes,revision:{increment:1}}});
  await tx.auditLog.create({data:{userId:actor,action:'UPDATE',entity:'User',entityId:q.id,details:{type:'RESOURCE_CAPACITY',before:prior?.minutes??null,after:row.minutes,revision:row.revision}}});
  return {minutes:row.minutes,revision:row.revision};
 },opts);
}
