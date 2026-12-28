import { createHash, randomBytes } from "node:crypto";
import { ApiError } from "../../utils/api-error";
export const TTL_MS = 24 * 60 * 60 * 1000;
export const COOLDOWN_MS = 60 * 1000;
export function tokenHash(token: string) { return createHash("sha256").update(token).digest("hex"); }
export function issueToken() { const token = randomBytes(32).toString("hex"); return { token, hash: tokenHash(token) }; }
export function invalidLink() { return new ApiError("Link aktivasi tidak valid, kedaluwarsa, atau sudah digunakan. Hubungi administrator.", 400); }
function object(value: unknown, keys: string[]) { if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k=>!keys.includes(k))) throw new ApiError("Data tidak valid.",400); return value as Record<string,unknown>; }
export function parseName(value: unknown) {
 const name=typeof value==="string"?value.trim():"";
 if(!name||name.length>120||/[\r\n\x00]/.test(typeof value==="string"?value:""))throw new ApiError("Nama lengkap tidak valid.",400);
 return name;
}
export function parseEmail(value:unknown) {
 const email=typeof value==="string"?value.trim().toLowerCase():"";
 if(email.length>254||!/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email))throw new ApiError("Email tidak valid.",400);
 return email;
}
export function parseRoleIds(value:unknown) {
 if(!Array.isArray(value)||value.length<1||value.length>30||value.some(r=>typeof r!=="string"||!uuid(r)))throw new ApiError("Role tidak valid.",400);
 return [...new Set(value as string[])];
}
export function parseInvite(input:unknown) {
 const x=object(input,["name","email","roleIds"]);
 return {name:parseName(x.name),email:parseEmail(x.email),roleIds:parseRoleIds(x.roleIds)};
}
export function uuid(v: string) {return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);}
export function parseRevision(input: unknown) {const x=object(input,["expectedRevision"]); if(typeof x.expectedRevision!=="number"||!Number.isInteger(x.expectedRevision)||x.expectedRevision<1||x.expectedRevision>=2147483647)throw new ApiError("Revision tidak valid.",400);return x.expectedRevision;}
export function parseActivation(input: unknown) { const x=object(input,["token","password","name"]);if(typeof x.token!=="string"||! /^[0-9a-f]{64}$/.test(x.token))throw invalidLink();if(typeof x.password!=="string"||Array.from(x.password).length<15||Buffer.byteLength(x.password,"utf8")>512||!x.password.trim()||x.password.includes("\0"))throw new ApiError("Password minimal 15 karakter dan maksimal 512 byte.",400);return {hash:tokenHash(x.token),password:x.password,name:x.name===undefined?undefined:parseName(x.name)}; }
export function activationName(stored:string|null, supplied:string|undefined) {return supplied===undefined?parseName(stored):parseName(supplied);}
export function assertPending(row:{status:string;revision:number},expected:number) {if(row.status!=="PENDING"||row.revision!==expected||row.revision>=2147483647)throw new ApiError("Undangan telah berubah. Muat ulang.",409);}
export function isUsable(row:{status:string;expiresAt:Date;tokenHash:string|null},now:Date) {return row.status==="PENDING"&&row.tokenHash!==null&&row.expiresAt.getTime()>now.getTime();}
export function appOrigin(env:NodeJS.ProcessEnv=process.env) { const v=env.ACCOUNT_INVITATION_APP_ORIGIN??""; let u:URL;try{u=new URL(v);}catch{throw new ApiError("Invitation origin belum dikonfigurasi.",503);}if(u.origin!==v||!(["http:","https:"].includes(u.protocol))||(env.NODE_ENV==="production"&&u.protocol!=="https:")||!(env.CORS_ORIGIN??"").split(",").map(s=>s.trim()).includes(v))throw new ApiError("Invitation origin tidak valid.",503);return v;}
