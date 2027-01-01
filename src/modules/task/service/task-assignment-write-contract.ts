export const MAX_TASK_ASSIGNEES=20;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function normalizeAssigneeIds(raw:unknown):string[]{
 if(!Array.isArray(raw)||raw.length>MAX_TASK_ASSIGNEES||raw.some(v=>typeof v!=="string"||!UUID.test(v)))throw Error("Pilih maksimal 20 assignee yang valid.");
 const ids=(raw as string[]).map(v=>v.toLowerCase());
 if(new Set(ids).size!==ids.length)throw Error("Assignee tidak boleh duplikat.");
 return ids.sort();
}
export function sameAssigneeSet(a:readonly string[],b:readonly string[]):boolean{
 return a.length===b.length&&[...a].sort().every((v,i)=>v===[...b].sort()[i]);
}
export function resolveAssigneeInput(input:{assigneeIds?:unknown;assigneeId?:unknown},current:readonly string[]=[]):string[]|undefined{
 if(input.assigneeIds!==undefined){
  if(input.assigneeId!==undefined)throw Error("Gunakan assigneeIds saja.");
  return normalizeAssigneeIds(input.assigneeIds);
 }
 if(input.assigneeId===undefined)return undefined;
 if(current.length>1)throw Error("Task memiliki beberapa assignee. Gunakan editor Assignees agar anggota lain tidak hilang.");
 return normalizeAssigneeIds(input.assigneeId===null?[]:[input.assigneeId]);
}
export function addedAssigneeIds(before:readonly string[],after:readonly string[]):string[]{return after.filter(id=>!before.includes(id));}
export function singleAssigneeShadow(ids:readonly string[]):string|null{return ids.length===1?ids[0]:null;}
