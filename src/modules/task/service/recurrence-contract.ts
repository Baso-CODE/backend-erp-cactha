export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type End = { type: "NEVER" } | { type: "DATE"; date: string } | { type: "COUNT"; count: number };
export type Recurrence = { frequency: Frequency; interval: number; anchorDate: string; time: string; timezone: "Asia/Jakarta"; weekdays: number[]; shortMonthPolicy: "SKIP"; end: End; dueOffsetDays: number; publicationOffsetDays: number | null };
export type Draft = { name: string; projectId: string; templateId: string; templateVersion: string; assigneeId: string | null; recurrence: Recurrence };
function fail(message: string): never { throw new Error(message); }
export function object(raw: unknown): Record<string, unknown> { if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("Payload tidak valid."); return raw as Record<string, unknown>; }
function keys(o: Record<string,unknown>, allowed: string[]) { if (Object.keys(o).some(k => !allowed.includes(k))) fail("Field tidak dikenal."); }
export function uuid(raw: unknown): string { if (typeof raw !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw)) fail("ID tidak valid."); return raw; }
function integer(raw: unknown,min:number,max:number): number { if(typeof raw!=="number" || !Number.isSafeInteger(raw) || raw<min || raw>max) fail(`Angka harus bulat ${min}–${max}.`); return raw; }
export function dateOnly(raw: unknown): string { if(typeof raw!=="string" || !/^(19\d{2}|20\d{2}|21\d{2})-\d{2}-\d{2}$/.test(raw)) fail("Tanggal tidak valid (1900–2199)."); const d=new Date(raw+"T00:00:00.000Z"); if(!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==raw) fail("Tanggal kalender tidak valid."); return raw; }
export function version(raw: unknown): number { return integer(raw,1,2147483646); }
function templateVersion(raw: unknown): string { if(typeof raw!=="string" || !Number.isFinite(Date.parse(raw)) || new Date(raw).toISOString()!==raw) fail("Versi template tidak valid."); return raw; }
export function normalizeRecurrence(raw: unknown): Recurrence {
 const o=object(raw); keys(o,["frequency","interval","anchorDate","time","timezone","weekdays","shortMonthPolicy","end","dueOffsetDays","publicationOffsetDays"]);
 const frequency=o.frequency as Frequency; if(!["DAILY","WEEKLY","MONTHLY","YEARLY"].includes(frequency)) fail("Frekuensi tidak valid.");
 const interval=integer(o.interval,1,12), anchorDate=dateOnly(o.anchorDate);
 if(typeof o.time!=="string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.time)) fail("Jam harus HH:mm.");
 if(o.timezone!=="Asia/Jakarta" || o.shortMonthPolicy!=="SKIP") fail("Timezone atau kebijakan tanggal tidak didukung.");
 if(!Array.isArray(o.weekdays)) fail("Weekdays tidak valid.");
 const weekdays=o.weekdays.map(v=>integer(v,1,7)).sort((a,b)=>a-b);
 if(new Set(weekdays).size!==weekdays.length || (frequency==="WEEKLY" ? weekdays.length<1 : weekdays.length!==0)) fail("Weekdays harus unik dan hanya untuk weekly.");
 const e=object(o.end); let end: End;
 if(e.type==="NEVER"){keys(e,["type"]);end={type:"NEVER"};}
 else if(e.type==="DATE"){keys(e,["type","date"]);const date=dateOnly(e.date);if(date<anchorDate)fail("End date sebelum anchor.");end={type:"DATE",date};}
 else if(e.type==="COUNT"){keys(e,["type","count"]);end={type:"COUNT",count:integer(e.count,1,1000)};}
 else fail("End condition tidak valid.");
 return {frequency,interval,anchorDate,time:o.time,timezone:"Asia/Jakarta",weekdays,shortMonthPolicy:"SKIP",end,dueOffsetDays:integer(o.dueOffsetDays,0,365),publicationOffsetDays:o.publicationOffsetDays===null?null:integer(o.publicationOffsetDays,0,365)};
}
export function normalizeDraft(raw: unknown): Draft { const o=object(raw);keys(o,["name","projectId","templateId","templateVersion","assigneeId","recurrence"]); if(typeof o.name!=="string" || o.name.trim().length<2 || o.name.trim().length>120 || /[\u0000-\u001f\u007f]/.test(o.name)) fail("Nama jadwal 2–120 karakter."); return {name:o.name.trim(),projectId:uuid(o.projectId),templateId:uuid(o.templateId),templateVersion:templateVersion(o.templateVersion),assigneeId:o.assigneeId===null?null:uuid(o.assigneeId),recurrence:normalizeRecurrence(o.recurrence)}; }
export function normalizeEdit(raw: unknown) { const o=object(raw);keys(o,["expectedVersion","draft"]);return {expectedVersion:version(o.expectedVersion),draft:normalizeDraft(o.draft)}; }
export function normalizeArchive(raw: unknown) { const o=object(raw);keys(o,["expectedVersion"]);return version(o.expectedVersion); }
export function normalizeList(raw: unknown) { const o=object(raw);keys(o,["page","limit","archived"]); const queryInt=(v:unknown,def:number,max:number)=>v===undefined?def:typeof v==="string"&&/^[1-9]\d*$/.test(v)?integer(Number(v),1,max):fail("Pagination tidak valid."); if(o.archived!==undefined&&o.archived!=="true"&&o.archived!=="false")fail("Filter archive tidak valid."); return {page:queryInt(o.page,1,10000),limit:queryInt(o.limit,20,50),archived:o.archived==="true"}; }
