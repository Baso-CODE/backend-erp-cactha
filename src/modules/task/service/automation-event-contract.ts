import {
  MAX_RULES,
  sameSnapshotAssignees,
  normalizeEvent,
  uuid,
  type Event,
  type Scalar,
  type Snapshot,
} from "./automation-contract";
export const MAX_ROOT_EVENTS = 100;
export const SAFE_FIELD_TYPES = [
  "NUMBER",
  "CHECKBOX",
  "DATE",
  "SELECT",
] as const;
export type Pin = { id: string; revision: number };
export type Envelope = {
  event: Event;
  taskUpdatedAt: string;
  dueDate: string | null;
  rules: Pin[];
};
export type TaskShape = {
  id: string;
  projectId: string;
  status: Snapshot["status"];
  priority: Snapshot["priority"];
  assigneeId: string | null;
  updatedAt: Date;
  dueDate: Date | null;
};
export function validScalar(v: unknown): v is Scalar {
  return (
    v === null ||
    typeof v === "boolean" ||
    (typeof v === "number" && Number.isFinite(v)) ||
    (typeof v === "string" && v.length <= 500)
  );
}
export function sameSnapshot(a: Snapshot, b: Snapshot) {
  if (
    a.status !== b.status ||
    a.priority !== b.priority ||
    !sameSnapshotAssignees(a,b)
  )
    return false;
  const keys = Object.keys(a.custom);
  return (
    keys.length === Object.keys(b.custom).length &&
    keys.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b.custom, k) &&
        a.custom[k] === b.custom[k],
    )
  );
}
export function iso(v: unknown): string {
  if (
    typeof v !== "string" ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString() !== v
  )
    throw Error("Invalid timestamp");
  return v;
}
export function normalizeEnvelope(raw: unknown): Envelope {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Invalid envelope");
  const x = raw as Record<string, unknown>;
  if (
    Object.keys(x).some(
      (k) => !["event", "taskUpdatedAt", "dueDate", "rules"].includes(k),
    ) ||
    !Array.isArray(x.rules) ||
    x.rules.length < 1 ||
    x.rules.length > MAX_RULES
  )
    throw Error("Invalid envelope");
  const rules = x.rules.map((p) => {
    if (
      !p ||
      typeof p !== "object" ||
      Array.isArray(p) ||
      Object.keys(p).some((k) => !["id", "revision"].includes(k)) ||
      !Number.isInteger(p.revision) ||
      p.revision < 1 ||
      p.revision > 2147483647
    )
      throw Error("Invalid rule pin");
    return { id: uuid(p.id), revision: p.revision as number };
  });
  if (new Set(rules.map((p) => p.id)).size !== rules.length)
    throw Error("Duplicate pin");
  return {
    event: normalizeEvent(x.event),
    taskUpdatedAt: iso(x.taskUpdatedAt),
    dueDate: x.dueDate === null ? null : iso(x.dueDate),
    rules,
  };
}
export function dueKey(task: TaskShape) {
  if (!task.dueDate) throw Error("Missing due date");
  return `due:${task.id}:${task.dueDate.toISOString()}`;
}
export function overdue(task: TaskShape, now: Date) {
  return (
    task.status !== "COMPLETED" &&
    task.dueDate !== null &&
    task.dueDate.getTime() < now.getTime()
  );
}
export function taskMatches(
  task: TaskShape,
  snapshot: Snapshot,
  env: Envelope,
) {
  return (
    task.id === env.event.taskId &&
    task.projectId === env.event.projectId &&
    task.updatedAt.toISOString() === env.taskUpdatedAt &&
    (task.dueDate?.toISOString() ?? null) === env.dueDate &&
    sameSnapshot(snapshot, env.event.after)
  );
}
export function changedFields(a: Snapshot, b: Snapshot) {
  return Object.keys(b.custom)
    .filter(
      (k) =>
        Object.prototype.hasOwnProperty.call(a.custom, k) &&
        a.custom[k] !== b.custom[k],
    )
    .sort();
}
