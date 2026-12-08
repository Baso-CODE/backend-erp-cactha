import jwt from "jsonwebtoken";
import type { CookieOptions, Request, Response, NextFunction } from "express";
import { ACCESS_TTL_SECONDS } from "./auth-session-contract";
import type { IssuedSession } from "./auth-session.service";

export const REFRESH_COOKIE = "catha_refresh";
export function refreshEnabled(): boolean {
  return process.env.AUTH_REFRESH_ENABLED === "true";
}
export function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET belum dikonfigurasi di server.");
  return secret;
}
export function signAccess(userId: string, session: IssuedSession, secret: string): string {
  return jwt.sign({ userId, sid: session.sessionId }, secret, {
    algorithm: "HS256", expiresIn: ACCESS_TTL_SECONDS,
  });
}
export function accessCookie(): CookieOptions {
  return {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
    domain: process.env.NODE_ENV === "production" ? ".cathadigital.com" : undefined,
    path: "/",
  };
}
export function refreshCookie(): CookieOptions {
  // Host-only on API; never sent to the app subdomain. No JS access.
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/auth" };
}
export function setSessionCookies(res: Response, token: string, session: IssuedSession | null): void {
  res.cookie("token", token, { ...accessCookie(), maxAge: session ? ACCESS_TTL_SECONDS * 1000 : 86400000 });
  if (session) {
    res.cookie(REFRESH_COOKIE, session.refreshToken, { ...refreshCookie(), maxAge: Math.max(0, session.expiresAt.getTime() - Date.now()) });
  } else {
    res.clearCookie(REFRESH_COOKIE, refreshCookie());
  }
}
export function clearSessionCookies(res: Response): void {
  res.clearCookie("token", accessCookie());
  res.clearCookie(REFRESH_COOKIE, refreshCookie());
}
export function allowedAuthOrigin(origin: unknown, configured: string | undefined): boolean {
  if (typeof origin !== "string" || !origin || origin === "null") return false;
  try {
    const url = new URL(origin);
    if (url.origin !== origin || !["https:", "http:"].includes(url.protocol)) return false;
    if (process.env.NODE_ENV === "production" && url.protocol !== "https:") return false;
  } catch { return false; }
  return (configured ?? "").split(",").map(x => x.trim()).includes(origin);
}
export function authOriginGuard(req: Request, res: Response, next: NextFunction): void {
  res.set("Cache-Control", "private, no-store");
  if (refreshEnabled() && !allowedAuthOrigin(req.get("Origin"), process.env.CORS_ORIGIN)) {
    res.status(403).json({ success: false, code: "AUTH_ORIGIN_DENIED", message: "Origin autentikasi tidak diizinkan." });
    return;
  }
  next();
}
