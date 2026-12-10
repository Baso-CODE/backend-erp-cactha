import type { Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";

export type HistoryRuntimeMode = "development" | "production";
// Development retains the BV1-BV6 contract. Production must explicitly opt in.
export function historyRuntimeMode(
  env: Partial<
    Pick<NodeJS.ProcessEnv, "NODE_ENV" | "BRIEF_HISTORY_ENABLED">
  > = process.env,
): HistoryRuntimeMode | null {
  if (env.NODE_ENV === "development") return "development";
  if (env.NODE_ENV === "production" && env.BRIEF_HISTORY_ENABLED === "true")
    return "production";
  return null;
}
export async function requireHistoryRuntime(
  tx: Prisma.TransactionClient,
  restore = false,
): Promise<void> {
  const mode = historyRuntimeMode();
  if (!mode) throw new ApiError("Brief Version History belum tersedia.", 503);
  const prod = mode === "production";
  const database = prod ? "erp_catha" : "development";
  const marker = prod
    ? "CATHA_BRIEF_HISTORY_BV8_PRODUCTION"
    : "CATHA_BRIEF_HISTORY_BV1_BV2_DEVELOPMENT";
  const sourceMarker = prod
    ? "CATHA_BRIEF_HISTORY_BV8_PRODUCTION"
    : "CATHA_BRIEF_HISTORY_BV5_BV6_DEVELOPMENT";
  const rows = await tx.$queryRaw<
    {
      databaseName: string;
      schemaName: string;
      marker: string | null;
      sourceMarker: string | null;
      sourceValidated: boolean;
    }[]
  >`
    SELECT current_database() AS "databaseName", current_schema() AS "schemaName",
      obj_description(to_regclass('public."TaskBriefVersion"'), 'pg_class') AS marker,
      (SELECT obj_description(c.oid, 'pg_constraint') FROM pg_constraint c WHERE c.conrelid = to_regclass('public."TaskBriefVersion"') AND c.conname = 'TaskBriefVersion_source_check' AND c.contype = 'c') AS "sourceMarker",
      EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = to_regclass('public."TaskBriefVersion"') AND c.conname = 'TaskBriefVersion_source_check' AND c.contype = 'c' AND c.convalidated) AS "sourceValidated"
  `;
  const row = rows[0];
  if (
    row?.databaseName !== database ||
    row.schemaName !== "public" ||
    row.marker !== marker ||
    ((prod || restore) &&
      (row.sourceMarker !== sourceMarker || row.sourceValidated !== true))
  ) {
    throw new ApiError(
      "Brief Version History belum tersedia. Database belum diverifikasi.",
      503,
    );
  }
}
