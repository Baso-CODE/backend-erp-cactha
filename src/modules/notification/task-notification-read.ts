import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

// Only task events that already exist in the Notification enum are in scope.
export const TASK_NOTIFICATION_TYPES = [
  "TASK_ASSIGNED",
  "TASK_STATUS_CHANGED",
  "TASK_COMMENTED",
  "TASK_DUE_SOON",
] as const;
export const TASK_READ_SNAPSHOT_LIMIT = 500;

type NotificationDb = Pick<Prisma.TransactionClient, "notification">;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function validTaskNoticeId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Same recipient, entity, type and unread predicates for every read path. */
export function allTaskNoticeWhere(recipientId: string): Prisma.NotificationWhereInput {
  return {
    recipientId,
    entity: "Task",
    entityId: { not: null },
    type: { in: [...TASK_NOTIFICATION_TYPES] },
    isRead: false,
  };
}

export function taskNoticeWhere(recipientId: string, taskIds: readonly string[]): Prisma.NotificationWhereInput {
  return { ...allTaskNoticeWhere(recipientId), entityId: { in: [...taskIds] } };
}

// Bound distinct task IDs, not individual notification rows. No partial IN
// list, silent truncation or parameter-limit failures on large inboxes.
export const MAX_UNREAD_TASK_IDS = 10000;
export class TaskUnreadLimitError extends Error {
  constructor() { super("Filter Unread melebihi batas 10.000 task. Baca notifikasi terlebih dahulu atau gunakan Semua Task."); }
}

async function readUnreadTaskGroups(db: NotificationDb, actorId: string) {
  return db.notification.groupBy({
    by: ["entityId"],
    where: allTaskNoticeWhere(actorId),
    orderBy: { entityId: "asc" },
    take: MAX_UNREAD_TASK_IDS + 1,
    _count: { _all: true },
  });
}

/** Intersect with existing task.read where BEFORE count/sort/page. Empty IN matches none. */
export async function taskUnreadOnlyWhere(db: NotificationDb, actorId: string): Promise<Prisma.TaskWhereInput> {
  const groups = await readUnreadTaskGroups(db, actorId);
  if (groups.length > MAX_UNREAD_TASK_IDS) throw new TaskUnreadLimitError();
  const ids = groups.flatMap(row => validTaskNoticeId(row.entityId) ? [row.entityId] : []);
  return { id: { in: ids } };
}

/** Opaque signature of the whole recipient-scoped unread task distribution,
 * independent of notification page, filter, order, or global unread count.
 * Null explicitly indicates the bounded signature could not be computed.
 */
export async function taskUnreadRevision(db: NotificationDb, actorId: string): Promise<string | null> {
  const groups = await readUnreadTaskGroups(db, actorId);
  if (groups.length > MAX_UNREAD_TASK_IDS) return null;
  const pairs = groups.flatMap(row => validTaskNoticeId(row.entityId) ? [[row.entityId, row._count._all] as const] : []);
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  return createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
}

// IDs must be supplied from a previously loaded detail snapshot, not a timestamp
// from the browser and not "mark all current" (which would consume later events).
export function parseTaskReadSnapshot(body: unknown): string[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Snapshot notification tidak valid.");
  }
  const raw = body as Record<string, unknown>;
  if (Object.keys(raw).length !== 1 || !Object.prototype.hasOwnProperty.call(raw, "notificationIds") ||
      !Array.isArray(raw.notificationIds) ||
      raw.notificationIds.length < 1 || raw.notificationIds.length > TASK_READ_SNAPSHOT_LIMIT ||
      !raw.notificationIds.every(validTaskNoticeId)) {
    throw new Error("notificationIds wajib berisi 1–500 UUID notification.");
  }
  return [...new Set(raw.notificationIds as string[])];
}

// The caller supplies IDs already authorized by the existing task.read query.
// No lookup per row, no exposure of other users' notifications.
export async function taskUnreadCounts(db: NotificationDb, actorId: string, taskIds: readonly string[]): Promise<Map<string, number>> {
  const ids = [...new Set(taskIds)];
  if (!ids.length) return new Map();
  const grouped = await db.notification.groupBy({
    by: ["entityId"],
    where: taskNoticeWhere(actorId, ids),
    _count: { _all: true },
  });
  const counts = new Map<string, number>();
  for (const row of grouped) {
    if (row.entityId !== null) counts.set(row.entityId, row._count._all);
  }
  return counts;
}

export function withTaskUnreadCount<T extends { id: string }>(row: T, counts: ReadonlyMap<string, number>) {
  return { ...row, unreadNotificationCount: counts.get(row.id) ?? 0 };
}

export async function attachTaskUnreadCounts<T extends { id: string }>(db: NotificationDb, actorId: string, rows: readonly T[]) {
  const counts = await taskUnreadCounts(db, actorId, rows.map(row => row.id));
  return rows.map(row => withTaskUnreadCount(row, counts));
}

// Called only after task.read has selected the task. The detail and this snapshot
// share a RepeatableRead transaction, so newly committed events are not acknowledged.
export async function getTaskNotificationSnapshot(db: NotificationDb, actorId: string, taskId: string) {
  const where = taskNoticeWhere(actorId, [taskId]);
  const rows = await db.notification.findMany({
    where,
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: TASK_READ_SNAPSHOT_LIMIT + 1,
  });
  const hasMore = rows.length > TASK_READ_SNAPSHOT_LIMIT;
  const unreadNotificationCount = hasMore ? await db.notification.count({ where }) : rows.length;
  return {
    unreadNotificationCount,
    notificationReadSnapshot: {
      notificationIds: rows.slice(0, TASK_READ_SNAPSHOT_LIMIT).map(row => row.id),
      hasMore,
    },
  };
}

// The caller verifies task.read authorization immediately before calling this
// function in the same transaction. Always intersect with recipient & task;
// mismatched, already-read and deleted notification IDs have no effect.
export async function markTaskNotificationSnapshotRead(
  db: NotificationDb,
  actorId: string,
  taskId: string,
  notificationIds: readonly string[],
  now = new Date(),
) {
  const taskWhere = taskNoticeWhere(actorId, [taskId]);
  const result = await db.notification.updateMany({
    where: { ...taskWhere, id: { in: [...notificationIds] } },
    data: { isRead: true, readAt: now },
  });
  const taskUnreadCount = await db.notification.count({ where: taskWhere });
  const unreadCount = await db.notification.count({ where: { recipientId: actorId, isRead: false } });
  return { taskId, markedCount: result.count, taskUnreadCount, unreadCount };
}

// Deep-link existing and future task notifications without rewriting old rows.
export function withTaskNotificationLink<T extends {
  type: string;
  entity: string | null;
  entityId: string | null;
  actionUrl: string | null;
}>(row: T): T {
  if (row.entity !== "Task" || !validTaskNoticeId(row.entityId) ||
      !(TASK_NOTIFICATION_TYPES as readonly string[]).includes(row.type)) return row;
  return { ...row, actionUrl: `/internal/tasks?uepTask=${encodeURIComponent(row.entityId)}` };
}

// Read/unread is not the deduplication key for a scheduled reminder.
// A changed deadline gets a new reminder; reading the same deadline does not.
export function taskDeadlineReminderWhere(recipientId: string, taskId: string, dueDate: Date): Prisma.NotificationWhereInput {
  return {
    recipientId,
    type: "TASK_DUE_SOON",
    entity: "Task",
    entityId: taskId,
    metadata: { path: ["dueDate"], equals: dueDate.toISOString() },
  };
}
