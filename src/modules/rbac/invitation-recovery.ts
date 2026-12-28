import { ApiError } from "../../utils/api-error";
import { parseEmail, COOLDOWN_MS } from "./invitation-contract";
import { MAX_BULK_ROWS } from "./bulk-invitation-policy";

export function parseRecovery(input:unknown):string[] {
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==1||!("emails" in input))throw new ApiError("Payload pencarian tidak valid.",400);
 if(!Array.isArray(input.emails)||input.emails.length<1||input.emails.length>MAX_BULK_ROWS||Buffer.byteLength(JSON.stringify(input),"utf8")>2048)throw new ApiError("Pilih 1–5 email.",400);
 const emails=input.emails.map(parseEmail);
 if(new Set(emails).size!==emails.length)throw new ApiError("Email pencarian duplikat.",400);
 return emails;
}
type Row={id:string;status:string;revision:number;deliveryStatus:string;expiresAt:Date;lastIssuedAt:Date};
export function recoveryItem(email:string,rows:Row[],hasAccount:boolean,now:Date){
 if(rows.length>1)return {email,kind:"AMBIGUOUS" as const};
 const row=rows[0];
 if(!row)return {email,kind:hasAccount?"ACCOUNT_ONLY" as const:"NOT_FOUND" as const};
 if(!["PENDING","ACCEPTED","CANCELLED"].includes(row.status)||!["ACCEPTED_BY_SMTP","UNCONFIRMED"].includes(row.deliveryStatus))return {email,kind:"AMBIGUOUS" as const};
 const pending=row.status==="PENDING", revisionAvailable=row.revision>=1&&row.revision<2147483647;
 return {email,kind:"INVITATION" as const,hasAccount,id:row.id,revision:row.revision,status:pending&&row.expiresAt<=now?"EXPIRED":row.status,deliveryStatus:row.deliveryStatus,expiresAt:row.expiresAt.toISOString(),lastIssuedAt:row.lastIssuedAt.toISOString(),canCancel:pending&&revisionAvailable,canResend:pending&&revisionAvailable&&!hasAccount&&now.getTime()-row.lastIssuedAt.getTime()>=COOLDOWN_MS,retryAfterSeconds:pending?Math.max(0,Math.ceil((row.lastIssuedAt.getTime()+COOLDOWN_MS-now.getTime())/1000)):0};
}
