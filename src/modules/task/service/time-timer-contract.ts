import {uuid,wibDay} from './time-entry-contract';
export function minuteFloor(now:Date){return new Date(Math.floor(now.getTime()/60000)*60000);}
export function dayEnd(start:Date){return new Date(new Date(wibDay(start)+'T00:00:00+07:00').getTime()+86400000);}
export function timerEnd(start:Date,now:Date){return new Date(Math.min(dayEnd(start).getTime(),minuteFloor(now).getTime()));}
export function timerInput(raw:unknown,action:'start'|'stop'|'cancel'){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Payload timer tidak valid.');const o=raw as Record<string,unknown>;
 const allowed=action==='start'?['id','taskId']:action==='stop'?['id','note']:['id'];if(Object.keys(o).some(k=>!allowed.includes(k)))throw Error('Field timer tidak valid.');
 const id=uuid(o.id);const note=o.note??'';if(typeof note!=='string'||note.trim().length>1000)throw Error('Catatan maksimal 1000 karakter.');
 return {id,taskId:action==='start'?uuid(o.taskId):undefined,note:note.trim()};
}
