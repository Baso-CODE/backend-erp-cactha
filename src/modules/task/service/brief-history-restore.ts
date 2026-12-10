import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import type { PrismaService } from "../../prisma/prisma.service";
import { readScope } from "./brief-history-read";
import { historyRuntimeMode, requireHistoryRuntime } from "./brief-history-runtime";
import { historyTaskId, historyVersion } from "./brief-history-read-contract";
import { restoreRequest, restoreVersionNumbers } from "./brief-history-restore-contract";
import { sameSnapshot, type Snapshot } from "./brief-history-compare-contract";
import { normalizeTaskBrief } from "./task-brief";
import { normalizeBriefDocument, briefImageIds, assertBriefImageAttachments } from "./brief-document";

const taskSelect = { id: true, projectId: true, updatedAt: true, brief: true, briefDocument: true } satisfies Prisma.TaskSelect;
const versionSelect = { version: true, brief: true, briefDocument: true } satisfies Prisma.TaskBriefVersionSelect;
function validate<T>(fn: () => T, status = 400): T {
  try { return fn(); } catch (e) { throw new ApiError(e instanceof Error ? e.message : "Restore brief tidak valid.", status); }
}
function jsonInput(value: unknown) { return value === null ? Prisma.DbNull : value as Prisma.InputJsonValue; }
async function writableTask(tx: Prisma.TransactionClient, actor: string, id: string) {
  const read = await readScope(tx, actor), write = await readScope(tx, actor, "task.update");
  const task = await tx.task.findFirst({ where: { AND: [{id}, read, write] }, select: taskSelect });
  if (!task) throw new ApiError("Task tidak ditemukan atau tidak dapat diakses.", 404);
  return task;
}
function validatedSnapshot(source: Snapshot) {
  const normalizedText = validate(() => normalizeTaskBrief(source.brief), 409);
  if (source.briefDocument === null) {
    if (normalizedText !== source.brief) throw new ApiError("Snapshot teks lama tidak sesuai kontrak brief. Restore ditolak.", 409);
    return { snapshot: source, imageIds: [] as string[] };
  }
  const normalized = validate(() => normalizeBriefDocument(source.briefDocument), 409);
  const snapshot = {brief: normalized.plain, briefDocument: normalized.document};
  if (!validate(() => sameSnapshot(source, snapshot), 409)) throw new ApiError("Snapshot lama tidak sesuai kontrak rich brief. Restore ditolak tanpa mengubah data.", 409);
  return { snapshot, imageIds: briefImageIds(normalized.document) };
}
export async function restoreBriefVersion(db: PrismaService, actor: string, rawId: unknown, rawVersion: unknown, rawBody: unknown) {
  const id = validate(() => historyTaskId(rawId)), version = validate(() => historyVersion(rawVersion)), expected = validate(() => restoreRequest(rawBody));
  if (!historyRuntimeMode()) throw new ApiError("Brief Version History belum tersedia.", 503);
  try {
    return await db.$transaction(async tx => {
      const beforeLock = await writableTask(tx, actor, id);
      await requireHistoryRuntime(tx, true);
      // Match existing TaskService lock order. Re-evaluate both permission scopes after waiting.
      const project = await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Project" WHERE "id" = ${beforeLock.projectId} FOR UPDATE`;
      if (!project.length) throw new ApiError("Project tidak ditemukan.", 404);
      const locked = await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Task" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked.length) throw new ApiError("Task tidak ditemukan.", 404);
      const task = await writableTask(tx, actor, id);
      if (task.projectId !== beforeLock.projectId || task.updatedAt.getTime() !== expected.getTime()) throw new ApiError("Task telah berubah. Muat ulang detail sebelum restore.", 409);
      const source = await tx.taskBriefVersion.findFirst({where:{taskId:id,version},select:versionSelect});
      if (!source) throw new ApiError("Versi brief tidak ditemukan.",404);
      const {snapshot,imageIds} = validatedSnapshot(source);
      const latest = await tx.taskBriefVersion.findFirst({where:{taskId:id},orderBy:{version:"desc"},select:versionSelect});
      if (!latest || latest.version < version) throw new ApiError("Riwayat brief tidak konsisten.",409);
      if (validate(() => sameSnapshot(task,snapshot),409)) return {changed:false,version:latest.version,updatedAt:task.updatedAt};
      if (imageIds.length) {
        const images = await tx.attachment.findMany({where:{taskId:id,id:{in:imageIds}},select:{id:true,fileType:true,fileUrl:true}});
        validate(() => assertBriefImageAttachments(imageIds,images),409);
      }
      const observedBaseline = !validate(() => sameSnapshot(task,latest),409);
      const numbers = validate(() => restoreVersionNumbers(latest.version,observedBaseline),409);
      const append = (value: Snapshot, number: number, sourceType: "BASELINE" | "RESTORE", actorId: string | null) => tx.taskBriefVersion.create({data:{id:randomUUID(),taskId:id,version:number,source:sourceType,actorId,brief:value.brief,briefDocument:jsonInput(value.briefDocument)}});
      if (numbers.baseline !== null) await append(task,numbers.baseline,"BASELINE",null);
      // Explicit monotonic millisecond timestamp; even a same-millisecond replay is stale.
      const updatedAt = new Date(Math.max(Date.now(),task.updatedAt.getTime()+1));
      const changed = await tx.task.updateMany({where:{id,projectId:task.projectId,updatedAt:task.updatedAt},data:{brief:snapshot.brief,briefDocument:jsonInput(snapshot.briefDocument),updatedAt}});
      if (changed.count !== 1) throw new ApiError("Task telah berubah. Muat ulang detail sebelum restore.",409);
      await append(snapshot,numbers.restored,"RESTORE",actor);
      await tx.auditLog.create({data:{userId:actor,action:"UPDATE",entity:"Task",entityId:id,details:{type:"TASK_BRIEF_RESTORE",restoredFromVersion:version,createdVersion:numbers.restored,observedBaselineVersion:numbers.baseline}}});
      return {changed:true,version:numbers.restored,updatedAt};
    },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,timeout:20000,maxWait:5000});
  } catch (error) {
    const code=error&&typeof error==="object"&&"code" in error?error.code:null;
    if (code==="P2002"||code==="P2003"||code==="P2034"||code==="P2028") throw new ApiError("Task atau history telah berubah. Muat ulang detail sebelum restore.",409);
    throw error;
  }
}
