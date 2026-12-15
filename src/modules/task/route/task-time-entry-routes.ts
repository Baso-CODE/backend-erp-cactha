import {Router,type Request,type Response,type NextFunction} from 'express';
import {container} from 'tsyringe';
import {PrismaService} from '../../prisma/prisma.service';
import {requirePermissions} from '../../../middleware/permission.middleware';
import {ApiError} from '../../../utils/api-error';
import {readTimeEntries,createTimeEntry,changeTimeEntry,readTimer,startTimer,finishTimer,readTeamTimesheet} from '../service/task-time-entry';
import {readWeeks,readWeekDetail,submitWeek,decideWeek} from '../service/task-timesheet-week';
function actor(req:Request){const id=(req as Request&{user?:{id?:string}}).user?.id;if(!id)throw new ApiError('Autentikasi tidak valid.',401);return id;}
export function registerTaskTimeEntryRoutes(router:Router){
 router.get('/timesheet-weeks',requirePermissions('task.read'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await readWeeks(container.resolve(PrismaService),actor(req),req.query)});}catch(e){next(e);}});
 router.get('/timesheet-weeks/:week/:userId',requirePermissions('task.read','task.manage'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await readWeekDetail(container.resolve(PrismaService),actor(req),req.params.userId,req.params.week)});}catch(e){next(e);}});
 router.post('/timesheet-weeks/:week/submit',requirePermissions('task.read'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await submitWeek(container.resolve(PrismaService),actor(req),req.params.week,req.body)});}catch(e){next(e);}});
 router.patch('/timesheet-weeks/:week/:userId',requirePermissions('task.read','task.manage'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await decideWeek(container.resolve(PrismaService),actor(req),req.params.userId,req.params.week,req.body)});}catch(e){next(e);}});

 router.get('/time-timer',async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await readTimer(container.resolve(PrismaService),actor(req))});}catch(e){next(e);}});
 router.post('/time-timer/start',requirePermissions('task.read','task.update'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await startTimer(container.resolve(PrismaService),actor(req),req.body)});}catch(e){next(e);}});
 router.post('/time-timer/stop',requirePermissions('task.read','task.update'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await finishTimer(container.resolve(PrismaService),actor(req),req.body,'stop')});}catch(e){next(e);}});
 router.post('/time-timer/cancel',async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await finishTimer(container.resolve(PrismaService),actor(req),req.body,'cancel')});}catch(e){next(e);}});
 router.get('/team-timesheet',requirePermissions('task.read','task.manage'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await readTeamTimesheet(container.resolve(PrismaService),actor(req),req.query)});}catch(e){next(e);}});
 router.get('/my-timesheet',requirePermissions('task.read'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await readTimeEntries(container.resolve(PrismaService),actor(req),req.query)});}catch(e){next(e);}});
 router.get('/:id/time-entries',requirePermissions('task.read'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await readTimeEntries(container.resolve(PrismaService),actor(req),req.query,req.params.id)});}catch(e){next(e);}});
 router.post('/:id/time-entries',requirePermissions('task.read','task.update'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.status(201).json({success:true,data:await createTimeEntry(container.resolve(PrismaService),actor(req),req.params.id,req.body)});}catch(e){next(e);}});
 router.patch('/:id/time-entries/:entryId',requirePermissions('task.read','task.update'),async(req:Request,res:Response,next:NextFunction)=>{try{res.set('Cache-Control','private, no-store');res.json({success:true,data:await changeTimeEntry(container.resolve(PrismaService),actor(req),req.params.id,req.params.entryId,req.body)});}catch(e){next(e);}});
}
