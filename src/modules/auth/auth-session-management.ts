import type { Prisma, PrismaClient } from "@prisma/client";

export class SessionManagementError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}
const pageSize = 20;
export function parseSessionPage(value: unknown): number {
  if (value === undefined) return 1;
  if (typeof value !== "string" || !/^[1-9]\d{0,4}$/.test(value) || Number(value) > 10000) throw new SessionManagementError(400, "SESSION_INVALID_PAGE", "Halaman tidak valid.");
  return Number(value);
}
export function validateSessionId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new SessionManagementError(400, "SESSION_INVALID_ID", "ID sesi tidak valid.");
  return value;
}
const sessionSelect = { id: true, deviceLabel: true, createdAt: true, lastUsedAt: true, expiresAt: true } satisfies Prisma.AuthSessionSelect;
export class AuthSessionManagement {
  constructor(private readonly prisma: PrismaClient) {}
  private async withCurrent<T>(userId: string, sessionId: string, work: (tx: Prisma.TransactionClient, now: Date, current: Prisma.AuthSessionGetPayload<{select: typeof sessionSelect}>) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async tx => {
      // Same lock order as AS4 issue, rotate and password change.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: { isActive: true } });
      await tx.$queryRaw`SELECT "id" FROM "AuthSession" WHERE "id" = ${sessionId} AND "userId" = ${userId} FOR UPDATE`;
      const now = new Date();
      const current = await tx.authSession.findFirst({ where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: now } }, select: sessionSelect });
      if (!user?.isActive || !current) throw new SessionManagementError(401, "AUTH_TOKEN_INVALID", "Sesi tidak lagi valid. Silakan login kembali.");
      return work(tx, now, current);
    }, { isolationLevel: "ReadCommitted" });
  }
  async list(userId: string, sessionId: string, page: number) {
    return this.withCurrent(userId, sessionId, async (tx, now, current) => {
      const where = { userId, id: { not: sessionId }, revokedAt: null, expiresAt: { gt: now } } satisfies Prisma.AuthSessionWhereInput;
      const total = await tx.authSession.count({ where });
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const actualPage = Math.min(page, pages);
      const others = await tx.authSession.findMany({ where, select: sessionSelect, orderBy: [{ lastUsedAt: "desc" }, { id: "asc" }], skip: (actualPage - 1) * pageSize, take: pageSize });
      return { current, others, totalOthers: total, page: actualPage, totalPages: pages };
    });
  }
  async revokeOther(userId: string, sessionId: string, target: string) {
    if (target === sessionId) throw new SessionManagementError(409, "SESSION_CURRENT_PROTECTED", "Gunakan Keluar Sistem untuk mencabut sesi ini.");
    return this.withCurrent(userId, sessionId, async (tx, now) => {
      const result = await tx.authSession.updateMany({ where: { userId, id: target, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now, revokeReason: "USER_REVOKED" } });
      if (result.count !== 1) throw new SessionManagementError(404, "SESSION_NOT_FOUND", "Sesi aktif tidak ditemukan.");
      await tx.auditLog.create({ data: { userId, action: "UPDATE", entity: "AuthSession", entityId: target, details: { event: "REVOKE_SESSION", count: 1 } } });
      return { revoked: result.count };
    });
  }
  async revokeOthers(userId: string, sessionId: string) {
    return this.withCurrent(userId, sessionId, async (tx, now) => {
      const result = await tx.authSession.updateMany({ where: { userId, id: { not: sessionId }, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now, revokeReason: "USER_REVOKED_OTHERS" } });
      if (result.count > 0) await tx.auditLog.create({ data: { userId, action: "UPDATE", entity: "AuthSession", entityId: sessionId, details: { event: "REVOKE_OTHER_SESSIONS", count: result.count } } });
      return { revoked: result.count };
    });
  }
}
