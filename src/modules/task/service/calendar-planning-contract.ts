import { isDateInCalendarMonth, validCalendarMonth, PUBLICATION_SYSTEM_KEY } from "./calendar-contract";

export const CALENDAR_STATUSES = ["TODO","IN_PROGRESS","REVIEW","BLOCKED","COMPLETED"] as const;
export type CalendarStatus = typeof CALENDAR_STATUSES[number];
export function validateCalendarSummaryQuery(month: unknown, queue: unknown, summary: unknown) {
 if(summary===undefined)return false;
 if(summary!=="true"||queue!==undefined||!validCalendarMonth(month))throw Error("Ringkasan kalender memerlukan calendarMonth yang valid tanpa calendarUnscheduled.");
 return true;
}
export function normalizePublicationOnCreate(value: unknown, template: unknown): string|undefined {
 if(value===undefined)return undefined;
 if(template)throw Error("Publication Date langsung tidak dapat digabungkan dengan template.");
 if(typeof value!=="string"||!validCalendarMonth(value.slice(0,7))||!isDateInCalendarMonth(value,value.slice(0,7)))throw Error("Publication Date tidak valid.");
 return value;
}
export function activePublicationField(fields:readonly {id:string;systemKey:string|null;type:string;archivedAt:unknown}[]){
 return fields.find(f=>f.systemKey===PUBLICATION_SYSTEM_KEY&&f.type==="DATE"&&f.archivedAt===null);
}
export function calendarStatusSummary(rows:readonly {status:string;_count:{_all:number}}[],scheduled:number,unscheduled:number){
 const statuses:Record<CalendarStatus,number>={TODO:0,IN_PROGRESS:0,REVIEW:0,BLOCKED:0,COMPLETED:0};
 for(const row of rows){if(!CALENDAR_STATUSES.includes(row.status as CalendarStatus)||!Number.isSafeInteger(row._count._all)||row._count._all<0)throw Error("Ringkasan status tidak valid.");statuses[row.status as CalendarStatus]+=row._count._all;}
 if(!Number.isSafeInteger(scheduled)||scheduled<0||!Number.isSafeInteger(unscheduled)||unscheduled<0||Object.values(statuses).reduce((a,b)=>a+b,0)!==scheduled)throw Error("Jumlah ringkasan kalender tidak konsisten.");
 return {scheduled,unscheduled,statuses};
}
