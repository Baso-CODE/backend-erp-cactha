import { Priority, TaskStatus } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import type { UpdateTaskDTO } from "./update-task.dto";

export const BULK_TASK_LIMIT = 20;
export type BulkTaskTarget = { id: string; updatedAt: Date };
export type BulkTaskRequest = {
  tasks: BulkTaskTarget[];
  action: "status" | "priority" | "assignee" | "deadline" | "delete";
  patch: UpdateTaskDTO | null;
};
export type BulkTaskOutcome = "succeeded" | "failed" | "unknown" | "skipped";
export type BulkTaskResult = { id: string; outcome: BulkTaskOutcome; message?: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function bad(message: string): never { throw new ApiError(message, 400); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) bad("Payload bulk tidak valid.");
  return value as Record<string, unknown>;
}
function dateOnly(value: unknown): Date | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) bad("Deadline wajib YYYY-MM-DD atau null.");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) bad("Deadline tidak valid.");
  return date;
}

// Deliberately strict: validate raw body instead of validateBody(), whose
// existing options skip undefined properties and strip unknown properties.
export function parseBulkTaskRequest(input: unknown): BulkTaskRequest {
  const body = record(input);
  if (Object.keys(body).some((key) => !["tasks", "action", "value"].includes(key))) bad("Field bulk tidak dikenal.");
  if (!Array.isArray(body.tasks) || body.tasks.length < 1 || body.tasks.length > BULK_TASK_LIMIT) bad("Pilih 1 hingga 20 task.");
  const seen = new Set<string>();
  const tasks = body.tasks.map((entry: unknown): BulkTaskTarget => {
    const target = record(entry);
    if (Object.keys(target).some((key) => !["id", "updatedAt"].includes(key))) bad("Field target bulk tidak dikenal.");
    if (typeof target.id !== "string" || !uuid.test(target.id)) bad("ID task tidak valid.");
    const id = target.id.toLowerCase();
    if (seen.has(id)) bad("ID task duplikat.");
    seen.add(id);
    if (typeof target.updatedAt !== "string") bad("Versi task wajib diisi.");
    const updatedAt = new Date(target.updatedAt);
    if (!Number.isFinite(updatedAt.getTime()) || updatedAt.toISOString() !== target.updatedAt) bad("Versi task tidak valid.");
    return { id, updatedAt };
  });
  const { action, value } = body;
  switch (action) {
    case "status":
      if (typeof value !== "string" || !Object.values(TaskStatus).includes(value as TaskStatus)) bad("Status task tidak valid.");
      return { tasks, action, patch: { status: value as TaskStatus } };
    case "priority":
      if (typeof value !== "string" || !Object.values(Priority).includes(value as Priority)) bad("Priority tidak valid.");
      return { tasks, action, patch: { priority: value as Priority } };
    case "assignee":
      if (value !== null && (typeof value !== "string" || !uuid.test(value))) bad("Assignee wajib UUID atau null.");
      return { tasks, action, patch: { assigneeId: typeof value === "string" ? value.toLowerCase() : null } };
    case "deadline":
      return { tasks, action, patch: { dueDate: dateOnly(value) } };
    case "delete":
      if (Object.prototype.hasOwnProperty.call(body, "value")) bad("Bulk delete tidak menerima value.");
      return { tasks, action, patch: null };
    default: return bad("Bulk action tidak dikenal.");
  }
}

// Sequential by design: each existing mutation controls its own transaction.
// Stop after an unexpected failure; never automatically replay a mutation.
export async function executeBulkTaskRequest(
  request: BulkTaskRequest,
  mutate: (target: BulkTaskTarget) => Promise<void>,
) {
  const results: BulkTaskResult[] = [];
  let stopped = false;
  for (const target of request.tasks) {
    if (stopped) {
      results.push({ id: target.id, outcome: "skipped", message: "Tidak diproses setelah terjadi kesalahan server." });
      continue;
    }
    try {
      await mutate(target);
      results.push({ id: target.id, outcome: "succeeded" });
    } catch (error) {
      if (error instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(error.status)) {
        const message = [401, 403, 404].includes(error.status)
          ? "Task tidak ditemukan atau tidak dapat diakses untuk aksi ini."
          : error.message;
        results.push({ id: target.id, outcome: "failed", message });
      } else {
        console.error("Bulk task mutation encountered an unexpected error", error);
        results.push({ id: target.id, outcome: "unknown", message: "Hasil belum dapat dipastikan. Muat ulang data sebelum mencoba lagi." });
        stopped = true;
      }
    }
  }
  return {
    requested: results.length,
    succeeded: results.filter((r) => r.outcome === "succeeded").length,
    failed: results.filter((r) => r.outcome === "failed").length,
    unknown: results.filter((r) => r.outcome === "unknown").length,
    skipped: results.filter((r) => r.outcome === "skipped").length,
    results,
  };
}
