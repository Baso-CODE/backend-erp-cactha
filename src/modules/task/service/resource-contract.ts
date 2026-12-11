import {DAY_MS,jakartaDay} from './timeline-contract';
export const MAX_EFFORT=60000,MAX_CAPACITY=1440;
export function parseResourceValue(raw:unknown,max:number){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Input tidak valid.');
 const r=raw as Record<string,unknown>;
 if(Object.keys(r).some(k=>!['minutes','expectedRevision'].includes(k)))throw Error('Properti tidak dikenal.');
 if(r.minutes!==null&&(typeof r.minutes!=='number'||!Number.isInteger(r.minutes)||r.minutes<1||r.minutes>max))throw Error('Menit tidak valid.');
 if(typeof r.expectedRevision!=='number'||!Number.isInteger(r.expectedRevision)||r.expectedRevision<0||r.expectedRevision>=2147483647)throw Error('Revision tidak valid.');
 return {minutes:r.minutes as number|null,expectedRevision:r.expectedRevision};
}
// Divide over the entire calendar interval before clipping. Remainder goes to first days.
export function allocatedMinutes(minutes:number,start:Date|string,due:Date|string,day:string){
 const a=Date.parse(jakartaDay(start)),b=Date.parse(jakartaDay(due)),d=Date.parse(day);
 const count=(b-a)/DAY_MS+1,index=(d-a)/DAY_MS;
 if(!Number.isInteger(minutes)||minutes<1||minutes>MAX_EFFORT||count<1||index<0||index>=count)return 0;
 return Math.floor(minutes/count)+(index<minutes%count?1:0);
}
export function dailyCapacity(minutes:number|null,day:string){if(minutes===null)return null;const weekday=new Date(day+'T00:00:00Z').getUTCDay();return weekday===0||weekday===6?0:minutes;}
export function utilization(minutes:number,capacity:number|null,unknown:number,full:boolean){return full&&capacity!==null&&capacity>0&&unknown===0?Math.round(minutes*1000/capacity)/10:null;}

// Convert endpoints once per task, then distribute against the original full interval.
export function allocatedMinutesForDays(minutes:number,start:Date|string,due:Date|string,days:readonly string[]):number[]{
 const a=Date.parse(jakartaDay(start)),b=Date.parse(jakartaDay(due));
 const count=(b-a)/DAY_MS+1;
 if(!Number.isInteger(minutes)||minutes<1||minutes>MAX_EFFORT||!Number.isSafeInteger(count)||count<1)return days.map(()=>0);
 const base=Math.floor(minutes/count),remainder=minutes%count;
 return days.map(day=>{const index=(Date.parse(day)-a)/DAY_MS;return Number.isInteger(index)&&index>=0&&index<count?base+(index<remainder?1:0):0;});
}
