import { object } from "./recurrence-contract";
import { enumerateOccurrences } from "./recurrence-engine";
const DAY=86_400_000;
export type PreviewQuery={from:Date;limit:number;lookbackDays:number};
export function normalizePreview(raw:unknown,now:Date):PreviewQuery{
 const o=object(raw);if(Object.keys(o).some(k=>!["from","limit","lookbackDays"].includes(k)))throw Error("Field preview tidak dikenal.");
 const parse=(v:unknown,def:number,max:number)=>{if(v===undefined)return def;if(typeof v!=="string"||!/^[1-9]\d*$/.test(v)||Number(v)>max)throw Error("Limit preview tidak valid.");return Number(v);};
 let from=now;if(o.from!==undefined){if(typeof o.from!=="string"||!Number.isFinite(Date.parse(o.from))||new Date(o.from).toISOString()!==o.from)throw Error("from harus ISO UTC canonical.");from=new Date(o.from);}
 return {from,limit:parse(o.limit,10,30),lookbackDays:parse(o.lookbackDays,7,30)};
}
export function previewWindow(now:Date,lookbackDays:number){return {from:new Date(now.getTime()-lookbackDays*DAY),to:now};}
export function planPreview(recurrence:unknown,q:PreviewQuery,now:Date,recorded:Date[]){
 const window=previewWindow(now,q.lookbackDays);
 // At most one occurrence per local day; 30-day inclusive window <=31 candidates.
 const history=enumerateOccurrences(recurrence,window.from,window.to,32);
 const existing=new Set(recorded.map(d=>d.toISOString()));
 const unrecorded=history.occurrences.filter(o=>!existing.has(o.scheduledFor));
 return {mode:"PREVIEW_ONLY" as const,asOf:now.toISOString(),upcoming:enumerateOccurrences(recurrence,q.from,null,q.limit),due:{windowFrom:window.from.toISOString(),windowTo:window.to.toISOString(),recordedCount:history.occurrences.length-unrecorded.length,unrecorded:unrecorded.slice(0,q.limit),hasMore:unrecorded.length>q.limit}};
}
