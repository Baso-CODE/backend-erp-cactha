import { dateOnly, normalizeRecurrence, type Recurrence } from "./recurrence-contract";

const DAY=86_400_000, WIB=7*3_600_000;
const FIRST=Date.parse("1900-01-01T00:00:00Z"), LAST=Date.parse("2199-12-31T00:00:00Z");
export type PlannedOccurrence={ordinal:number; scheduledFor:string; startDate:string; dueDate:string; publicationDate:string|null};
export type OccurrencePage={occurrences:PlannedOccurrence[]; hasMore:boolean};
function localDay(date:string){return Date.parse(dateOnly(date)+"T00:00:00Z");}
function dayString(ms:number){if(ms<FIRST||ms>LAST)throw Error("Tanggal task di luar rentang 1900–2199.");return new Date(ms).toISOString().slice(0,10);}
function weekday(ms:number){return (new Date(ms).getUTCDay()+6)%7+1;}
function matches(r:Recurrence,anchor:number,day:number){
 const delta=(day-anchor)/DAY;
 if(r.frequency==="DAILY")return delta%r.interval===0;
 if(r.frequency==="WEEKLY"){const monday=anchor-(weekday(anchor)-1)*DAY;return Math.floor((day-monday)/(7*DAY))%r.interval===0&&r.weekdays.includes(weekday(day));}
 const a=new Date(anchor),d=new Date(day);
 if(d.getUTCDate()!==a.getUTCDate())return false;
 if(r.frequency==="MONTHLY")return ((d.getUTCFullYear()-a.getUTCFullYear())*12+d.getUTCMonth()-a.getUTCMonth())%r.interval===0;
 return d.getUTCMonth()===a.getUTCMonth()&&(d.getUTCFullYear()-a.getUTCFullYear())%r.interval===0;
}
function validInstant(d:Date){if(!(d instanceof Date)||!Number.isFinite(d.getTime()))throw Error("Instant tidak valid.");return d.getTime();}
// Operational WIB is UTC+07:00 throughout the supported calendar; no server-local timezone or DST arithmetic.
// Count is the ordinal from the anchor, including occurrences before the requested window.
export function enumerateOccurrences(raw:unknown,from:Date,to:Date|null,limit:number):OccurrencePage{
 const r=normalizeRecurrence(raw),lo=validInstant(from),hi=to===null?Infinity:validInstant(to);
 if(lo>hi||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error("Rentang atau limit preview tidak valid.");
 const anchor=localDay(r.anchorDate),last=r.end.type==="DATE"?localDay(r.end.date):LAST;
 const [hour,minute]=r.time.split(":").map(Number),time=hour*3_600_000+minute*60_000-WIB;
 let ordinal=0;const occurrences:PlannedOccurrence[]=[];
 for(let day=anchor;day<=last;day+=DAY){
   const scheduled=day+time;if(scheduled>hi)break;
   if(!matches(r,anchor,day))continue;
   ordinal++;if(r.end.type==="COUNT"&&ordinal>r.end.count)break;
   if(scheduled<lo)continue;
   if(occurrences.length===limit)return {occurrences,hasMore:true};
   occurrences.push({ordinal,scheduledFor:new Date(scheduled).toISOString(),startDate:dayString(day),dueDate:dayString(day+r.dueOffsetDays*DAY),publicationDate:r.publicationOffsetDays===null?null:dayString(day+r.publicationOffsetDays*DAY)});
 }
 return {occurrences,hasMore:false};
}
