import { ApiError } from "../../../utils/api-error";

// Keep the existing comment policy: ALL may moderate; other internal scopes
// may mutate their own comments only. Task read access is checked separately.
export function canMutateComment(
  scope: string | null,
  actorId: string,
  authorId: string,
  deletedAt?: Date | string | null,
): boolean {
  return !deletedAt && (scope === "ALL" ||
    (["OWN", "TEAM", "PROJECT"].includes(scope ?? "") && actorId === authorId));
}

export function normalizeCommentText(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 5000) {
    throw new ApiError("Komentar wajib diisi dan maksimal 5000 karakter.", 400);
  }
  return value.trim();
}

export function assertReplyParent(
  parent: { taskId: string; parentCommentId: string | null; deletedAt: Date | null } | null,
  taskId: string,
): void {
  if (!parent || parent.taskId !== taskId) {
    throw new ApiError("Komentar induk tidak ditemukan pada task ini.", 404);
  }
  if (parent.deletedAt) throw new ApiError("Komentar induk telah dihapus.", 409);
  if (parent.parentCommentId) throw new ApiError("Balasan hanya mendukung satu tingkat.", 400);
}

export async function optionalCommentScope(
  access: { getPermissionScope(actorId: string, permission: string): Promise<string> },
  actorId: string,
  permission: string,
): Promise<string | null> {
  try {
    return await access.getPermissionScope(actorId, permission);
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) return null;
    throw error;
  }
}

export async function withCommentCapabilities<T extends { userId: string; comment: string; deletedAt: Date | null }>(
  comments: T[],
  actorId: string,
  access: { getPermissionScope(actorId: string, permission: string): Promise<string> },
) {
  const [updateScope, deleteScope] = await Promise.all([
    optionalCommentScope(access, actorId, "task.comment.update"),
    optionalCommentScope(access, actorId, "task.comment.delete"),
  ]);
  return comments.map(item => ({
    ...item,
    comment: item.deletedAt ? "" : item.comment,
    canUpdate: canMutateComment(updateScope, actorId, item.userId, item.deletedAt),
    canDelete: canMutateComment(deleteScope, actorId, item.userId, item.deletedAt),
  }));
}
