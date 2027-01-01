import {normalizeAssigneeIds,sameAssigneeSet,singleAssigneeShadow} from "./task-assignment-write-contract";
// TA1/TA2: pure contract; no database, clock, network or task mutations.
export const STATUSES = [
  "TODO",
  "IN_PROGRESS",
  "REVIEW",
  "BLOCKED",
  "COMPLETED",
] as const;
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export const KINDS = [
  "TASK_CREATED",
  "STATUS_CHANGED",
  "ASSIGNEE_CHANGED",
  "DUE_DATE_OVERDUE",
  "CUSTOM_FIELD_CHANGED",
  "DEPENDENCIES_COMPLETED",
] as const;
export const MAX_DEPTH = 3,
  MAX_ACTIONS = 5,
  MAX_CONDITIONS = 10,
  MAX_RULES = 100;
export type Status = (typeof STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Kind = (typeof KINDS)[number];
export type Scalar = string | number | boolean | null;
export type Trigger = { kind: Kind; fieldId?: string };
export type Condition =
  | { kind: "STATUS_IS"; value: Status }
  | { kind: "PRIORITY_IS"; value: Priority }
  | { kind: "ASSIGNEE_IS"; value: string | null }
  | { kind: "CUSTOM_FIELD_IS"; fieldId: string; value: Scalar };
export type Action =
  | { kind: "SET_STATUS"; value: Status }
  | { kind: "SET_PRIORITY"; value: Priority }
  | { kind: "ASSIGN_USER"; userId: string }
  | { kind: "ASSIGN_PROJECT_MANAGER" }
  | { kind: "NOTIFY_ASSIGNEE" | "NOTIFY_PROJECT_MANAGER"; message: string }
  | { kind: "ADD_COMMENT"; message: string }
  | { kind: "CREATE_FROM_TEMPLATE"; templateId: string };
export type Rule = {
  id: string;
  projectId: string;
  ownerId: string | null;
  revision: number;
  status: "DRAFT" | "ACTIVE" | "PAUSED" | "ARCHIVED";
  trigger: Trigger;
  conditions: Condition[];
  actions: Action[];
};
export type Snapshot = {
  status: Status;
  priority: Priority;
  assigneeId: string | null;
  assigneeIds?: string[];
  custom: Record<string, Scalar>;
};
export type Event = {
  id: string;
  projectId: string;
  taskId: string;
  kind: Kind;
  rootEventId: string;
  chain: string[];
  before: Snapshot | null;
  after: Snapshot;
  fieldId?: string;
};
function fail(message: string): never {
  throw new Error(message);
}
function obj(v: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v))
    return fail("Object required");
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !keys.includes(k)))
    return fail("Unknown field");
  return o;
}
function one<T extends string>(v: unknown, values: readonly T[]): T {
  if (typeof v !== "string" || !values.includes(v as T))
    return fail("Invalid enum");
  return v as T;
}
export function uuid(v: unknown): string {
  if (
    typeof v !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      v,
    )
  )
    return fail("Invalid UUID");
  return v;
}
function nullableId(v: unknown): string | null {
  return v === null ? null : uuid(v);
}
function revision(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 2147483647)
    return fail("Invalid revision");
  return v;
}
function list(v: unknown, max: number, min = 0): unknown[] {
  if (!Array.isArray(v) || v.length < min || v.length > max)
    return fail("Invalid list size");
  return v;
}
function scalar(v: unknown): Scalar {
  if (
    v === null ||
    typeof v === "boolean" ||
    (typeof v === "number" && Number.isFinite(v)) ||
    (typeof v === "string" && v.length <= 500)
  )
    return v;
  return fail("Invalid scalar");
}
function message(v: unknown): string {
  if (
    typeof v !== "string" ||
    !v.trim() ||
    v.length > 500 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)
  )
    return fail("Invalid message");
  return v;
}
export function normalizeTrigger(v: unknown): Trigger {
  const o = obj(v, ["kind", "fieldId"]);
  const kind = one(o.kind, KINDS);
  if (kind === "CUSTOM_FIELD_CHANGED")
    return { kind, fieldId: uuid(o.fieldId) };
  if ("fieldId" in o) return fail("Unexpected fieldId");
  return { kind };
}
export function normalizeCondition(v: unknown): Condition {
  const o = obj(v, ["kind", "value", "fieldId"]);
  if (o.kind !== "CUSTOM_FIELD_IS" && "fieldId" in o)
    return fail("Unexpected fieldId");
  switch (o.kind) {
    case "STATUS_IS":
      return { kind: o.kind, value: one(o.value, STATUSES) };
    case "PRIORITY_IS":
      return { kind: o.kind, value: one(o.value, PRIORITIES) };
    case "ASSIGNEE_IS":
      return { kind: o.kind, value: nullableId(o.value) };
    case "CUSTOM_FIELD_IS":
      return { kind: o.kind, fieldId: uuid(o.fieldId), value: scalar(o.value) };
    default:
      return fail("Invalid condition");
  }
}
export function normalizeAction(v: unknown): Action {
  const k = obj(v, ["kind", "value", "userId", "message", "templateId"]).kind;
  switch (k) {
    case "SET_STATUS":
      return { kind: k, value: one(obj(v, ["kind", "value"]).value, STATUSES) };
    case "SET_PRIORITY":
      return {
        kind: k,
        value: one(obj(v, ["kind", "value"]).value, PRIORITIES),
      };
    case "ASSIGN_USER":
      return { kind: k, userId: uuid(obj(v, ["kind", "userId"]).userId) };
    case "ASSIGN_PROJECT_MANAGER":
      obj(v, ["kind"]);
      return { kind: k };
    case "NOTIFY_ASSIGNEE":
    case "NOTIFY_PROJECT_MANAGER":
    case "ADD_COMMENT":
      return { kind: k, message: message(obj(v, ["kind", "message"]).message) };
    case "CREATE_FROM_TEMPLATE":
      return {
        kind: k,
        templateId: uuid(obj(v, ["kind", "templateId"]).templateId),
      };
    default:
      return fail("Invalid action");
  }
}
export function normalizeRule(v: unknown): Rule {
  const o = obj(v, [
    "id",
    "projectId",
    "ownerId",
    "revision",
    "status",
    "trigger",
    "conditions",
    "actions",
  ]);
  const actions = list(o.actions, MAX_ACTIONS, 1).map(normalizeAction);
  const targets = actions.map((a) =>
    a.kind === "ASSIGN_USER" || a.kind === "ASSIGN_PROJECT_MANAGER"
      ? "ASSIGN"
      : a.kind,
  );
  if (new Set(targets).size !== targets.length)
    return fail("Duplicate or conflicting action");
  return {
    id: uuid(o.id),
    projectId: uuid(o.projectId),
    ownerId: nullableId(o.ownerId),
    revision: revision(o.revision),
    status: one(o.status, ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"] as const),
    trigger: normalizeTrigger(o.trigger),
    conditions: list(o.conditions, MAX_CONDITIONS).map(normalizeCondition),
    actions,
  };
}
export function snapshotAssigneeIds(s:Snapshot){return s.assigneeIds??(s.assigneeId?[s.assigneeId]:[]);}
export function sameSnapshotAssignees(a:Snapshot,b:Snapshot){return sameAssigneeSet(snapshotAssigneeIds(a),snapshotAssigneeIds(b));}
function snapshot(v: unknown): Snapshot {
  const o = obj(v, ["status", "priority", "assigneeId", "assigneeIds", "custom"]);
  if (!o.custom || typeof o.custom !== "object" || Array.isArray(o.custom))
    return fail("Invalid custom fields");
  const assigneeId=nullableId(o.assigneeId);
  const assigneeIds=o.assigneeIds===undefined?(assigneeId?[assigneeId]:[]):normalizeAssigneeIds(o.assigneeIds);
  if(singleAssigneeShadow(assigneeIds)!==assigneeId)return fail("Inconsistent assignment snapshot");
  const entries = Object.entries(o.custom);
  if (entries.length > 50) return fail("Too many custom fields");
  return {
    status: one(o.status, STATUSES),
    priority: one(o.priority, PRIORITIES),
    assigneeId,
    assigneeIds,
    custom: Object.fromEntries(entries.map(([k, v]) => [uuid(k), scalar(v)])),
  };
}
export function normalizeEvent(v: unknown): Event {
  const o = obj(v, [
    "id",
    "projectId",
    "taskId",
    "kind",
    "rootEventId",
    "chain",
    "before",
    "after",
    "fieldId",
  ]);
  const id = uuid(o.id),
    rootEventId = uuid(o.rootEventId),
    chain = list(o.chain, MAX_DEPTH).map(uuid),
    kind = one(o.kind, KINDS),
    before = o.before === null ? null : snapshot(o.before),
    after = snapshot(o.after);
  if (
    new Set(chain).size !== chain.length ||
    (chain.length === 0) !== (id === rootEventId)
  )
    return fail("Invalid event lineage");
  if (kind === "TASK_CREATED") {
    if (before !== null) return fail("Creation before must be null");
  } else if (before === null) return fail("Previous snapshot required");
  if (kind === "STATUS_CHANGED" && before!.status === after.status)
    return fail("No status change");
  if (kind === "ASSIGNEE_CHANGED" && sameSnapshotAssignees(before!,after))
    return fail("No assignee change");
  let fieldId: string | undefined;
  if (kind === "CUSTOM_FIELD_CHANGED") {
    fieldId = uuid(o.fieldId);
    if (
      !Object.prototype.hasOwnProperty.call(before!.custom, fieldId) ||
      !Object.prototype.hasOwnProperty.call(after.custom, fieldId) ||
      before!.custom[fieldId] === after.custom[fieldId]
    )
      return fail("No known custom field change");
  } else if ("fieldId" in o) return fail("Unexpected fieldId");
  return {
    id,
    projectId: uuid(o.projectId),
    taskId: uuid(o.taskId),
    kind,
    rootEventId,
    chain,
    before,
    after,
    ...(fieldId ? { fieldId } : {}),
  };
}
