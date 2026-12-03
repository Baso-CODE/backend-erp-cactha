import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import sharp from "sharp";
import { ApiError } from "../../utils/api-error";
import type { PrismaService } from "../prisma/prisma.service";

const KEY = "CATHA";
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const permissions = ["crm.quotation.read", "crm.quotation.update"];
type DB = Prisma.TransactionClient;
function bad(message: string): never { throw new ApiError(message, 400); }
function record(raw: unknown, keys: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) bad("Payload identity tidak valid.");
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some(k => !keys.includes(k)) || keys.some(k => !Object.prototype.hasOwnProperty.call(r,k))) bad("Field identity tidak lengkap atau tidak dikenal.");
  return r;
}
function str(raw: unknown, max: number, field: string, optional = false): string {
  if (typeof raw !== "string" || raw.trim().length > max || (!optional && !raw.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw)) bad(`${field} tidak valid.`);
  return raw.trim();
}
function version(raw: unknown, nullable = false): string | null {
  if (raw === null && nullable) return null;
  if (typeof raw !== "string" || !UUID.test(raw)) bad("Versi identity tidak valid.");
  return raw;
}
export function parseIssue(raw: unknown) {
  const r = record(raw,["expectedUpdatedAt","identityVersion","sign"]);
  const ts = r.expectedUpdatedAt;
  if (typeof ts !== "string" || !Number.isFinite(Date.parse(ts)) || new Date(ts).toISOString() !== ts) bad("expectedUpdatedAt tidak valid.");
  if (typeof r.sign !== "boolean") bad("Pilihan tanda tangan wajib boolean.");
  return { expectedUpdatedAt: ts, identityVersion: version(r.identityVersion)!, sign: r.sign };
}
export function assertVersion(expected: string | null, current: string | null) {
  if (expected !== current) throw new ApiError("Identitas perusahaan berubah. Muat ulang pengaturan atau konfirmasi.",409);
}
export function assertCanSign(actorId: string, signerId: string | null, hasSignature: boolean, eligible: boolean) {
  if (actorId !== signerId || !hasSignature || !eligible) throw new ApiError("Hanya penandatangan aktif yang ditunjuk dan memiliki signature dapat menandatangani quotation.",403);
}
export async function normalizeImage(raw: unknown, kind: "logo" | "signature"): Promise<string> {
  if (typeof raw !== "string" || raw.length > 700000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw)) bad("Gunakan PNG, JPEG atau WebP maksimal 500 KB.");
  try {
    const bytes = Buffer.from(raw.split(",")[1], "base64");
    if (!bytes.length || bytes.length > 512000) bad("Ukuran gambar maksimal 500 KB.");
    const pipeline = sharp(bytes,{limitInputPixels:4000000,failOn:"error"});
    const meta = await pipeline.metadata();
    if (!meta.format || !["png","jpeg","webp"].includes(meta.format) || (meta.pages ?? 1) !== 1 || !meta.width || !meta.height || meta.width > 3000 || meta.height > 3000) bad("Format atau dimensi gambar tidak valid.");
    const result = await pipeline.rotate().resize({width:kind === "logo" ? 1000 : 600,height:kind === "logo" ? 500 : 300,fit:"inside",withoutEnlargement:true}).png({compressionLevel:9}).toBuffer();
    if (result.length > 256000) bad("Gambar hasil konversi terlalu besar. Gunakan gambar yang lebih sederhana.");
    return `data:image/png;base64,${result.toString("base64")}`;
  } catch (e) { if (e instanceof ApiError) throw e; return bad("Gambar tidak dapat diproses."); }
}
async function actor(db: DB, id: string) {
  const u = await db.user.findFirst({
    where: { id, isActive: true, clientContact: { is: null } },
    select: {
      id: true, name: true,
      roles: {
        where: { role: { isActive: true } },
        select: { role: { select: { code: true, permissions: { select: { permission: { select: { code: true } } } } } } },
      },
    },
  });
  if (!u) throw new ApiError("Akses internal tidak tersedia.",403);
  const codes = u.roles.flatMap(r=>r.role.permissions.map(p=>p.permission.code));
  return {id:u.id,name:u.name,owner:u.roles.some(r=>r.role.code === "OWNER"),eligible:permissions.every(p=>codes.includes(p))};
}
async function eligibleSigner(db: DB,id: string | null) {
  if (!id) return null;
  const u = await db.user.findFirst({where:{id,isActive:true,clientContact:{is:null},AND:permissions.map(code=>({roles:{some:{role:{isActive:true,permissions:{some:{permission:{code}}}}}}}))},select:{id:true,name:true}});
  return u;
}
async function settingsLocked(db: DB) {
  await db.$queryRaw`SELECT "id" FROM "QuotationIdentitySettings" WHERE "id" = ${KEY} FOR UPDATE`;
  return db.quotationIdentitySettings.findUnique({where:{id:KEY}});
}
type Settings = NonNullable<Awaited<ReturnType<typeof settingsLocked>>>;
function company(s: Settings) { return {name:s.companyName,address:s.address,email:s.email,phone:s.phone,logoDataUrl:s.logoDataUrl}; }
function publicSettings(s: Settings | null) {
  return s ? {version:s.version,...company(s),signatoryId:s.signatoryId,signatoryTitle:s.signatoryTitle,hasSignature:!!s.signatureDataUrl} : null;
}
export async function getIdentitySettings(db: PrismaService, actorId: string, search: string) {
  const u = await actor(db,actorId);
  const s = await db.quotationIdentitySettings.findUnique({where:{id:KEY}});
  if (!u.owner && (!u.eligible || s?.signatoryId !== actorId)) throw new ApiError("Hanya OWNER atau penandatangan yang ditunjuk dapat membuka pengaturan.",403);
  const selected = await eligibleSigner(db,s?.signatoryId ?? null);
  const q = search.trim().slice(0,100);
  const candidates = u.owner ? await db.user.findMany({where:{isActive:true,clientContact:{is:null},AND:[...permissions.map(code=>({roles:{some:{role:{isActive:true,permissions:{some:{permission:{code}}}}}}})),...(q?[{name:{contains:q,mode:Prisma.QueryMode.insensitive}}]:[])]},select:{id:true,name:true},orderBy:[{name:"asc"},{id:"asc"}],take:50}) : [];
  return {settings:publicSettings(s),owner:u.owner,selfId:u.id,canUpload:!!selected && selected.id === u.id,selected,candidates};
}
export async function saveIdentitySettings(db: PrismaService, actorId: string, raw: unknown) {
  const u = await actor(db,actorId);
  if (!u.owner) throw new ApiError("Hanya OWNER dapat mengubah company identity.",403);
  const r=record(raw,["expectedVersion","name","address","email","phone","logoDataUrl","signatoryId","signatoryTitle"]);
  const expected=version(r.expectedVersion,true);
  const companyName=str(r.name,120,"Nama perusahaan"),address=str(r.address,600,"Alamat"),email=str(r.email,254,"Email"),phone=str(r.phone,80,"Telepon");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad("Email perusahaan tidak valid.");
  const signatoryId=version(r.signatoryId,true), signatoryTitle=str(r.signatoryTitle,100,"Jabatan",true);
  if (!!signatoryId !== !!signatoryTitle) bad("Pilih penandatangan dan isi jabatan, atau kosongkan keduanya.");
  const newLogo=r.logoDataUrl === null ? null : await normalizeImage(r.logoDataUrl,"logo");
  try {return await db.$transaction(async tx=>{
    const current=await settingsLocked(tx);
    if (!(await actor(tx,actorId)).owner) throw new ApiError("Akses OWNER diperlukan.",403);
    assertVersion(expected,current?.version ?? null);
    if (signatoryId && !await eligibleSigner(tx,signatoryId)) bad("Penandatangan tidak aktif atau tidak memiliki akses quotation.");
    const logoDataUrl=newLogo ?? current?.logoDataUrl;
    if (!logoDataUrl || !PNG.test(logoDataUrl)) bad("Upload logo perusahaan terlebih dahulu.");
    // Changing authorized signer revokes the old stored image; OWNER cannot upload someone else's signature.
    const signatureDataUrl=current?.signatoryId === signatoryId ? current?.signatureDataUrl ?? null : null;
    const data={version:randomUUID(),companyName,address,email,phone,logoDataUrl,signatoryId,signatoryTitle:signatoryTitle||null,signatureDataUrl};
    const updated=current ? await tx.quotationIdentitySettings.update({where:{id:KEY},data}) : await tx.quotationIdentitySettings.create({data:{id:KEY,...data}});
    await tx.auditLog.create({data:{userId:actorId,action:"UPDATE",entity:"QuotationIdentitySettings",entityId:KEY,details:{operation:"COMPANY_IDENTITY",version:updated.version,signatoryId,signatureCleared:!!current?.signatureDataUrl&&!signatureDataUrl}}});
    return publicSettings(updated);
  });} catch(e) {if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ApiError("Pengaturan sudah dibuat. Muat ulang.",409);throw e;}
}
export async function saveOwnSignature(db: PrismaService,actorId: string,raw: unknown) {
  const r=record(raw,["expectedVersion","signatureDataUrl"]);
  const expected=version(r.expectedVersion);
  const u=await actor(db,actorId), before=await db.quotationIdentitySettings.findUnique({where:{id:KEY}});
  if (!u.eligible || before?.signatoryId !== actorId) throw new ApiError("Anda bukan penandatangan yang ditunjuk.",403);
  const signatureDataUrl=r.signatureDataUrl === null ? null : await normalizeImage(r.signatureDataUrl,"signature");
  return db.$transaction(async tx=>{
    const s=await settingsLocked(tx);
    assertVersion(expected,s?.version??null);
    if (!s || s.signatoryId!==actorId || !await eligibleSigner(tx,actorId)) throw new ApiError("Akses tanda tangan ditolak.",403);
    const updated=await tx.quotationIdentitySettings.update({where:{id:KEY},data:{version:randomUUID(),signatureDataUrl}});
    await tx.auditLog.create({data:{userId:actorId,action:"UPDATE",entity:"QuotationIdentitySettings",entityId:KEY,details:{operation:signatureDataUrl ? "SIGNATURE_UPLOAD":"SIGNATURE_REVOKE",version:updated.version,signatoryId:actorId}}});
    return publicSettings(updated);
  });
}
export async function makeIssuedIdentity(tx: DB, actorId: string, expected: string, sign: boolean) {
  const s=await settingsLocked(tx);
  if (!s) throw new ApiError("OWNER harus menyimpan company identity terlebih dahulu.",409);
  assertVersion(expected,s.version);
  const u=await actor(tx,actorId);
  if (!u.eligible) throw new ApiError("Akses penerbitan ditolak.",403);
  if (sign) {
    assertCanSign(actorId,s.signatoryId,!!s.signatureDataUrl,!!await eligibleSigner(tx,actorId));
    str(u.name,200,"Nama penandatangan");
    str(s.signatoryTitle,100,"Jabatan penandatangan");
  }
  if (!PNG.test(s.logoDataUrl) || (sign && (!s.signatureDataUrl || !PNG.test(s.signatureDataUrl)))) throw new ApiError("Aset identity tidak valid.",409);
  return {schemaVersion:1,version:s.version,company:company(s),issuedAt:new Date().toISOString(),issuedById:actorId,signatory:sign?{userId:actorId,name:u.name,title:s.signatoryTitle!,signatureDataUrl:s.signatureDataUrl!}:null};
}
export async function loadDocumentIdentity(db: PrismaService, id:string, actorId:string, scope:string) {
  await actor(db,actorId);
  if (!["OWN","ALL"].includes(scope)) throw new ApiError("Akses quotation ditolak.",403);
  return db.$transaction(async tx=>{
    // Same locking order as issuance. Never return live signature image in a draft.
    await tx.$queryRaw`SELECT "id" FROM "Quotation" WHERE "id" = ${id} FOR SHARE`;
    const q=await tx.quotation.findFirst({where:{id,...(scope!=="ALL"?{lead:{assigneeId:actorId}}:{})},select:{updatedAt:true,status:true,pricingDocument:true,documentIdentity:{select:{data:true}}}});
    if (!q) throw new ApiError("Quotation tidak ditemukan atau tidak dapat diakses.",404);
    const quotationUpdatedAt=q.updatedAt.toISOString();
    if (q.documentIdentity) return {kind:"ISSUED",quotationUpdatedAt,version:`issued:${q.updatedAt.toISOString()}`,snapshot:q.documentIdentity.data,canSign:false,signatoryName:null,signatoryTitle:null};
    if (q.status!=="DRAFT") return {kind:"LEGACY",quotationUpdatedAt,version:"legacy",snapshot:null,canSign:false,signatoryName:null,signatoryTitle:null};
    const s=await tx.quotationIdentitySettings.findUnique({where:{id:KEY}});
    if (!s) return {kind:"UNCONFIGURED",quotationUpdatedAt,version:"unconfigured",snapshot:null,canSign:false,signatoryName:null,signatoryTitle:null};
    const selected=await eligibleSigner(tx,s.signatoryId);
    return {kind:"DRAFT",quotationUpdatedAt,version:s.version,snapshot:{schemaVersion:1,version:s.version,company:company(s),issuedAt:null,issuedById:null,signatory:null},canSign:!!selected&&selected.id===actorId&&!!s.signatureDataUrl,signatoryName:selected?.name??null,signatoryTitle:s.signatoryTitle};
  });
}
