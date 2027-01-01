import {Prisma} from '@prisma/client';
import type {PrismaService} from '../../prisma/prisma.service';
import {ApiError} from '../../../utils/api-error';
import {timelineReadScope} from './task-timeline';
import {dependencyDatabaseReady} from './dependency-status-guard';
import {UUID} from './timeline-contract';
import {analyzeSchedule} from './schedule-contract';
export async function readScheduleAnalysis(db:PrismaService,actorId:string,projectId:unknown){
 if(typeof projectId!=='string'||!UUID.test(projectId))throw new ApiError('Pilih project yang valid.',400);
 return db.$transaction(async tx=>{
 const scope=await timelineReadScope(tx,actorId);const all=Object.keys(scope).length===0;
 if(!all&&(!scope.project||scope.assignments!==undefined))throw new ApiError('Analisis project membutuhkan akses baca seluruh project.',403);
 const project=await tx.project.findFirst({where:{id:projectId,...(!all?{projectManagerId:actorId}:{})},select:{id:true}});if(!project)throw new ApiError('Project tidak ditemukan atau tidak dapat diakses.',404);
 if(!await dependencyDatabaseReady(tx))return {available:false as const,reason:'DEPENDENCIES_UNAVAILABLE',conflicts:[],incomplete:[],tasks:[]};
 const tasks=await tx.task.findMany({where:{AND:[scope,{projectId}]},select:{id:true,taskCode:true,title:true,startDate:true,dueDate:true},take:501,orderBy:{id:'asc'}});
 if(tasks.length>500)return {available:false as const,reason:'TASK_LIMIT',conflicts:[],incomplete:[],tasks:[]};
 const edges=await tx.taskDependency.findMany({where:{kind:'BLOCKS',sourceTask:{projectId},targetTask:{projectId}},select:{sourceTaskId:true,targetTaskId:true,kind:true},take:2001});
 if(edges.length>2000)return {available:false as const,reason:'EDGE_LIMIT',conflicts:[],incomplete:[],tasks:[]};
 return {...analyzeSchedule(tasks,edges),tasks:tasks.map(t=>({id:t.id,taskCode:t.taskCode,title:t.title}))};
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:10000,maxWait:5000});
}
