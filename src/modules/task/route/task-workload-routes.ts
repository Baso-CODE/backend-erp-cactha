import {Router,type Request,type Response,type NextFunction} from 'express';
import {container} from 'tsyringe';
import {PrismaService} from '../../prisma/prisma.service';
import {ApiError} from '../../../utils/api-error';
import {requirePermissions} from '../../../middleware/permission.middleware';
import {setTaskEffort,setResourceCapacity} from '../service/task-resource-settings';
import {readTaskWorkload} from '../service/task-workload';
import {TaskService} from '../service/task.service';
import {allocationInput} from '../service/allocation-contract';
export function registerTaskWorkloadRoutes(router:Router){
 const update=(fn:typeof setTaskEffort)=>async(req:Request,res:Response,next:NextFunction)=>{try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);res.set('Cache-Control','private, no-store');const data=await fn(container.resolve(PrismaService),actor,req.params.id,req.body);res.status(200).json({success:true,data});}catch(e){next(e);}};
 router.patch('/workload/effort/:id',requirePermissions('task.read','task.update'),update(setTaskEffort));
 router.patch('/workload/capacity/:id',requirePermissions('task.read','task.manage'),update(setResourceCapacity));
 router.patch('/workload/allocation/:id',requirePermissions('task.read','task.update','task.assign','task.manage'),async(req:Request,res:Response,next:NextFunction)=>{
  try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);let input:ReturnType<typeof allocationInput>;try{input=allocationInput(req.params.id,req.body);}catch(e){throw new ApiError(e instanceof Error?e.message:'Input alokasi tidak valid.',400);}const result=await container.resolve(TaskService).update(input.id,actor,{assigneeId:input.assigneeId},input.expectedUpdatedAt,false,true);res.set('Cache-Control','private, no-store');res.json({success:true,data:{id:result.id,assigneeId:result.assigneeId,updatedAt:result.updatedAt}});}catch(e){next(e);}
 });
 router.get('/workload',requirePermissions('task.read'),async(req:Request,res:Response,next:NextFunction)=>{
  try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError('Autentikasi tidak valid.',401);res.set('Cache-Control','private, no-store');const data=await readTaskWorkload(container.resolve(PrismaService),actor,req.query);res.status(200).json({success:true,data});}catch(e){next(e);}
 });
}
