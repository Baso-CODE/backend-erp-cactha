import * as argon2 from "argon2";
import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { ApiError } from "../../utils/api-error";
import { PrismaService } from "../prisma/prisma.service";
import { getEmailConfig, type EmailConfig } from "../email/email-config";
import { SmtpMailService } from "../email/smtp-mail.service";
import { activeRoles, lockAdmin } from "./user-admin-guard";
import { appOrigin, assertPending, COOLDOWN_MS, invalidLink, isUsable, issueToken, parseActivation, parseInvite, TTL_MS } from "./invitation-contract";
import { requireInvitationRuntime } from "./invitation-runtime";
const safeSelect={id:true,name:true,email:true,roleIds:true,status:true,revision:true,deliveryStatus:true,createdAt:true,lastIssuedAt:true,expiresAt:true,acceptedAt:true,cancelledAt:true} as const;
function deliveryConfig(email:string) { const origin=appOrigin(); let config:EmailConfig;try{config=getEmailConfig();}catch{throw new ApiError("Konfigurasi SMTP belum valid.",503);}if(!config.enabled||(config.mode==="test"&&email!==config.testRecipient))throw new ApiError("Email delivery belum aktif atau penerima bukan EMAIL_TEST_RECIPIENT.",503);return {config,origin}; }
async function noExistingUser(tx:Prisma.TransactionClient,email:string) { if(await tx.user.findFirst({where:{email:{equals:email,mode:"insensitive"}},select:{id:true}}))throw new ApiError("Email sudah digunakan oleh akun existing.",409); }
export class InvitationService {
 constructor(private readonly prisma:PrismaService,private readonly mail=new SmtpMailService()){}
 async list(actorId:string) {return this.prisma.$transaction(async tx=>{await requireInvitationRuntime(tx);const actor=await lockAdmin(tx,actorId,"admin.user.create");const rows=await tx.internalAccountInvitation.findMany({where:actor.owner?{}:{invitedById:actorId},select:safeSelect,orderBy:[{lastIssuedAt:"desc"},{id:"asc"}],take:101});return {items:rows.slice(0,100),truncated:rows.length>100};});}
 async create(actorId:string,input:unknown) {
  const data=parseInvite(input);const delivery=deliveryConfig(data.email);const {token,hash}=issueToken();
  const row=await this.prisma.$transaction(async tx=>{await requireInvitationRuntime(tx);const actor=await lockAdmin(tx,actorId,"admin.user.create");await activeRoles(tx,data.roleIds,actor);await noExistingUser(tx,data.email);
   const existing=await tx.internalAccountInvitation.findUnique({where:{email:data.email}});
   if(existing&&existing.status!=="CANCELLED")throw new ApiError("Undangan untuk email ini sudah tersedia. Gunakan resend atau cancel.",409);
   if(existing&&existing.revision>=2147483647)throw new ApiError("Revision limit tercapai.",409);
   if(existing&&!actor.owner&&existing.invitedById!==actorId)throw new ApiError("Undangan tidak dapat dikelola.",403);
   const now=new Date();const fields={...data,invitedById:actorId,status:"PENDING",tokenHash:hash,deliveryStatus:"UNCONFIRMED",lastIssuedAt:now,expiresAt:new Date(now.getTime()+TTL_MS),acceptedAt:null,cancelledAt:null};
   const r=existing?await tx.internalAccountInvitation.update({where:{id:existing.id},data:{...fields,revision:{increment:1}},select:safeSelect}):await tx.internalAccountInvitation.create({data:{id:randomUUID(),...fields,revision:1},select:safeSelect});
   await tx.auditLog.create({data:{userId:actorId,action:"INVITATION_CREATED",entity:"InternalAccountInvitation",entityId:r.id,details:{email:r.email,roleIds:r.roleIds,revision:r.revision}}});return r;
  });return this.deliver(row,token,hash,delivery);
 }
 async resend(actorId:string,id:string,expected:number) {
  const {token,hash}=issueToken();const result=await this.prisma.$transaction(async tx=>{await requireInvitationRuntime(tx);const actor=await lockAdmin(tx,actorId,"admin.user.create");const existing=await tx.internalAccountInvitation.findUnique({where:{id}});if(!existing||(!actor.owner&&existing.invitedById!==actorId))throw new ApiError("Undangan tidak ditemukan.",404);assertPending(existing,expected);await activeRoles(tx,existing.roleIds,actor);await noExistingUser(tx,existing.email);const now=new Date();if(now.getTime()-existing.lastIssuedAt.getTime()<COOLDOWN_MS)throw new ApiError("Tunggu minimal 60 detik sebelum resend.",429);const delivery=deliveryConfig(existing.email);
   const row=await tx.internalAccountInvitation.update({where:{id},data:{invitedById:actorId,tokenHash:hash,revision:{increment:1},deliveryStatus:"UNCONFIRMED",lastIssuedAt:now,expiresAt:new Date(now.getTime()+TTL_MS)},select:safeSelect});await tx.auditLog.create({data:{userId:actorId,action:"INVITATION_RESENT",entity:"InternalAccountInvitation",entityId:id,details:{revision:row.revision}}});return {row,delivery};});return this.deliver(result.row,token,hash,result.delivery);
 }
 async cancel(actorId:string,id:string,expected:number) {return this.prisma.$transaction(async tx=>{await requireInvitationRuntime(tx);const actor=await lockAdmin(tx,actorId,"admin.user.create");const existing=await tx.internalAccountInvitation.findUnique({where:{id}});if(!existing||(!actor.owner&&existing.invitedById!==actorId))throw new ApiError("Undangan tidak ditemukan.",404);assertPending(existing,expected);const row=await tx.internalAccountInvitation.update({where:{id},data:{status:"CANCELLED",tokenHash:null,cancelledAt:new Date(),revision:{increment:1}},select:safeSelect});await tx.auditLog.create({data:{userId:actorId,action:"INVITATION_CANCELLED",entity:"InternalAccountInvitation",entityId:id,details:{revision:row.revision}}});return row;});}
 private async deliver(row:{id:string;email:string;revision:number},token:string,hash:string,delivery:{config:EmailConfig;origin:string}) {
  let deliveryStatus="UNCONFIRMED";try{const result=await this.mail.send(delivery.config,{recipient:row.email,subject:"Aktivasi akun Catha ERP",textBody:`Anda diundang untuk membuat akun Catha ERP. Buat password sendiri melalui link berikut (berlaku 24 jam, sekali pakai):\n\n${delivery.origin}/activate-account#token=${token}\n\nJika tidak mengharapkan undangan ini, abaikan email.`,htmlBody:null});if(result.accepted)deliveryStatus="ACCEPTED_BY_SMTP";}catch{/* Never log SMTP error, token or message body. Resend is explicit. */}
  try{await this.prisma.internalAccountInvitation.updateMany({where:{id:row.id,tokenHash:hash,revision:row.revision,status:"PENDING"},data:{deliveryStatus}});}catch{deliveryStatus="UNCONFIRMED";}
  return {id:row.id,deliveryStatus};
 }
 async activate(input:unknown) {
  const {hash,password}=parseActivation(input);
  const preliminary=await this.prisma.$transaction(async tx=>{await requireInvitationRuntime(tx);return tx.internalAccountInvitation.findUnique({where:{tokenHash:hash},select:{id:true,invitedById:true,status:true,expiresAt:true,tokenHash:true}});});if(!preliminary||!isUsable(preliminary,new Date()))throw invalidLink();
  const passwordHash=await argon2.hash(password,{type:argon2.argon2id});
  await this.prisma.$transaction(async tx=>{await requireInvitationRuntime(tx);let actor:Awaited<ReturnType<typeof lockAdmin>>;try{actor=await lockAdmin(tx,preliminary.invitedById,"admin.user.create");}catch{throw invalidLink();}
   const row=await tx.internalAccountInvitation.findUnique({where:{id:preliminary.id}});if(!row||row.revision>=2147483647||row.tokenHash!==hash||row.invitedById!==preliminary.invitedById||!isUsable(row,new Date()))throw invalidLink();
   try{await activeRoles(tx,row.roleIds,actor);await noExistingUser(tx,row.email);}catch{throw invalidLink();}
   const user=await tx.user.create({data:{name:row.name,email:row.email,password:passwordHash,isActive:true,roles:{create:row.roleIds.map(roleId=>({role:{connect:{id:roleId}}}))}},select:{id:true}});
   await tx.internalAccountInvitation.update({where:{id:row.id},data:{status:"ACCEPTED",tokenHash:null,acceptedAt:new Date(),revision:{increment:1}}});await tx.auditLog.create({data:{userId:user.id,action:"INVITATION_ACCEPTED",entity:"InternalAccountInvitation",entityId:row.id,details:{invitedById:row.invitedById,userId:user.id,roleIds:row.roleIds}}});
  });return {activated:true};
 }
}
