import {snapshotAssigneeIds} from "./automation-contract";
import {
  MAX_DEPTH,
  MAX_RULES,
  normalizeEvent,
  normalizeRule,
  type Action,
  type Condition,
  type Event,
  type Rule,
} from "./automation-contract";
export type SkipReason =
  | "INACTIVE"
  | "OWNER_MISSING"
  | "TRIGGER_MISMATCH"
  | "CONDITION_MISMATCH"
  | "LOOP"
  | "DEPTH_LIMIT"
  | "NO_EFFECT";
export type Plan = {
  eventId: string;
  ruleId: string;
  ruleRevision: number;
  projectId: string;
  taskId: string;
  rootEventId: string;
  chain: string[];
  status: "PLANNED" | "SKIPPED";
  reason: SkipReason | null;
  actions: Action[];
};
function matches(c: Condition, e: Event): boolean {
  switch (c.kind) {
    case "STATUS_IS":
      return e.after.status === c.value;
    case "PRIORITY_IS":
      return e.after.priority === c.value;
    case "ASSIGNEE_IS":
      return c.value===null?snapshotAssigneeIds(e.after).length===0:snapshotAssigneeIds(e.after).includes(c.value);
    case "CUSTOM_FIELD_IS":
      return (
        Object.prototype.hasOwnProperty.call(e.after.custom, c.fieldId) &&
        e.after.custom[c.fieldId] === c.value
      );
  }
}
function plan(r: Rule, e: Event): Plan {
  if (r.projectId !== e.projectId) throw Error("Cross-project rule rejected");
  const base = {
    eventId: e.id,
    ruleId: r.id,
    ruleRevision: r.revision,
    projectId: e.projectId,
    taskId: e.taskId,
    rootEventId: e.rootEventId,
    chain: [...e.chain],
  };
  const skip = (reason: SkipReason): Plan => ({
    ...base,
    status: "SKIPPED",
    reason,
    actions: [],
  });
  if (r.status !== "ACTIVE") return skip("INACTIVE");
  if (!r.ownerId) return skip("OWNER_MISSING");
  if (e.chain.includes(r.id)) return skip("LOOP");
  if (e.chain.length >= MAX_DEPTH) return skip("DEPTH_LIMIT");
  if (
    r.trigger.kind !== e.kind ||
    (e.kind === "CUSTOM_FIELD_CHANGED" && r.trigger.fieldId !== e.fieldId)
  )
    return skip("TRIGGER_MISMATCH");
  if (!r.conditions.every((c) => matches(c, e)))
    return skip("CONDITION_MISMATCH");
  const actions = r.actions.filter(
    (a) =>
      !(a.kind === "SET_STATUS" && a.value === e.after.status) &&
      !(a.kind === "SET_PRIORITY" && a.value === e.after.priority) &&
      !(a.kind === "ASSIGN_USER" && snapshotAssigneeIds(e.after).includes(a.userId)),
  );
  if (!actions.length) return skip("NO_EFFECT");
  return {
    ...base,
    chain: [...e.chain, r.id],
    status: "PLANNED",
    reason: null,
    actions,
  };
}
export function evaluateRule(rawRule: unknown, rawEvent: unknown): Plan {
  return plan(normalizeRule(rawRule), normalizeEvent(rawEvent));
}
// Stable ordering and bounded fan-out. No side effects, no action execution.
export function evaluateEvent(rawRules: unknown, rawEvent: unknown): Plan[] {
  if (!Array.isArray(rawRules) || rawRules.length > MAX_RULES)
    throw Error("Rule limit exceeded");
  const e = normalizeEvent(rawEvent),
    rules = rawRules.map(normalizeRule);
  if (new Set(rules.map((r) => r.id)).size !== rules.length)
    throw Error("Duplicate rule");
  return rules
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((r) => plan(r, e));
}
