import { createHash } from "node:crypto";
import { ApiError } from "../../utils/api-error";
import { tokenHash } from "../rbac/invitation-contract";
export const RESET_TTL_MS=30*60*1000;
export const RESET_COOLDOWN_MS=60*1000;
export const GENERIC_RESET_MESSAGE="Jika akun internal aktif memenuhi syarat, instruksi reset akan dikirim ke email terdaftar. Periksa inbox atau spam.";
export function badReset(){return new ApiError("Link reset tidak valid, kedaluwarsa atau telah digunakan. Minta link baru.",400);}
function object(v:unknown,keys:string[]){if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw new ApiError("Data tidak valid.",400);return v as Record<string,unknown>;}
export function resetEmail(v:unknown){const x=object(v,["email"]);const e=typeof x.email==="string"?x.email.trim().toLowerCase():"";if(e.length>254||! /^[^\s@\r\n,;<>]+@[^\s@\r\n,;<>]+\.[^\s@\r\n,;<>]+$/.test(e))throw new ApiError("Format email tidak valid.",400);return e;}
export function assertInternalPassword(v:unknown):asserts v is string{if(typeof v!=="string"||Array.from(v).length<15||Buffer.byteLength(v,"utf8")>512||!v.trim()||v.includes("\0"))throw new ApiError("Password minimal 15 karakter dan maksimal 512 byte.",400);}
export function parseReset(v:unknown){const x=object(v,["token","password"]);if(typeof x.token!=="string"||! /^[0-9a-f]{64}$/.test(x.token))throw badReset();assertInternalPassword(x.password);return {hash:tokenHash(x.token),password:x.password};}
export function credentialStamp(user:{id:string;email:string;password:string;updatedAt:Date}){return createHash("sha256").update(JSON.stringify([user.id,user.email,user.password,user.updatedAt.toISOString()])).digest("hex");}
export function eligible(user:{isActive:boolean;clientContact:unknown;roles:{role:{code:string;isActive:boolean}}[]}|null){return !!user&&user.isActive&&!user.clientContact&&!user.roles.some(r=>r.role.code==="CLIENT")&&user.roles.some(r=>r.role.isActive);}
export function validReset(row:{tokenHash:string|null;credentialStamp:string|null;expiresAt:Date;consumedAt:Date|null},hash:string,stamp:string,now:Date){return row.tokenHash===hash&&row.credentialStamp===stamp&&row.consumedAt===null&&row.expiresAt.getTime()>now.getTime();}
