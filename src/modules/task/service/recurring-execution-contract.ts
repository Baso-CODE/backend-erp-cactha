import { ApiError } from "../../../utils/api-error";
import { object, version } from "./recurrence-contract";
import { enumerateOccurrences } from "./recurrence-engine";
import type { Prisma } from "@prisma/client";
// RT8B: production is a separate explicit opt-in, tied to a verified database and application role.
const marker="CATHA_RECURRING_RT8B_PRODUCTION";
const reserved=new Set(["development","postgres","template0","template1"]);
function productionIdentity(env:NodeJS.ProcessEnv){
 const db=env.RECURRING_TASKS_PRODUCTION_DATABASE,role=env.RECURRING_TASKS_PRODUCTION_ROLE;
 if(!db||!role||db.trim()!==db||role.trim()!==role||reserved.has(db.toLowerCase())||db.length>63||role.length>63)return null;
 return {db,role};
}
export function executionEnabled(env=process.env){
 if(env.RECURRING_TASKS_ENABLED!=="true")return false;
 if(env.NODE_ENV==="development")return true;
 return env.NODE_ENV==="production"&&env.RECURRING_TASKS_PRODUCTION_ENABLED==="true"&&productionIdentity(env)!==null;
}
export function requireExecutionEnabled(){if(!executionEnabled())throw new ApiError("Eksekusi recurring belum diaktifkan.",409);}
export async function assertDevelopmentDatabase(tx:Prisma.TransactionClient){const rows=await tx.$queryRaw<{db:string;schema:string}[]>`SELECT current_database() AS db, current_schema() AS schema`;if(rows[0]?.db!=="development"||rows[0]?.schema!=="public")throw new ApiError("Database recurring execution bukan development/public.",409);}
export async function assertExecutionDatabase(tx:Prisma.TransactionClient){
 requireExecutionEnabled();
 if(process.env.NODE_ENV==="development")return assertDevelopmentDatabase(tx);
 const identity=productionIdentity(process.env);
 const rows=await tx.$queryRaw<{db:string;schema:string;role:string;marker:string|null}[]>`SELECT current_database() AS db, current_schema() AS schema, current_user AS role, obj_description(to_regclass('public."TaskRecurringSchedule"'),'pg_class') AS marker`;
 const row=rows[0];
 if(!identity||!row||row.db!==identity.db||row.schema!=="public"||row.role!==identity.role||row.marker!==marker)throw new ApiError("Database identity recurring production tidak sesuai.",409);
}
export function lifecycleCommand(raw:unknown){const o=object(raw);if(Object.keys(o).some(k=>k!=="action"&&k!=="expectedVersion"))throw Error("Field lifecycle tidak dikenal.");if(o.action!=="ACTIVATE"&&o.action!=="PAUSE"&&o.action!=="RESUME"&&o.action!=="RETRY")throw Error("Aksi lifecycle tidak valid.");return {action:o.action,expectedVersion:version(o.expectedVersion)};}
export function firstOccurrence(raw:unknown,from:Date){const o=enumerateOccurrences(raw,from,null,1).occurrences[0];return o?new Date(o.scheduledFor):null;}
export function occurrenceAt(raw:unknown,cursor:Date){const o=enumerateOccurrences(raw,cursor,cursor,1).occurrences[0];if(!o)throw new ApiError("Cursor occurrence tidak sesuai konfigurasi.",409);return o;}
export function nextOccurrence(raw:unknown,cursor:Date){return firstOccurrence(raw,new Date(cursor.getTime()+1));}
export function failurePlan(attempts:number,now:Date,permanent:boolean){const count=Math.min(attempts+1,3);const terminal=permanent||count>=3;return {attempts:count,status:terminal?"FAILED":"ACTIVE",nextAttemptAt:terminal?null:new Date(now.getTime()+count*60_000)};}
// RT8A: bounded catch-up, explicit review rather than silent deletion.
export const MAX_CATCHUP_MS = 7 * 24 * 60 * 60_000;
export class BacklogExpiredError extends ApiError {
 constructor(){super("Occurrence melewati batas catch-up 7 hari. Arsipkan jadwal dan buat jadwal baru setelah review.",409);}
}
export function assertCatchupAllowed(cursor:Date,now:Date){
 if(now.getTime()-cursor.getTime()>MAX_CATCHUP_MS)throw new BacklogExpiredError();
}
export function nextFairAttempt(next:Date|null,now:Date):Date|null{
 if(!next)return null;
 // Requeue overdue schedules behind other currently due schedules.
 return next.getTime()<=now.getTime()?new Date(now.getTime()+60_000):next;
}
// Task readers may see the generated task and occurrence, not private schedule IDs.
export function publicTaskAuditDetails(details:Prisma.JsonValue):Prisma.JsonValue{
 if(details&&typeof details==="object"&&!Array.isArray(details)&&details.type==="TASK_RECURRING_GENERATED"){
  return {type:"TASK_RECURRING_GENERATED",scheduledFor:details.scheduledFor??null,ordinal:details.ordinal??null,taskCode:details.taskCode??null};
 }
 return details;
}
// Task start/due use date-only UTC midnight, matching existing task date input ISO convention.
export function taskDate(date:string){return new Date(date+"T00:00:00.000Z");}
