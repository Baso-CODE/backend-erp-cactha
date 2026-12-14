// auth.service.ts

import * as argon2 from "argon2";
import jwt from "jsonwebtoken";
import { injectable } from "tsyringe";

import { PrismaService } from "../prisma/prisma.service";
import { ChangePasswordDTO } from "./dto/change-password.dto";
import { assertInternalPassword } from "./reset-contract";
import { ApiError } from "../../utils/api-error";
import { LoginDTO } from "./dto/login.dto";
import { deviceLabel } from "./auth-session-device";
import { AuthSessionService, type IssuedSession } from "./auth-session.service";
import { refreshEnabled, requireJwtSecret, signAccess } from "./auth-session-http";

@injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async login(data: LoginDTO, userAgent?: string) {
    const user = await this.prisma.user.findUnique({
      where: {
        email: data.email,
      },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new Error("Email atau password salah.");
    }

    if (!user.isActive) {
      throw new Error(
        "Akun Anda dinonaktifkan. Silakan hubungi Administrator.",
      );
    }

    const validPassword = await argon2.verify(user.password, data.password);

    if (!validPassword) {
      throw new Error("Email atau password salah.");
    }

    // ==========================================
    // FILTER ACTIVE ROLES
    // ==========================================

    const activeRoles = user.roles.filter((userRole) => userRole.role.isActive);

    const roles = activeRoles.map((userRole) => userRole.role.code);

    const permissions = [
      ...new Set(
        activeRoles.flatMap((userRole) =>
          userRole.role.permissions.map(
            (rolePermission) => rolePermission.permission.code,
          ),
        ),
      ),
    ];

    // ==========================================
    // GENERATE JWT
    // ==========================================

    const secret = process.env.JWT_SECRET;

    if (!secret) {
      throw new Error("JWT_SECRET belum dikonfigurasi di server.");
    }

    const session: IssuedSession | null = refreshEnabled()
      ? (userAgent
          ? await new AuthSessionService(this.prisma).issue(user.id, user.password, deviceLabel(userAgent))
          : await new AuthSessionService(this.prisma).issue(user.id, user.password))
      : null;
    const token = session
      ? signAccess(user.id, session, secret)
      : jwt.sign({ userId: user.id }, secret, { algorithm: "HS256", expiresIn: "1d" });

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        isActive: user.isActive,
        roles,
        permissions,
      },
      token,
      session,
    };
  }

  async refreshSession(raw: unknown) {
    if (!refreshEnabled()) return null;
    const secret = requireJwtSecret();
    const result = await new AuthSessionService(this.prisma).rotate(raw);
    if (!result.ok) return null;
    return { token: signAccess(result.userId, result.session, secret), session: result.session };
  }

  async revokeSession(raw: unknown, access: unknown): Promise<void> {
    const sessions = new AuthSessionService(this.prisma);
    await sessions.revokeByRefresh(raw);
    if (typeof access !== "string" || !access) return;
    const secret = requireJwtSecret();
    let decoded;
    try { decoded = jwt.verify(access, secret, { algorithms: ["HS256"] }); }
    catch (error) {
      if (error instanceof jwt.JsonWebTokenError) return;
      throw error;
    }
    if (typeof decoded !== "string" && typeof decoded.userId === "string" && typeof decoded.sid === "string") {
      await sessions.revoke(decoded.userId, decoded.sid);
    }
  }

  async getCurrentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new Error("User tidak ditemukan atau sudah tidak aktif.");
    }

    // ==========================================
    // FILTER ACTIVE ROLES
    // ==========================================

    const activeRoles = user.roles.filter((userRole) => userRole.role.isActive);

    const roles = activeRoles.map((userRole) => userRole.role.code);

    const permissions = [
      ...new Set(
        activeRoles.flatMap((userRole) =>
          userRole.role.permissions.map(
            (rolePermission) => rolePermission.permission.code,
          ),
        ),
      ),
    ];

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      isActive: user.isActive,
      roles,
      permissions,
    };
  }

  async changePassword(userId: string, data: ChangePasswordDTO) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        password: true,
        isActive: true,
        clientContact: { select: { id: true } },
        roles: { select: { role: { select: { code: true } } } },
      },
    });

    if (!user || !user.isActive) {
      throw new Error("User tidak ditemukan atau sudah tidak aktif.");
    }

    const internal = !user.clientContact && !user.roles.some(r => r.role.code === "CLIENT");
    if (internal) {
      if (!refreshEnabled()) throw new ApiError("Perubahan password internal memerlukan refresh session aktif.",503);
      assertInternalPassword(data.newPassword);
    }
    const validPassword = await argon2.verify(
      user.password,
      data.currentPassword,
    );

    if (!validPassword) {
      throw new Error("Password saat ini tidak sesuai.");
    }

    const samePassword = await argon2.verify(user.password, data.newPassword);

    if (samePassword) {
      throw new Error(
        "Password baru tidak boleh sama dengan password saat ini.",
      );
    }

    const hashedPassword = await argon2.hash(data.newPassword, { type: argon2.argon2id });

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const latest = await tx.user.findUnique({ where: { id: userId }, select: { password: true, isActive: true } });
      if (!latest?.isActive || latest.password !== user.password) throw new Error("Account credentials changed. Sign in again.");
      await tx.user.update({
        where: {
          id: userId,
        },
        data: {
          password: hashedPassword,
        },
      });

      // AS3 tables must be present before deploying this phase, even with refresh disabled.
      await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: "PASSWORD_CHANGED" } });
      await tx.auditLog.create({
        data: {
          userId,
          action: "UPDATE",
          entity: "UserPassword",
          entityId: userId,
          details: {
            changedAt: new Date().toISOString(),
          },
        },
      });
    });

    return {
      message: "Password berhasil diperbarui.",
    };
  }
}
