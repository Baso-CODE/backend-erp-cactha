import type { Prisma, PrismaClient } from "@prisma/client";
import { newRefreshToken, refreshHash, rotationDecision, sessionExpiry, type RotationFailure } from "./auth-session-contract";

export type IssuedSession = { sessionId: string; refreshToken: string; expiresAt: Date };
export type RotationResult = { ok: true; session: IssuedSession; userId: string } | { ok: false; reason: RotationFailure };

// Session issuance, rotation and revocation.
// All rotation operations use user -> session lock ordering. No token is logged.
export class AuthSessionService {
  constructor(private readonly prisma: PrismaClient) {}

  private async lockUser(tx: Prisma.TransactionClient, userId: string) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    return tx.user.findUnique({ where: { id: userId }, select: { isActive: true, password: true } });
  }

  async issue(userId: string, expectedPasswordHash?: string, label?: string | null): Promise<IssuedSession> {
    return this.prisma.$transaction(async (tx) => {
      const user = await this.lockUser(tx, userId);
      if (!user?.isActive || (expectedPasswordHash !== undefined && user.password !== expectedPasswordHash)) throw new Error("Account credentials changed. Sign in again.");
      const now = new Date();
      const expiresAt = sessionExpiry(now);
      const token = newRefreshToken();
      const session = await tx.authSession.create({ data: {
        userId, expiresAt, createdAt: now, lastUsedAt: now,
        ...(label ? { deviceLabel: label } : {}),
        tokens: { create: { tokenHash: token.hash, createdAt: now } },
      }, select: { id: true } });
      return { sessionId: session.id, refreshToken: token.raw, expiresAt };
    });
  }

  async rotate(raw: unknown): Promise<RotationResult> {
    const hash = refreshHash(raw);
    if (!hash) return { ok: false, reason: "INVALID" };
    return this.prisma.$transaction(async (tx): Promise<RotationResult> => {
      const hint = await tx.authRefreshToken.findUnique({ where: { tokenHash: hash }, select: { sessionId: true, session: { select: { userId: true } } } });
      if (!hint) return { ok: false, reason: "INVALID" };
      const userId = hint.session.userId;
      const user = await this.lockUser(tx, userId);
      await tx.$queryRaw`SELECT "id" FROM "AuthSession" WHERE "id" = ${hint.sessionId} FOR UPDATE`;
      // Re-read after locks: the first request may already have rotated this token.
      const session = await tx.authSession.findUnique({ where: { id: hint.sessionId }, select: { id: true, userId: true, expiresAt: true, revokedAt: true } });
      const token = await tx.authRefreshToken.findUnique({ where: { tokenHash: hash }, select: { id: true, sessionId: true, usedAt: true } });
      if (!session || !token || token.sessionId !== session.id || session.userId !== userId) return { ok: false, reason: "INVALID" };
      const now = new Date();
      const decision = rotationDecision(session, token, user?.isActive === true, now);
      if (decision !== "ALLOW") {
        if (decision === "REUSED" || decision === "INACTIVE") {
          // Return, not throw: the revocation must COMMIT.
          await tx.authSession.update({ where: { id: session.id }, data: { revokedAt: now, revokeReason: decision } });
        }
        return { ok: false, reason: decision };
      }
      const replacement = newRefreshToken();
      const consumed = await tx.authRefreshToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: now } });
      if (consumed.count !== 1) throw new Error("Refresh token state changed under lock");
      await tx.authRefreshToken.create({ data: { sessionId: session.id, tokenHash: replacement.hash, createdAt: now } });
      await tx.authSession.update({ where: { id: session.id }, data: { lastUsedAt: now } });
      return { ok: true, userId, session: { sessionId: session.id, refreshToken: replacement.raw, expiresAt: session.expiresAt } };
    }, { isolationLevel: "ReadCommitted" });
  }

  async revokeByRefresh(raw: unknown): Promise<boolean> {
    const hash = refreshHash(raw);
    if (!hash) return false;
    const token = await this.prisma.authRefreshToken.findUnique({ where: { tokenHash: hash }, select: { sessionId: true, session: { select: { userId: true } } } });
    if (!token) return false;
    return this.revoke(token.session.userId, token.sessionId);
  }

  async revoke(userId: string, sessionId: string): Promise<boolean> {
    const result = await this.prisma.authSession.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: "LOGOUT" } });
    return result.count === 1;
  }
}
