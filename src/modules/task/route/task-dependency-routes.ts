import { Router,type Request,type Response,type NextFunction } from "express";
import { container } from "tsyringe";
import { PrismaService } from "../../prisma/prisma.service";
import { requirePermissions } from "../../../middleware/permission.middleware";
import { ApiError } from "../../../utils/api-error";
import { listDependencies,createDependency,deleteDependency,dependencyOptions,dependencyGraph } from "../service/task-dependencies";
export function registerTaskDependencyRoutes(router:Router){
  const handle=(status:number,fn:(db:PrismaService,actor:string,req:Request)=>Promise<unknown>)=>async(req:Request,res:Response,next:NextFunction)=>{try{const actor=(req as Request&{user?:{id?:string}}).user?.id;if(!actor)throw new ApiError("Autentikasi tidak valid.",401);res.set("Cache-Control","private, no-store");const data=await fn(container.resolve(PrismaService),actor,req);res.status(status).json({success:true,data});}catch(e){next(e);}};
  const read=requirePermissions("task.read"),write=requirePermissions("task.read","task.update","task.manage");
  router.get("/:id/dependency-graph",read,handle(200,(db,actor,req)=>dependencyGraph(db,actor,req.params.id)));
  router.get("/:id/dependencies",read,handle(200,(db,actor,req)=>listDependencies(db,actor,req.params.id,req.query)));
  router.get("/:id/dependency-options",write,handle(200,(db,actor,req)=>dependencyOptions(db,actor,req.params.id,req.query)));
  router.post("/:id/dependencies",write,handle(201,(db,actor,req)=>createDependency(db,actor,req.params.id,req.body)));
  router.delete("/:id/dependencies/:dependencyId",write,handle(200,(db,actor,req)=>deleteDependency(db,actor,req.params.id,req.params.dependencyId)));
}
