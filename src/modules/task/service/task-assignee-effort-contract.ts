// TR3B workload contract agreed with the user. TR3A does not yet change the
// existing workload API's grouping; this contract is tested before integration.
export type AssigneeEffortShare = {userId:string|null;minutes:number};
export function splitAssigneeEffort(minutes:number,userIds:readonly string[]):AssigneeEffortShare[]{
  if(!Number.isSafeInteger(minutes)||minutes<0||minutes>60000)throw Error("Estimasi menit tidak valid.");
  const ids=[...new Set(userIds)].sort();
  if(ids.some(id=>typeof id!=="string"||!id.length))throw Error("Assignee tidak valid.");
  if(!ids.length)return [{userId:null,minutes}];
  const each=Math.floor(minutes/ids.length),remainder=minutes%ids.length;
  return ids.map((userId,i)=>({userId,minutes:each+(i<remainder?1:0)}));
}
