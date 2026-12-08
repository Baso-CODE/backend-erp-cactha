import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { container } from "tsyringe";
import { PrismaService } from "../modules/prisma/prisma.service";
import { allowedAuthOrigin, refreshEnabled } from "../modules/auth/auth-session-http";

function unauthorized(res: Response, code: string, message: string): void {
  res.set("Cache-Control", "private, no-store");
  res.status(401).json({ success: false, code, message });
}

export const authenticateToken = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  const token = req.cookies?.token;
  if (typeof token !== "string" || !token) {
    unauthorized(res, "AUTH_TOKEN_MISSING", "Akses ditolak. Token tidak ditemukan di cookie.");
    return;
  }

  // CORS alone does not stop credentialed cross-site form submissions.
  // Safe reads (including server-side GETs) and OAuth callbacks are unchanged.
  if (refreshEnabled() && typeof req.method === "string" &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !allowedAuthOrigin(req.get("Origin"), process.env.CORS_ORIGIN)) {
    res.status(403).json({ success: false, code: "AUTH_ORIGIN_DENIED", message: "Origin autentikasi tidak diizinkan." });
    return;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    next(new Error("JWT_SECRET belum dikonfigurasi di server."));
    return;
  }

  let userId: string;
  let sessionId: string | undefined;
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof decoded === "string" || typeof decoded.userId !== "string" || !decoded.userId) {
      unauthorized(res, "AUTH_TOKEN_INVALID", "Token tidak valid.");
      return;
    }
    userId = decoded.userId;
    if (decoded.sid !== undefined) {
      if (typeof decoded.sid !== "string" || !decoded.sid) {
        unauthorized(res, "AUTH_TOKEN_INVALID", "Token tidak valid.");
        return;
      }
      sessionId = decoded.sid;
    }
    // Switching modes requires a fresh login; never allow legacy tokens to bypass revocation.
    if (refreshEnabled() !== Boolean(sessionId)) {
      unauthorized(res, "AUTH_TOKEN_INVALID", "Sesi tidak lagi valid. Silakan login kembali.");
      return;
    }
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      unauthorized(res, "AUTH_TOKEN_EXPIRED", "Sesi telah berakhir. Silakan login kembali.");
    } else if (error instanceof jwt.JsonWebTokenError) {
      unauthorized(res, "AUTH_TOKEN_INVALID", "Token tidak valid.");
    } else {
      next(error);
    }
    return;
  }

  try {
    const prisma = container.resolve(PrismaService);
    if (sessionId) {
      const session = await prisma.authSession.findUnique({ where: { id: sessionId }, select: { userId: true, expiresAt: true, revokedAt: true } });
      if (!session || session.userId !== userId || session.revokedAt !== null || session.expiresAt.getTime() <= Date.now()) {
        unauthorized(res, "AUTH_TOKEN_INVALID", "Sesi tidak lagi valid. Silakan login kembali.");
        return;
      }
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });
    if (!user || !user.isActive) {
      unauthorized(res, "AUTH_USER_INACTIVE", "Autentikasi gagal. User tidak ditemukan atau tidak aktif.");
      return;
    }
    const activeRoles = user.roles.filter((userRole) => userRole.role.isActive);
    const roles = activeRoles.map((userRole) => userRole.role.code);
    const permissions = [...new Set(activeRoles.flatMap((userRole) =>
      userRole.role.permissions.map((rolePermission) => rolePermission.permission.code),
    ))];
    (req as any).user = { id: user.id, email: user.email, name: user.name, roles, permissions, ...(sessionId ? { sessionId } : {}) };
  } catch (error) {
    next(error);
    return;
  }
  next();
};
