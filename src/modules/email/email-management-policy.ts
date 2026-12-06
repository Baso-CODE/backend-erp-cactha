import { ApiError } from "../../utils/api-error";
export const STATUSES = ["PENDING","SENDING","SENT","FAILED","UNKNOWN","CANCELLED"] as const;
export const ACTIONS = ["retry","cancel","recover","confirm","redact"] as const;
export type Action = typeof ACTIONS[number];
export const MAX_ATTEMPTS = 3;
export const STALE_MS = 30 * 60 * 1000;
export const RETENTION_MS = 90 * 86400000;
export const REDACTED = "[Message content redacted]";
export function requireAction(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ApiError("Invalid action",400);
  const r = raw as Record<string,unknown>;
  if (Object.keys(r).some(k=>!["action","expectedUpdatedAt","note"].includes(k)) || !(ACTIONS as readonly unknown[]).includes(r.action)) throw new ApiError("Invalid action",400);
  if (typeof r.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(r.expectedUpdatedAt)) || new Date(r.expectedUpdatedAt).toISOString()!==r.expectedUpdatedAt) throw new ApiError("Invalid version",400);
  if(typeof r.note!=="string" || r.note.trim().length<10 || r.note.length>500) throw new ApiError("Alasan tindakan wajib 10–500 karakter.",400);
  return {action:r.action as Action,expectedUpdatedAt:r.expectedUpdatedAt,note:r.note.trim()};
}
export function allowedAction(row:{status:string;attempts:number;kind:string;startedAt:Date|null;updatedAt:Date;textBody:string},action:Action,now:Date) {
  switch(action){
    case "retry": return row.kind==="PROJECT_DEADLINE" && ["PENDING","FAILED"].includes(row.status) && row.attempts<MAX_ATTEMPTS;
    case "cancel": return ["PENDING","FAILED"].includes(row.status);
    case "recover": return row.status==="SENDING" && !!row.startedAt && now.getTime()-row.startedAt.getTime()>=STALE_MS;
    case "confirm": return row.status==="UNKNOWN";
    case "redact": return ["SENT","CANCELLED"].includes(row.status) && row.textBody!==REDACTED && now.getTime()-row.updatedAt.getTime()>=RETENTION_MS;
  }
}
export function dateBoundary(value: unknown, end=false) {
  if(typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError("Invalid date filter",400);
  const d=new Date(value+"T00:00:00.000Z");
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value) throw new ApiError("Invalid date filter",400);
  return new Date(d.getTime()-7*3600000+(end?86400000:0));
}
