import { AccessScope, Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import { validMentionLabel, type Mention } from "./comment-mentions";

import { assignmentIds, type AssignmentMembership } from "./task-assignment-scope";
export type TaskAccess = { assignments: readonly AssignmentMembership[]; project: { projectManagerId: string | null } };
// Match AccessScopeService precedence: ALL > TEAM > PROJECT > CLIENT > OWN.
function hasScope(scope: AccessScope): Prisma.UserWhereInput {
  return { roles: { some: { role: { isActive: true, permissions: { some: { scope, permission: { code: "task.read" } } } } } } };
}
function notScopes(...scopes: AccessScope[]): Prisma.UserWhereInput[] {
  return scopes.map(scope => ({ NOT: hasScope(scope) }));
}
export function mentionAccessWhere(task: TaskAccess): Prisma.UserWhereInput {
  const alternatives: Prisma.UserWhereInput[] = [hasScope(AccessScope.ALL)];
  const ids=assignmentIds(task.assignments);
  if(ids.length){
    alternatives.push({ AND: [hasScope(AccessScope.TEAM), { teamMemberships: { some: { team: { isActive: true, members: { some: { userId: {in:ids} } } } } } }] });
    alternatives.push({ AND: [hasScope(AccessScope.OWN), ...notScopes(AccessScope.ALL, AccessScope.TEAM, AccessScope.PROJECT, AccessScope.CLIENT), { id: {in:ids} }] });
  }
  if (task.project.projectManagerId) alternatives.push({ AND: [hasScope(AccessScope.PROJECT), ...notScopes(AccessScope.ALL, AccessScope.TEAM), { id: task.project.projectManagerId }] });
  return { isActive: true, OR: alternatives };
}
export async function findMentionOptions(db: Pick<Prisma.TransactionClient, "user">, task: TaskAccess, query: string) {
  const rows = await db.user.findMany({
    where: { AND: [mentionAccessWhere(task), ...(query ? [{ OR: [{ name: { contains: query, mode: "insensitive" as const } }, { email: { contains: query, mode: "insensitive" as const } }] }] : [])] },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 20,
    select: { id: true, name: true, email: true },
  });
  return rows.filter(row => validMentionLabel(row.name));
}
export async function assertMentionTargets(db: Pick<Prisma.TransactionClient, "user">, task: TaskAccess, previous: Mention[], next: Mention[]) {
  // Historical mentions are snapshots: a rename or loss of access must not break edits to existing text.
  // Only genuinely new user/label combinations need eligibility; only newly selected IDs notify.
  const existing = new Set(previous.map(m => `${m.userId}\u0000${m.label}`));
  const fresh = next.filter(m => !existing.has(`${m.userId}\u0000${m.label}`));
  if (!fresh.length) return;
  const ids = [...new Set(fresh.map(m => m.userId))];
  const users = await db.user.findMany({ where: { AND: [mentionAccessWhere(task), { id: { in: ids } }] }, select: { id: true, name: true } });
  const byId = new Map(users.map(u => [u.id, u.name]));
  if (fresh.some(m => byId.get(m.userId) !== m.label)) throw new ApiError("Mention tidak valid atau user tidak memiliki akses task. Pilih ulang user.", 400);
}
