import { taskAssignedTo } from "./task-assignment-scope";
import { AccessScope, Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import type { PrismaService } from "../../prisma/prisma.service";
import { historyTaskId, historyVersion, historyQuery, historyPage } from "./brief-history-read-contract";
import { requireHistoryRuntime } from "./brief-history-runtime";

const metadataSelect = { id: true, version: true, source: true, actorId: true, createdAt: true } satisfies Prisma.TaskBriefVersionSelect;
function validate<T>(fn: () => T): T {
  try { return fn(); } catch (e) { throw new ApiError(e instanceof Error ? e.message : "Query history tidak valid.", 400); }
}
// Match TaskService.buildAccessWhere and AccessScopeService precedence, resolving live roles
// within the same consistent read transaction. As in TD8, inactive and client accounts are denied.
export async function readScope(tx: Prisma.TransactionClient, actorId: string, permission: "task.read" | "task.update" = "task.read"): Promise<Prisma.TaskWhereInput> {
  const actor = await tx.user.findFirst({ where: { id: actorId, isActive: true, roles: { none: { role: { code: "CLIENT", isActive: true } } } }, select: { id: true } });
  if (!actor) throw new ApiError("Akun internal aktif diperlukan.", 403);
  const roles = await tx.userRole.findMany({ where: { userId: actorId, role: { isActive: true, permissions: { some: { permission: { code: permission } } } } }, select: { role: { select: { permissions: { where: { permission: { code: permission } }, select: { scope: true } } } } } });
  const scopes = roles.flatMap(r => r.role.permissions.map(p => p.scope));
  if (scopes.includes(AccessScope.ALL)) return {};
  if (scopes.includes(AccessScope.TEAM)) {
    const teams = await tx.teamMember.findMany({ where: { userId: actorId, team: { isActive: true } }, select: { team: { select: { members: { select: { userId: true } } } } } });
    return taskAssignedTo(teams.flatMap(t => t.team.members.map(m => m.userId)));
  }
  if (scopes.includes(AccessScope.PROJECT)) return { project: { projectManagerId: actorId } };
  if (scopes.includes(AccessScope.CLIENT) || !scopes.includes(AccessScope.OWN)) throw new ApiError("Permission brief history tidak tersedia.", 403);
  return taskAssignedTo([actorId]);
}
async function readTask<T>(db: PrismaService, actorId: string, taskId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return db.$transaction(async tx => {
    const scope = await readScope(tx, actorId);
    const task = await tx.task.findFirst({ where: { AND: [{ id: taskId }, scope] }, select: { id: true } });
    if (!task) throw new ApiError("Task tidak ditemukan atau tidak dapat diakses.", 404);
    await requireHistoryRuntime(tx);
    return fn(tx);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10000, maxWait: 5000 });
}
// Actor names are current display names, not historically snapshotted names. No email or profile fields.
async function actorNames(tx: Prisma.TransactionClient, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  if (!unique.length) return new Map<string, string>();
  const users = await tx.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map(user => [user.id, user.name]));
}
function present<T extends { actorId: string | null }>(row: T, names: Map<string, string>) {
  const { actorId, ...rest } = row;
  return { ...rest, actorName: actorId ? names.get(actorId) ?? null : null };
}
export async function listBriefVersions(db: PrismaService, actorId: string, rawId: unknown, rawQuery: unknown) {
  const id = validate(() => historyTaskId(rawId)), query = validate(() => historyQuery(rawQuery));
  return readTask(db, actorId, id, async tx => {
    const rows = await tx.taskBriefVersion.findMany({ where: { taskId: id, ...(query.before !== undefined ? { version: { lt: query.before } } : {}) }, select: metadataSelect, orderBy: { version: "desc" }, take: query.limit + 1 });
    const page = historyPage(rows, query.limit);
    const names = await actorNames(tx, page.rows.map(r => r.actorId));
    return { rows: page.rows.map(r => present(r, names)), nextBefore: page.nextBefore };
  });
}
export async function getBriefVersion(db: PrismaService, actorId: string, rawId: unknown, rawVersion: unknown) {
  const id = validate(() => historyTaskId(rawId)), version = validate(() => historyVersion(rawVersion));
  return readTask(db, actorId, id, async tx => {
    const row = await tx.taskBriefVersion.findFirst({ where: { taskId: id, version }, select: { ...metadataSelect, brief: true, briefDocument: true } });
    if (!row) throw new ApiError("Versi brief tidak ditemukan.", 404);
    return present(row, await actorNames(tx, [row.actorId]));
  });
}
