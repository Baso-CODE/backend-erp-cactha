import type { Router,Request,Response,NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { container } from "tsyringe";
import { PrismaService } from "../prisma/prisma.service";
import { ApiError } from "../../utils/api-error";
import { allowedAuthOrigin } from "./auth-session-http";
import { PasswordResetService } from "./password-reset.service";
const makeLimiter=()=>rateLimit({windowMs:15*60*1000,limit:10,standardHeaders:true,legacyHeaders:false,message:{success:false,message:"Terlalu banyak percobaan. Coba lagi nanti."}});
function handle(action:"request"|"consume"){return async(req:Request,res:Response,next:NextFunction)=>{res.set("Cache-Control","private, no-store");try{if(!req.is("application/json")||!allowedAuthOrigin(req.get("Origin"),process.env.CORS_ORIGIN))throw new ApiError("Request origin atau format tidak diizinkan.",403);const service=new PasswordResetService(container.resolve(PrismaService));const data=await service[action](req.body);res.status(200).json({success:true,data});}catch(e){next(e instanceof ApiError?e:new ApiError("Permintaan belum dapat diproses. Coba lagi nanti.",503));}};}
export function registerPasswordReset(router:Router){router.post("/forgot-password",makeLimiter(),handle("request"));router.post("/reset-password",makeLimiter(),handle("consume"));}
