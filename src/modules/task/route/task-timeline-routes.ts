import {Router,type Request,type Response,type NextFunction} from 'express';
import {container} from 'tsyringe';
import {PrismaService} from '../../prisma/prisma.service';
import {requirePermissions} from '../../../middleware/permission.middleware';
import {ApiError} from '../../../utils/api-error';
import {readTaskTimeline,timelineReadScope} from '../service/task-timeline';
import {TaskService} from '../service/task.service';
import {scheduleInput} from '../service/schedule-contract';
import {readScheduleAnalysis} from '../service/task-schedule-analysis';
export function registerTaskTimelineRoutes(router:Router){
 router.get('/timeline/analysis',requirePermissions('task.read'),async(req:Request,res:Response,next:NextFunction)=>{try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);res.set('Cache-Control','private, no-store');const data=await readScheduleAnalysis(container.resolve(PrismaService),actor,req.query.projectId);res.json({success:true,data});}catch(e){next(e);}});
 router.patch('/:id/timeline-schedule',requirePermissions('task.read','task.update'),async(req:Request,res:Response,next:NextFunction)=>{try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);let input:ReturnType<typeof scheduleInput>;try{input=scheduleInput(req.params.id,req.body);}catch(e){throw new ApiError(e instanceof Error?e.message:'Jadwal tidak valid.',400);}const {id,expectedUpdatedAt,startDate,dueDate}=input;const db=container.resolve(PrismaService);await db.$transaction(async tx=>{const read=await timelineReadScope(tx,actor,'task.read'),write=await timelineReadScope(tx,actor,'task.update');if(!await tx.task.findFirst({where:{AND:[read,write,{id,status:{not:'COMPLETED'}}]},select:{id:true}}))throw new ApiError('Task tidak ditemukan atau tidak dapat dijadwalkan.',403);});const result=await container.resolve(TaskService).update(id,actor,{startDate,dueDate},expectedUpdatedAt,true);res.set('Cache-Control','private, no-store');res.json({success:true,data:{id:result.id,startDate:result.startDate,dueDate:result.dueDate,updatedAt:result.updatedAt}});}catch(e){next(e);}});
 router.get('/timeline',requirePermissions('task.read'),async(req:Request,res:Response,next:NextFunction)=>{
  try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);res.set('Cache-Control','private, no-store');const data=await readTaskTimeline(container.resolve(PrismaService),actor,req.query);res.status(200).json({success:true,data});}catch(e){next(e);}
 });
}
