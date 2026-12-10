import {DAY_MS,jakartaDay,UUID} from './timeline-contract';
const stamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export function isoDate(raw:unknown):Date|null{if(raw===null)return null;if(typeof raw!=='string'||!stamp.test(raw))throw Error('Timestamp harus ISO UTC.');const d=new Date(raw);if(!Number.isFinite(d.getTime())||d.toISOString()!==raw||jakartaDay(d)<'1900-01-01'||jakartaDay(d)>'2199-12-31')throw Error('Tanggal tidak valid.');return d;}
export function scheduleInput(id:unknown,body:unknown){if(typeof id!=='string'||!UUID.test(id)||!body||typeof body!=='object'||Array.isArray(body))throw Error('Payload jadwal tidak valid.');const b=body as Record<string,unknown>;if(Object.keys(b).length!==3||!['startDate','dueDate','expectedUpdatedAt'].every(k=>Object.prototype.hasOwnProperty.call(b,k)))throw Error('Kirim startDate, dueDate dan expectedUpdatedAt saja.');const startDate=isoDate(b.startDate),dueDate=isoDate(b.dueDate),expectedUpdatedAt=isoDate(b.expectedUpdatedAt);if(!expectedUpdatedAt||startDate&&dueDate&&startDate>dueDate)throw Error('Rentang atau versi tidak valid.');return {id:id.toLowerCase(),startDate,dueDate,expectedUpdatedAt};}
export type ScheduleTask={id:string;startDate:Date|string|null;dueDate:Date|string|null};
export type ScheduleEdge={sourceTaskId:string;targetTaskId:string;kind:string};
export function analyzeSchedule(tasks:readonly ScheduleTask[],edges:readonly ScheduleEdge[]){
 const conflicts:{sourceTaskId:string;targetTaskId:string}[]=[],incomplete:string[]=[];
 if(tasks.length>500)return {available:false as const,reason:'TASK_LIMIT' as const,conflicts,incomplete};
 if(edges.length>2000)return {available:false as const,reason:'EDGE_LIMIT' as const,conflicts,incomplete};
 const taskMap=new Map(tasks.map(t=>[t.id,t]));
 if(taskMap.size!==tasks.length||tasks.some(t=>typeof t.id!=='string'||!t.id))return {available:false as const,reason:'INCOMPLETE_GRAPH' as const,conflicts,incomplete};
 const dur=new Map<string,number>(),startDays=new Map<string,string>(),dueDays=new Map<string,string>(),outgoing=new Map<string,string[]>(),incoming=new Map<string,string[]>();
 const safeDay=(value:Date|string|null):string|undefined=>{if(!value)return;try{const d=jakartaDay(value);if(d>='1900-01-01'&&d<='2199-12-31')return d;}catch{/* Invalid legacy timestamp: report incomplete, never invent a date. */}};
 for(const t of tasks){outgoing.set(t.id,[]);incoming.set(t.id,[]);const start=safeDay(t.startDate),due=safeDay(t.dueDate);if(start)startDays.set(t.id,start);if(due)dueDays.set(t.id,due);if(!start||!due||new Date(t.startDate!)>new Date(t.dueDate!)){incomplete.push(t.id);continue;}const n=(Date.parse(due)-Date.parse(start))/DAY_MS+1;if(!Number.isSafeInteger(n)||n<1){incomplete.push(t.id);continue;}dur.set(t.id,n);}
 const seen=new Set<string>();for(const e of edges){if(e.kind!=='BLOCKS')continue;const a=taskMap.get(e.sourceTaskId),b=taskMap.get(e.targetTaskId);if(!a||!b)return {available:false as const,reason:'INCOMPLETE_GRAPH' as const,conflicts,incomplete};const key=JSON.stringify([a.id,b.id]);if(seen.has(key))continue;seen.add(key);outgoing.get(a.id)!.push(b.id);incoming.get(b.id)!.push(a.id);const due=dueDays.get(a.id),start=startDays.get(b.id);if(due&&start&&due>=start)conflicts.push({sourceTaskId:a.id,targetTaskId:b.id});}
 const degree=new Map([...incoming].map(([id,parents])=>[id,parents.length])),queue=tasks.filter(t=>degree.get(t.id)===0).map(t=>t.id),order:string[]=[];
 for(let i=0;i<queue.length;i++){const id=queue[i];order.push(id);for(const next of outgoing.get(id)!){const d=degree.get(next)!-1;degree.set(next,d);if(d===0)queue.push(next);}}
 if(order.length!==tasks.length)return {available:false as const,reason:'CYCLE' as const,conflicts,incomplete};if(incomplete.length)return {available:false as const,reason:'INCOMPLETE_DATES' as const,conflicts,incomplete};
 const early=new Map<string,number>();let duration=0;for(const id of order){let start=0;for(const p of incoming.get(id)!)start=Math.max(start,early.get(p)!+dur.get(p)!);early.set(id,start);duration=Math.max(duration,start+dur.get(id)!);}
 const late=new Map<string,number>();for(const id of [...order].reverse()){let end=duration;for(const n of outgoing.get(id)!)end=Math.min(end,late.get(n)!);late.set(id,end-dur.get(id)!);}
 return {available:true as const,duration,criticalIds:order.filter(id=>late.get(id)===early.get(id)),slack:order.map(id=>({id,days:late.get(id)!-early.get(id)!})),conflicts,incomplete};
}
