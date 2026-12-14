import * as argon2 from "argon2";
import type { Prisma } from "@prisma/client";
import { ApiError } from "../../utils/api-error";
import { PrismaService } from "../prisma/prisma.service";
import { getEmailConfig, type EmailConfig } from "../email/email-config";
import { SmtpMailService } from "../email/smtp-mail.service";
import { appOrigin, issueToken } from "../rbac/invitation-contract";
import { revokeUserSessions } from "../rbac/user-admin-guard";
import { badReset, credentialStamp, eligible, GENERIC_RESET_MESSAGE, parseReset, resetEmail, RESET_COOLDOWN_MS, RESET_TTL_MS, validReset } from "./reset-contract";
import { requireResetRuntime } from "./reset-runtime";
const select={id:true,email:true,password:true,updatedAt:true,isActive:true,clientContact:{select:{id:true}},roles:{select:{role:{select:{code:true,isActive:true}}}}} as const;
async function lock(tx:Prisma.TransactionClient,id:string){await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('catha.rbac.user-admin.v1')::bigint)`;await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id"=${id} FOR UPDATE`;}
export class PasswordResetService{
 constructor(private readonly prisma:PrismaService,private readonly mail=new SmtpMailService()){}
 async request(input:unknown){
  const email=resetEmail(input); const generic={message:GENERIC_RESET_MESSAGE};
  // Validate common infrastructure before lookup, never return recipient-specific SMTP errors.
  let config:EmailConfig;let origin:string;try{config=getEmailConfig();origin=appOrigin();}catch{throw new ApiError("Password recovery belum tersedia.",503);}if(!config.enabled)throw new ApiError("Password recovery belum tersedia.",503);
  const {token,hash}=issueToken();
  const issued=await this.prisma.$transaction(async tx=>{
   await requireResetRuntime(tx);
   if(config.mode==="test"&&email!==config.testRecipient)return null;
   const candidates=await tx.user.findMany({where:{email:{equals:email,mode:"insensitive"}},select,take:2});if(candidates.length!==1)return null;
   const hint=candidates[0];await lock(tx,hint.id);
   const latest=await tx.user.findMany({where:{email:{equals:email,mode:"insensitive"}},select,take:2});const user=latest[0];if(latest.length!==1||!user||user.id!==hint.id||!eligible(user))return null;
   const now=new Date();const prior=await tx.internalPasswordReset.findUnique({where:{userId:user.id}});if(prior&&now.getTime()-prior.lastIssuedAt.getTime()<RESET_COOLDOWN_MS)return null;
   const fields={tokenHash:hash,credentialStamp:credentialStamp(user),lastIssuedAt:now,expiresAt:new Date(now.getTime()+RESET_TTL_MS),consumedAt:null};
   await tx.internalPasswordReset.upsert({where:{userId:user.id},create:{userId:user.id,...fields},update:fields});
   await tx.auditLog.create({data:{userId:null,action:"PASSWORD_RESET_REQUESTED",entity:"UserPassword",entityId:user.id,details:{source:"SELF_SERVICE"}}});
   return {recipient:email};
  });
  if(issued){try{await this.mail.send(config,{recipient:issued.recipient,subject:"Reset password Catha ERP",textBody:`Gunakan link berikut untuk membuat password baru (berlaku 30 menit, sekali pakai):\n\n${origin}/reset-password#token=${token}\n\nJika Anda tidak meminta reset, abaikan email ini.`,htmlBody:null});}catch{/* Generic response; never log token, message or SMTP error. */}}
  return generic;
 }
 async consume(input:unknown){
  const {hash,password}=parseReset(input);
  const hint=await this.prisma.$transaction(async tx=>{await requireResetRuntime(tx);return tx.internalPasswordReset.findUnique({where:{tokenHash:hash},include:{user:{select}}});});
  if(!hint||!eligible(hint.user)||!validReset(hint,hash,credentialStamp(hint.user),new Date()))throw badReset();
  if(await argon2.verify(hint.user.password,password))throw new ApiError("Password baru harus berbeda dari password sebelumnya.",400);
  const hashed=await argon2.hash(password,{type:argon2.argon2id});
  await this.prisma.$transaction(async tx=>{
   await requireResetRuntime(tx);await lock(tx,hint.userId);
   const row=await tx.internalPasswordReset.findUnique({where:{userId:hint.userId},include:{user:{select}}});
   if(!row||!eligible(row.user)||!validReset(row,hash,credentialStamp(row.user),new Date())||row.user.password!==hint.user.password)throw badReset();
   const sameEmail=await tx.user.count({where:{email:{equals:row.user.email,mode:"insensitive"}}});if(sameEmail!==1)throw badReset();
   const now=new Date();
   await tx.user.update({where:{id:row.userId},data:{password:hashed,updatedAt:new Date(Math.max(now.getTime(),row.user.updatedAt.getTime()+1))}});
   await tx.internalPasswordReset.update({where:{userId:row.userId},data:{tokenHash:null,credentialStamp:null,consumedAt:now}});
   await revokeUserSessions(tx,row.userId,"PASSWORD_RESET");
   await tx.auditLog.create({data:{userId:row.userId,action:"PASSWORD_RESET_COMPLETED",entity:"UserPassword",entityId:row.userId,details:{source:"SELF_SERVICE"}}});
  });return {reset:true};
 }
}
