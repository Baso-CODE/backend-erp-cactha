import { Router, type Request, type Response, type NextFunction } from "express";
import { container } from "tsyringe";
import { PrismaService } from "../../prisma/prisma.service";
import { requirePermissions } from "../../../middleware/permission.middleware";
import { listRecurring,getRecurring,createRecurring,editRecurring,archiveRecurring,previewRecurring,changeRecurringState,recurringHistory } from "../service/recurring-schedules";
import { ApiError } from "../../../utils/api-error";

// Mounted after authenticateToken and before /:id in the existing TaskRoute.
export function registerRecurringScheduleRoutes(router:Router){
 const permissions=requirePermissions("task.read","task.manage","task.create");
 const handle=(status:number,fn:(db:PrismaService,actor:string,req:Request)=>Promise<unknown>)=>async(req:Request,res:Response,next:NextFunction)=>{try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError("Autentikasi tidak valid.",401);res.set("Cache-Control","private, no-store");const result=await fn(container.resolve(PrismaService),actor,req);res.status(status).json({success:true,data:result});}catch(error){next(error);}};
 router.get("/recurring-schedules",permissions,handle(200,(db,actor,req)=>listRecurring(db,actor,req.query)));
 router.get("/recurring-schedules/:scheduleId/preview",permissions,handle(200,(db,actor,req)=>previewRecurring(db,actor,req.params.scheduleId,req.query)));
 router.get("/recurring-schedules/:scheduleId/history",permissions,handle(200,(db,actor,req)=>recurringHistory(db,actor,req.params.scheduleId,req.query)));
 router.post("/recurring-schedules/:scheduleId/state",permissions,handle(200,(db,actor,req)=>changeRecurringState(db,actor,req.params.scheduleId,req.body)));
 router.get("/recurring-schedules/:scheduleId",permissions,handle(200,(db,actor,req)=>getRecurring(db,actor,req.params.scheduleId)));
 router.post("/recurring-schedules",permissions,handle(201,(db,actor,req)=>createRecurring(db,actor,req.body)));
 router.put("/recurring-schedules/:scheduleId",permissions,handle(200,(db,actor,req)=>editRecurring(db,actor,req.params.scheduleId,req.body)));
 router.post("/recurring-schedules/:scheduleId/archive",permissions,handle(200,(db,actor,req)=>archiveRecurring(db,actor,req.params.scheduleId,req.body)));
}
