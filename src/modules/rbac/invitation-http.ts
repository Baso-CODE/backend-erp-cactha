import type { Request, Response, NextFunction, Router } from "express";
import rateLimit from "express-rate-limit";
import { container } from "tsyringe";
import { authenticateToken } from "../../middleware/auth.middleware";
import { requirePermissions } from "../../middleware/permission.middleware";
import { ApiError } from "../../utils/api-error";
import { allowedAuthOrigin } from "../auth/auth-session-http";
import { PrismaService } from "../prisma/prisma.service";
import { InvitationService } from "./invitation.service";
import { parseRevision, uuid } from "./invitation-contract";
const limiter=rateLimit({windowMs:15*60*1000,limit:20,standardHeaders:true,legacyHeaders:false,message:{success:false,message:"Terlalu banyak percobaan. Coba lagi nanti."}});
const bulkLimiter=rateLimit({windowMs:15*60*1000,limit:20,standardHeaders:true,legacyHeaders:false,message:{success:false,message:"Terlalu banyak batch. Coba lagi nanti."}});
const lookupLimiter=rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false,message:{success:false,message:"Terlalu banyak pencarian. Coba lagi nanti."}});
function actor(req:Request) {const id=(req as Request & {user?:{id?:unknown}}).user?.id;if(typeof id!=="string"||!id)throw new ApiError("Unauthorized.",401);return id;}
function id(req:Request) {const value=req.params.id;if(typeof value!=="string"||!uuid(value))throw new ApiError("ID tidak valid.",400);return value;}
function handle(fn:(service:InvitationService,req:Request)=>Promise<unknown>,mutation=false,code=200){return async(req:Request,res:Response,next:NextFunction)=>{res.set("Cache-Control","private, no-store");try{if(mutation&&(!req.is("application/json")||!allowedAuthOrigin(req.get("Origin"),process.env.CORS_ORIGIN)))throw new ApiError("Request origin atau format tidak diizinkan.",403);const data=await fn(new InvitationService(container.resolve(PrismaService)),req);res.status(code).json({success:true,data});}catch(e){next(e instanceof ApiError?e:new ApiError("Permintaan undangan gagal. Muat ulang sebelum mencoba kembali.",500));}};}
export function registerInvitationAdmin(router:Router){const permission=requirePermissions("admin.user.create");router.get("/invitations",authenticateToken,permission,handle((s,r)=>s.list(actor(r))));router.post("/invitations",authenticateToken,permission,limiter,handle((s,r)=>s.create(actor(r),r.body),true,201));router.post("/invitations/bulk",authenticateToken,permission,bulkLimiter,handle((s,r)=>s.createBulk(actor(r),r.body),true,200));router.post("/invitations/bulk/status",authenticateToken,permission,lookupLimiter,handle((s,r)=>s.lookupBulk(actor(r),r.body),true));router.post("/invitations/:id/resend",authenticateToken,permission,limiter,handle((s,r)=>s.resend(actor(r),id(r),parseRevision(r.body)),true));router.post("/invitations/:id/cancel",authenticateToken,permission,limiter,handle((s,r)=>s.cancel(actor(r),id(r),parseRevision(r.body)),true));}
export function registerInvitationActivation(router:Router){router.post("/activate-account",limiter,handle((s,r)=>s.activate(r.body),true));}
