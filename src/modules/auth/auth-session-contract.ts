import { createHash, randomBytes } from "node:crypto";

export const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ACCESS_TTL_SECONDS = 15 * 60; // reserved for AS4; not active in AS3
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function refreshHash(raw: unknown): string | null {
  if (typeof raw !== "string" || !TOKEN_PATTERN.test(raw)) return null;
  const bytes = Buffer.from(raw, "base64url");
  if (bytes.length !== 32 || bytes.toString("base64url") !== raw) return null;
  return createHash("sha256").update(raw, "utf8").digest("hex");
}
export function newRefreshToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: createHash("sha256").update(raw, "utf8").digest("hex") };
}
export function sessionExpiry(now: Date): Date {
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid session clock");
  return new Date(now.getTime() + REFRESH_TTL_MS);
}
export type RotationFailure = "INVALID" | "EXPIRED" | "REVOKED" | "REUSED" | "INACTIVE";
export function rotationDecision(
  session: { expiresAt: Date; revokedAt: Date | null },
  token: { usedAt: Date | null },
  active: boolean,
  now: Date,
): RotationFailure | "ALLOW" {
  if (session.revokedAt !== null) return "REVOKED";
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(session.expiresAt.getTime()) || session.expiresAt <= now) return "EXPIRED";
  if (!active) return "INACTIVE";
  if (token.usedAt !== null) return "REUSED";
  return "ALLOW";
}
