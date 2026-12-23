// TG1–TG2: shared day math. Date boundaries are Asia/Jakarta (UTC+07:00).
export const DAY_MS=86400000;
export const MAX_DAYS=93;
export const PAGE_SIZE=50;
export const MAX_EDGES=250;
export const STATUSES=['TODO','IN_PROGRESS','REVIEW','BLOCKED','COMPLETED'] as const;
export const PRIORITIES=['LOW','MEDIUM','HIGH'] as const;
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(message:string):never{throw new Error(message);}
function day(raw:unknown):string{
 if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(raw)||raw<'1900-01-01'||raw>'2199-12-31')return invalid('Tanggal harus YYYY-MM-DD (1900–2199).');
 const time=Date.parse(raw+'T00:00:00Z');if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==raw)return invalid('Tanggal tidak valid.');return raw;
}
export function dateRange(from:unknown,to:unknown){
 const start=day(from),end=day(to),days=Math.round((Date.parse(end)-Date.parse(start))/DAY_MS)+1;
 if(days<1||days>MAX_DAYS)return invalid('Rentang tanggal harus 1–93 hari.');
 return {from:start,to:end,days,startAt:new Date(start+'T00:00:00+07:00'),endExclusive:new Date(Date.parse(end+'T00:00:00+07:00')+DAY_MS)};
}
function optionalId(raw:unknown){if(raw===undefined||raw==='')return undefined;if(typeof raw!=='string'||!UUID.test(raw))return invalid('ID tidak valid.');return raw.toLowerCase();}
export function parseTimelineQuery(raw:unknown){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return invalid('Query tidak valid.');
 const q=raw as Record<string,unknown>;const keys=['from','to','projectId','cursor','status','search','mode','priority','assigneeId','clientId','unreadOnly'];if(Object.keys(q).some(k=>!keys.includes(k)))return invalid('Parameter tidak didukung.');
 const range=dateRange(q.from,q.to);const projectId=optionalId(q.projectId),cursor=optionalId(q.cursor);
 const assigneeId=optionalId(q.assigneeId),clientId=optionalId(q.clientId);
 const priority=q.priority===undefined||q.priority==='ALL'?undefined:PRIORITIES.find(s=>s===q.priority);if(q.priority!==undefined&&q.priority!=='ALL'&&!priority)return invalid('Priority tidak valid.');
 const status=q.status===undefined||q.status==='ALL'?undefined:STATUSES.find(s=>s===q.status);if(q.status!==undefined&&q.status!=='ALL'&&!status)return invalid('Status tidak valid.');
 if(q.search!==undefined&&(typeof q.search!=='string'||q.search.length>200||/[\u0000-\u001f\u007f]/.test(q.search)))return invalid('Pencarian tidak valid.');
 if(q.unreadOnly!==undefined&&q.unreadOnly!=='true')return invalid('Filter unread tidak valid.');
 const unreadOnly=q.unreadOnly==='true'?true:undefined;
 const mode=q.mode===undefined?'scheduled':q.mode;if(mode!=='scheduled'&&mode!=='unscheduled')return invalid('Mode timeline tidak valid.');
 return {...range,projectId,cursor,status,priority,assigneeId,clientId,...(unreadOnly?{unreadOnly}:{}),search:typeof q.search==='string'?q.search.trim():'',mode};
}
export function jakartaDay(value:Date|string):string{
 const d=value instanceof Date?value:new Date(value);if(!Number.isFinite(d.getTime()))return invalid('Timestamp tidak valid.');return new Date(d.getTime()+7*3600000).toISOString().slice(0,10);
}
export function monthRange(now=new Date()){const today=jakartaDay(now),first=today.slice(0,7)+'-01';const y=Number(today.slice(0,4)),m=Number(today.slice(5,7));return {from:first,to:new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)};}
export function dayLabels(from:string,to:string){const range=dateRange(from,to);return Array.from({length:range.days},(_,i)=>new Date(Date.parse(range.from)+i*DAY_MS).toISOString().slice(0,10));}
export type TimelineBar={kind:'range'|'start'|'due'|'invalid'|'unscheduled'|'outside';offset:number;length:number;clippedStart:boolean;clippedEnd:boolean};
export function timelineBar(start:string|null,due:string|null,from:string,to:string):TimelineBar{
 const r=dateRange(from,to);const none=(kind:TimelineBar['kind']):TimelineBar=>({kind,offset:0,length:0,clippedStart:false,clippedEnd:false});
 if(!start&&!due)return none('unscheduled');
 try{if(start&&due&&new Date(start).getTime()>new Date(due).getTime())return none('invalid');const a=start?jakartaDay(start):jakartaDay(due!),b=due?jakartaDay(due):a;
 if(a>b)return none('invalid');if(b<r.from||a>r.to)return none('outside');const low=a<r.from?r.from:a,high=b>r.to?r.to:b;
 return {kind:start&&due?'range':start?'start':'due',offset:Math.round((Date.parse(low)-Date.parse(r.from))/DAY_MS),length:Math.round((Date.parse(high)-Date.parse(low))/DAY_MS)+1,clippedStart:a<r.from,clippedEnd:b>r.to};}catch{return none('invalid');}
}

export const TIMELINE_KEYS=['timelineFrom','timelineTo','timelineZoom','timelineGroup','timelineMode'] as const;
export const ZOOMS=['day','week','month'] as const;
export const GROUPS=['none','project','assignee','status'] as const;
export function timelinePreferences(q:Record<string,string>,now=new Date()){
 const fallback=monthRange(now);let range=fallback;try{const r=dateRange(q.timelineFrom,q.timelineTo);range={from:r.from,to:r.to};}catch{/* invalid URL falls back */}
 return {...range,zoom:ZOOMS.find(x=>x===q.timelineZoom)??'week',group:GROUPS.find(x=>x===q.timelineGroup)??'project',mode:q.timelineMode==='unscheduled'?'unscheduled' as const:'scheduled' as const};
}
export function validateTimelinePreferences(q:Record<string,string>){
 if(q.timelineFrom||q.timelineTo)dateRange(q.timelineFrom,q.timelineTo);
 if(q.timelineZoom&&!ZOOMS.some(x=>x===q.timelineZoom))invalid('Zoom timeline tidak valid.');
 if(q.timelineGroup&&!GROUPS.some(x=>x===q.timelineGroup))invalid('Group timeline tidak valid.');
 if(q.timelineMode&&!['scheduled','unscheduled'].includes(q.timelineMode))invalid('Mode timeline tidak valid.');
}
export function shiftRange(from:string,to:string,direction:-1|1){const r=dateRange(from,to),shift=(s:string)=>new Date(Date.parse(s)+r.days*DAY_MS*direction).toISOString().slice(0,10);const a=shift(from),b=shift(to);try{dateRange(a,b);return {from:a,to:b};}catch{return null;}}
