import { Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import { briefChanged, type BriefSnapshot } from "./brief-history-contract";

type Snapshot = BriefSnapshot & { id: string };
type Origin = "TEMPLATE" | "RECURRING";
// BV1–BV2 deliberately do not write production history. Production opt-in is BV8.
async function assertDevelopment(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<{ database: string; schema: string; marker: string | null }[]>`
    SELECT current_database() AS database, current_schema() AS schema,
      obj_description(to_regclass('public."TaskBriefVersion"'), 'pg_class') AS marker`;
  const row = rows[0];
  if (row?.database !== "development" || row.schema !== "public" || row.marker !== "CATHA_BRIEF_HISTORY_BV1_BV2_DEVELOPMENT") {
    throw new ApiError("Database Brief Version History development belum siap.", 409);
  }
}
async function append(tx: Prisma.TransactionClient, task: Snapshot, version: number, source: "BASELINE" | "EDIT" | Origin, actorId: string | null) {
  if (!Number.isSafeInteger(version) || version < 1 || version > 2147483647) throw new ApiError("Batas versi brief tercapai.", 409);
  await tx.taskBriefVersion.create({ data: {
    taskId: task.id, version, source, actorId, brief: task.brief,
    briefDocument: task.briefDocument === null ? Prisma.DbNull : task.briefDocument as Prisma.InputJsonValue,
  } });
}
// Call only inside the existing task-creation transaction, after its scope checks.
export async function captureInitialBrief(tx: Prisma.TransactionClient, task: Snapshot, actorId: string, origin: Origin) {
  if (process.env.NODE_ENV !== "development" || (task.brief === null && task.briefDocument === null)) return;
  await assertDevelopment(tx);
  await append(tx, task, 1, origin, actorId);
}
// Caller holds the existing project lock and has checked task.updatedAt.
export async function captureBriefEdit(tx: Prisma.TransactionClient, before: Snapshot, after: Snapshot, actorId: string) {
  if (before.id !== after.id) throw new ApiError("Task version identity mismatch.", 409);
  if (process.env.NODE_ENV !== "development" || !briefChanged(before, after)) return;
  await assertDevelopment(tx);
  const latest = await tx.taskBriefVersion.findFirst({ where: { taskId: before.id }, orderBy: { version: "desc" }, select: { version: true, brief: true, briefDocument: true } });
  let version = latest?.version ?? 0;
  // Record the observed prior value if no history exists, or an out-of-band change is detected.
  // Baseline observation time is not the original authoring time; actor is deliberately null.
  if (!latest || briefChanged(latest, before)) await append(tx, before, ++version, "BASELINE", null);
  await append(tx, after, ++version, "EDIT", actorId);
}
