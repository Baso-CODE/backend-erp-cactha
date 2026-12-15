import type { Prisma, TaskStatus } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";

// Do not disclose hidden prerequisite identities or counts.
export const BLOCKED_COMPLETION = "Task belum dapat diselesaikan karena masih memiliki prasyarat yang belum selesai.";
export const BLOCKED_REOPEN = "Task tidak dapat dibuka kembali karena masih menjadi prasyarat task yang sudah selesai.";
export function assertDependencyLinkStatus(kind: string, source: TaskStatus, target: TaskStatus): void {
  if (kind === "BLOCKS" && target === "COMPLETED" && source !== "COMPLETED") {
    throw new ApiError(BLOCKED_COMPLETION, 409);
  }
}

// Caller must hold the existing Project row lock in its write transaction.
// SQL triggers remain active even when the application feature flag is disabled.
export async function assertDependencyTransition(tx: Prisma.TransactionClient, id: string, before: TaskStatus, after: TaskStatus): Promise<void> {
  if (before === after || (before !== "COMPLETED" && after !== "COMPLETED")) return;
  if (process.env.NODE_ENV !== "development" && process.env.TASK_DEPENDENCIES_PRODUCTION_ENABLED !== "true") return;
  await requireDependencyDatabase(tx);
  const completing = after === "COMPLETED";
  const conflict = await tx.taskDependency.findFirst({
    where: completing
      ? { kind: "BLOCKS", targetTaskId: id, sourceTask: { status: { not: "COMPLETED" } } }
      : { kind: "BLOCKS", sourceTaskId: id, targetTask: { status: "COMPLETED" } },
    select: { id: true },
  });
  if (conflict) throw new ApiError(completing ? BLOCKED_COMPLETION : BLOCKED_REOPEN, 409);
}

// TD8: explicit opt-in and exact production database identity, never a development fallback.
export const TD_RELEASE_MARKER = "CATHA_TASK_DEPENDENCIES_TD8_PRODUCTION";
export function dependencyEnabled(env:NodeJS.ProcessEnv=process.env):boolean {
  if(env.NODE_ENV==="development")return true;
  return env.NODE_ENV==="production" && env.TASK_DEPENDENCIES_PRODUCTION_ENABLED==="true" && env.TASK_DEPENDENCIES_PRODUCTION_DATABASE==="erp_catha" && env.TASK_DEPENDENCIES_PRODUCTION_ROLE==="catha_runtime";
}
export async function dependencyDatabaseReady(tx:Prisma.TransactionClient):Promise<boolean>{
  if(!dependencyEnabled())return false;
  if(process.env.NODE_ENV==="development"){
    const rows=await tx.$queryRaw<{db:string;schema:string}[]>`SELECT current_database() AS db, current_schema() AS schema`;
    return rows[0]?.db==="development"&&rows[0]?.schema==="public";
  }
  const rows=await tx.$queryRaw<{db:string;schema:string;role:string;marker:string|null;ready:boolean}[]>`
    SELECT current_database() AS db,current_schema() AS schema,current_user AS role,
      obj_description(to_regclass('public."TaskDependency"'),'pg_class') AS marker,
      ((SELECT count(*) FROM pg_constraint WHERE conrelid=to_regclass('public."TaskDependency"') AND contype='c' AND convalidated AND conname IN ('TaskDependency_kind_check','TaskDependency_self_check','TaskDependency_related_order_check'))=3
       AND (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace WHERE NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND n.nspname='public' AND NOT p.prosecdef AND p.provolatile='v' AND ((t.tgrelid=to_regclass('public."TaskDependency"') AND t.tgname='catha_td_edge_guard' AND p.proname='catha_td_guard_edge') OR (t.tgrelid=to_regclass('public."Task"') AND t.tgname='catha_td_task_guard' AND p.proname='catha_td_guard_task')))=2) AS ready`;
  const row=rows[0];
  return Boolean(row&&row.db===process.env.TASK_DEPENDENCIES_PRODUCTION_DATABASE&&row.schema==="public"&&row.role===process.env.TASK_DEPENDENCIES_PRODUCTION_ROLE&&row.marker===TD_RELEASE_MARKER&&row.ready===true);
}
export async function requireDependencyDatabase(tx:Prisma.TransactionClient):Promise<void>{
  if(!dependencyEnabled())throw new ApiError("Task Dependencies belum diaktifkan.",409);
  if(!await dependencyDatabaseReady(tx))throw new ApiError("Database Task Dependencies belum terverifikasi.",409);
}
