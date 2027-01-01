import type { Prisma } from "@prisma/client";

export type AssignmentMembership = {userId:string};
export const taskAssignmentSelect = {select:{userId:true},orderBy:{userId:"asc"}} as const;
export const taskAssignmentWithUserSelect = {select:{userId:true,user:{select:{id:true,name:true,email:true}}},orderBy:{userId:"asc"}} as const;
// For report rows, membership-based OWN/TEAM only authorizes these user rows.
export function visibleAssignmentIds(scope:Prisma.TaskWhereInput):string[]|null{
 if(scope.assignments===undefined)return null;
 const value=scope.assignments?.some?.userId;
 if(typeof value==="string")return [value];
 if(value&&typeof value==="object"&&Array.isArray(value.in))return value.in;
 return [];
}

// Intentionally never fall back to assigneeId. Empty membership must not grant scope.
export function taskAssignedTo(userIds: readonly string[]): Prisma.TaskWhereInput {
  return {assignments:{some:{userId:{in:[...new Set(userIds)]}}}};
}
export function taskUnassigned(): Prisma.TaskWhereInput {
  return {assignments:{none:{}}};
}
export function assignmentIds(rows: readonly AssignmentMembership[]): string[] {
  return [...new Set(rows.map(row=>row.userId))].sort();
}
export function isTaskAssignee(actorId:string,ids:readonly string[]|string|null):boolean {
  // Single string/null retained for existing pure contract callers; runtime uses membership IDs.
  return typeof ids==="string"?ids===actorId:ids!==null&&ids.includes(actorId);
}
