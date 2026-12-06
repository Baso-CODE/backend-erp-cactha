import { Router,Request,Response,NextFunction } from "express";
import { injectable } from "tsyringe";
import { authenticateToken } from "../../middleware/auth.middleware";
import { ApiError } from "../../utils/api-error";
import { EmailManagementService } from "./email-management.service";
@injectable()
export class EmailManagementRouter {
  private readonly router=Router();
  constructor(private readonly service:EmailManagementService){
    this.router.use(authenticateToken);
    this.router.use((_req,res,next)=>{res.setHeader("Cache-Control","private, no-store");next();});
    const handle=(fn:(req:Request)=>Promise<unknown>)=>async(req:Request,res:Response,next:NextFunction)=>{try{res.json({success:true,data:await fn(req)});}catch(error){if(error instanceof ApiError)next(error);else{console.error("[EMAIL_MANAGEMENT] request failed");next(new ApiError("Email management request failed.",500));}}};
    const actor=(req:Request)=> (req as any).user.id as string;
    const id=(req:Request)=>{const value=req.params.id;if(typeof value!=="string"||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new ApiError("Invalid email ID",400);return value;};
    this.router.get("/",handle(req=>this.service.list(actor(req),req.query)));
    this.router.get("/:id",handle(req=>this.service.detail(actor(req),id(req))));
    this.router.post("/:id/action",handle(req=>{if(!req.is("application/json"))throw new ApiError("JSON required",415);return this.service.action(actor(req),id(req),req.body);}));
  }
  getRouter(){return this.router;}
}
