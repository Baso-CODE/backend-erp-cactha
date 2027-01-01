import { AccessScope, Prisma } from "@prisma/client";
import * as argon2 from "argon2";
import { injectable } from "tsyringe";

import { ApiError } from "../../utils/api-error";
import { PrismaService } from "../prisma/prisma.service";
import { CreateRoleDTO } from "./dto/create-role.dto";
import { CreateUserDTO } from "./dto/create-user.dto";
import { QueryUserDTO } from "./dto/query-user.dto";
import { UpdateRoleDTO } from "./dto/update-role.dto";
import { UpdateUserDTO } from "./dto/update-user.dto";
import { PermissionRegistryLoader } from "./permission-registry.loader";
import { lockAdmin, managedTarget, activeRoles, protectOwner, revokeUserSessions } from "./user-admin-guard";
import { assertExpectedVersion, sameRoleIds } from "./user-admin-policy";

@injectable()
export class RbacService {
  constructor(private readonly prisma: PrismaService) {}

  // ==========================================
  // USER MANAGEMENT
  // ==========================================

  async getAllUsers(query: QueryUserDTO) {
    const { roleId, isActive, search, page = 1, limit = 10 } = query;
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {
      ...(roleId && {
        roles: {
          some: { roleId },
        },
      }),
      ...(isActive !== undefined && { isActive }),
      ...(search && {
        OR: [{ name: { contains: search } }, { email: { contains: search } }],
      }),
    };

    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        select: {
          id: true,
          email: true,
          name: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          roles: {
            select: {
              role: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },
          _count: {
            select: {
              taskAssignments: {where:{task:{status:"COMPLETED"}}},
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      data: users.map((user) => ({
        ...user,
        _count:{assignedTasks:user._count.taskAssignments},
        tasksCompleted: user._count.taskAssignments,
      })),

      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getUserById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        roles: {
          select: {
            role: {
              select: {
                id: true,
                code: true,
                name: true,
                description: true,
              },
            },
          },
        },
        _count: {
          select: {
            leadsManaged: true,
            clientsManaged: true,
            projectsManaged: true,
            taskAssignments: true,
          },
        },
      },
    });

    if (!user) {
      throw new Error("User tidak ditemukan.");
    }

    return {...user,_count:{leadsManaged:user._count.leadsManaged,clientsManaged:user._count.clientsManaged,projectsManaged:user._count.projectsManaged,assignedTasks:user._count.taskAssignments}};
  }

  async createUser(data: CreateUserDTO, actorId: string) {
    if (typeof data.password !== "string" || data.password.length < 8 || typeof data.name !== "string" || !data.name.trim() || typeof data.email !== "string" || !data.email.trim() || (data.isActive !== undefined && typeof data.isActive !== "boolean")) throw new ApiError("Data user tidak valid.", 400);
    const hashedPassword = await argon2.hash(data.password);
    return this.prisma.$transaction(async (tx) => {
      const actor = await lockAdmin(tx, actorId, "admin.user.create");
      const roles = await activeRoles(tx, data.roleIds, actor);
      if (await tx.user.findUnique({where:{email:data.email},select:{id:true}})) throw new ApiError("Email sudah terdaftar.",409);
      const created = await tx.user.create({
        data: {email:data.email,name:data.name.trim(),password:hashedPassword,isActive:data.isActive??true,roles:{create:roles.map(role=>({role:{connect:{id:role.id}}}))}},
        select: {id:true,email:true,name:true,isActive:true,createdAt:true,roles:{select:{role:{select:{id:true,code:true,name:true}}}}},
      });
      await tx.auditLog.create({data:{userId:actorId,action:"CREATE",entity:"User",entityId:created.id,details:{name:created.name,email:created.email,isActive:created.isActive,roles:created.roles.map(r=>r.role)}}});
      return created;
    });
  }

  async updateUser(id: string, data: UpdateUserDTO, actorId: string) {
    if ((data.email !== undefined && (typeof data.email !== "string" || !data.email.trim())) || (data.name !== undefined && (typeof data.name !== "string" || !data.name.trim())) || (data.isActive !== undefined && typeof data.isActive !== "boolean") || (data.password !== undefined && (typeof data.password !== "string" || data.password.length < 8)) || (data.roleIds !== undefined && !Array.isArray(data.roleIds))) throw new ApiError("Data user tidak valid.",400);
    if (data.password !== undefined) throw new ApiError("Password ditentukan oleh pemilik akun. Gunakan self-service reset.",403);
    return this.prisma.$transaction(async (tx) => {
      const actor = await lockAdmin(tx, actorId, "admin.user.update");
      const existing = await managedTarget(tx, actorId, id, actor);
      assertExpectedVersion(data.expectedUpdatedAt, existing.updatedAt);
      const roles = data.roleIds !== undefined ? await activeRoles(tx,data.roleIds,actor) : existing.roles.map(r=>r.role);
      const roleChanged = data.roleIds !== undefined && !sameRoleIds(roles.map(r=>r.id),existing.roles.map(r=>r.roleId));
      const nextActive = data.isActive ?? existing.isActive;
      await protectOwner(tx,existing,nextActive,roles);
      const emailChanged = data.email !== undefined && data.email !== existing.email;
      if (emailChanged) throw new ApiError("Email login memerlukan prosedur perubahan email terverifikasi.",403);
      const statusChanged = nextActive !== existing.isActive;
      const name = data.name?.trim() ?? existing.name;
      const select = {id:true,email:true,name:true,isActive:true,updatedAt:true,roles:{select:{role:{select:{id:true,code:true,name:true}}}}} as const;
      if (!roleChanged && !emailChanged && !statusChanged && name === existing.name) return tx.user.findUniqueOrThrow({where:{id},select});
      const updated = await tx.user.update({where:{id},data:{name,email:data.email??existing.email,isActive:nextActive,updatedAt:new Date(Math.max(Date.now(),existing.updatedAt.getTime()+1)),...(roleChanged?{roles:{deleteMany:{},create:roles.map(role=>({role:{connect:{id:role.id}}}))}}:{})},select});
      if (roleChanged || emailChanged || statusChanged) await revokeUserSessions(tx,id,"ADMIN_ACCOUNT_CHANGED");
      await tx.auditLog.create({data:{userId:actorId,action:"UPDATE",entity:"User",entityId:id,details:{before:{name:existing.name,email:existing.email,isActive:existing.isActive,roles:existing.roles.map(r=>({id:r.role.id,code:r.role.code,name:r.role.name}))},after:{name:updated.name,email:updated.email,isActive:updated.isActive,roles:updated.roles.map(r=>r.role)},passwordChanged:false}}});
      return updated;
    });
  }

  async deleteUser(id: string, actorId: string) {
    return this.prisma.$transaction(async(tx)=>{
      const actor=await lockAdmin(tx,actorId,"admin.user.delete");
      const existing=await managedTarget(tx,actorId,id,actor);
      await protectOwner(tx,existing,false,[]);
      if(await tx.taskAssignment.count({where:{userId:id}}))throw new ApiError("Lepaskan penugasan task sebelum menghapus user. Anda dapat menonaktifkan user.",409);
      await tx.user.delete({where:{id}});
      await tx.auditLog.create({data:{userId:actorId,action:"DELETE",entity:"User",entityId:id,details:{name:existing.name,email:existing.email,roles:existing.roles.map(r=>({id:r.role.id,code:r.role.code,name:r.role.name}))}}});
      return {message:`User "${existing.name}" berhasil dihapus.`};
    });
  }

  async toggleUserStatus(id: string, actorId: string) {
    return this.prisma.$transaction(async(tx)=>{
      const actor=await lockAdmin(tx,actorId,"admin.user.update");
      const existing=await managedTarget(tx,actorId,id,actor);
      const newStatus=!existing.isActive;
      await protectOwner(tx,existing,newStatus,existing.roles.map(r=>r.role));
      const updated=await tx.user.update({where:{id},data:{isActive:newStatus,updatedAt:new Date(Math.max(Date.now(),existing.updatedAt.getTime()+1))},select:{id:true,name:true,email:true,isActive:true,updatedAt:true,roles:{select:{role:{select:{id:true,code:true,name:true}}}}}});
      await revokeUserSessions(tx,id,"ADMIN_ACCOUNT_CHANGED");
      await tx.auditLog.create({data:{userId:actorId,action:newStatus?"ACTIVATE":"DEACTIVATE",entity:"User",entityId:id,details:{previousStatus:existing.isActive,newStatus}}});
      return {message:`User "${updated.name}" berhasil ${newStatus?"diaktifkan":"dinonaktifkan"}.`,data:updated};
    });
  }

  // ==========================================
  // ROLE MANAGEMENT
  // ==========================================

  async getRoles(includeInactive = false) {
    return this.prisma.role.findMany({
      where: includeInactive
        ? {}
        : {
            isActive: true,
          },

      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        isSystem: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,

        _count: {
          select: {
            users: true,
            permissions: true,
          },
        },
      },

      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
  }

  async getRoleById(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        isSystem: true,
        isActive: true,
        permissions: {
          select: {
            scope: true,
            permission: {
              select: {
                id: true,
                code: true,
                module: true,
                action: true,
                description: true,
              },
            },
          },
          orderBy: {
            permission: {
              module: "asc",
            },
          },
        },
      },
    });

    if (!role) {
      throw new Error("Role tidak ditemukan.");
    }

    return role;
  }

  async updateRolePermissions(
    roleId: string,
    permissions: {
      permissionId: string;
      scope: AccessScope;
    }[],
    actorId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, actorId, "admin.permission.manage", true);
    const role = await tx.role.findUnique({
      where: { id: roleId },
      select: {
        id: true,
        code: true,
        name: true,
        isSystem: true,
      },
    });

    if (!role) {
      throw new ApiError("Role tidak ditemukan.", 404);
    }

    if (role.code === "OWNER") {
      throw new ApiError(
        "Permission role OWNER tidak dapat diubah secara manual.",
        400,
      );
    }

    const uniquePermissionIds = [
      ...new Set(permissions.map((item) => item.permissionId)),
    ];

    if (uniquePermissionIds.length !== permissions.length) {
      throw new ApiError("Permission tidak boleh duplikat.", 400);
    }

    const existingPermissions = await tx.permission.findMany({
      where: {
        id: {
          in: uniquePermissionIds,
        },
      },
      select: {
        id: true,
        code: true,
      },
    });

    if (existingPermissions.length !== uniquePermissionIds.length) {
      throw new ApiError("Satu atau lebih permission tidak valid.", 400);
    }

    const registry = PermissionRegistryLoader.load();

    const registryMap = new Map(
      registry.map((permission) => [permission.code, permission]),
    );

    const permissionCodeById = new Map(
      existingPermissions.map((permission) => [permission.id, permission.code]),
    );

    const defaultScopes: AccessScope[] = [
      AccessScope.OWN,
      AccessScope.TEAM,
      AccessScope.PROJECT,
      AccessScope.CLIENT,
      AccessScope.ALL,
    ];

    for (const item of permissions) {
      const permissionCode = permissionCodeById.get(item.permissionId);

      if (!permissionCode) {
        throw new ApiError("Permission tidak valid.", 400);
      }

      const definition = registryMap.get(permissionCode);

      const allowedScopes = definition?.allowedScopes ?? defaultScopes;

      if (!allowedScopes.includes(item.scope)) {
        throw new ApiError(
          `Scope "${item.scope}" tidak diizinkan untuk permission "${permissionCode}".`,
          400,
        );
      }
    }

    const before = await tx.rolePermission.findMany({
      where: {
        roleId,
      },
      select: {
        scope: true,
        permission: {
          select: {
            id: true,
            code: true,
          },
        },
      },
    });

      await tx.rolePermission.deleteMany({
        where: {
          roleId,
        },
      });

      if (permissions.length > 0) {
        await tx.rolePermission.createMany({
          data: permissions.map((item) => ({
            roleId,
            permissionId: item.permissionId,
            scope: item.scope,
          })),
        });
      }

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "UPDATE_ROLE_PERMISSIONS",
          entity: "Role",
          entityId: roleId,
          details: {
            roleCode: role.code,
            before: before.map((item) => ({
              permissionId: item.permission.id,
              permissionCode: item.permission.code,
              scope: item.scope,
            })),
            after: permissions,
          },
        },
      });
    });

    return this.getRoleById(roleId);
  }
  async createRole(data: CreateRoleDTO, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, actorId, "admin.role.create", true);
    const existing = await tx.role.findUnique({
      where: {
        code: data.code,
      },
    });

    if (existing) {
      throw new ApiError(
        `Role dengan code "${data.code}" sudah tersedia.`,
        409,
      );
    }

      const role = await tx.role.create({
        data: {
          code: data.code,
          name: data.name,
          description: data.description,
          isActive: data.isActive ?? true,
          isSystem: false,
        },
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          isSystem: true,
          isActive: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "CREATE",
          entity: "Role",
          entityId: role.id,
          details: {
            code: role.code,
            name: role.name,
            isActive: role.isActive,
          },
        },
      });

      return role;
    });
  }

  async updateRole(roleId: string, data: UpdateRoleDTO, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, actorId, "admin.role.update", true);
    const existing = await tx.role.findUnique({
      where: {
        id: roleId,
      },
    });

    if (!existing) {
      throw new ApiError("Role tidak ditemukan.", 404);
    }

    if (existing.code === "OWNER" && data.isActive === false) {
      throw new ApiError("Role OWNER tidak dapat dinonaktifkan.", 400);
    }

      const updated = await tx.role.update({
        where: {
          id: roleId,
        },
        data: {
          ...(data.name !== undefined && {
            name: data.name,
          }),
          ...(data.description !== undefined && {
            description: data.description,
          }),
          ...(data.isActive !== undefined && {
            isActive: data.isActive,
          }),
        },
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          isSystem: true,
          isActive: true,
          updatedAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "UPDATE",
          entity: "Role",
          entityId: roleId,
          details: {
            before: {
              name: existing.name,
              description: existing.description,
              isActive: existing.isActive,
            },
            after: {
              name: updated.name,
              description: updated.description,
              isActive: updated.isActive,
            },
          },
        },
      });

      return updated;
    });
  }

  async deleteRole(roleId: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, actorId, "admin.role.delete", true);
      const existing = await tx.role.findUnique({where:{id:roleId},include:{_count:{select:{users:true,permissions:true}}}});
      if (!existing) throw new ApiError("Role tidak ditemukan.",404);
      if (existing.isSystem || existing.code === "OWNER" || existing.code === "CLIENT") throw new ApiError("System role tidak dapat dihapus.",400);
      if (existing._count.users > 0) throw new ApiError("Role masih digunakan oleh user.",400);
      await tx.role.delete({where:{id:roleId}});
      await tx.auditLog.create({data:{userId:actorId,action:"DELETE",entity:"Role",entityId:roleId,details:{code:existing.code,name:existing.name,permissions:existing._count.permissions}}});
      return {message: `Role "${existing.name}" berhasil dihapus.`};
    });
  }

  // ==========================================
  // AUDIT LOG
  // ==========================================

  async getAuditLogs(filters: {
    entity?: string;
    entityId?: string;
    userId?: string;
    action?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const {
      entity,
      entityId,
      userId,
      action,
      search,
      page = 1,
      limit = 20,
    } = filters;

    const skip = (page - 1) * limit;

    const where: Prisma.AuditLogWhereInput = {
      ...(entity && { entity }),
      ...(entityId && { entityId }),
      ...(userId && { userId }),
      ...(action && { action }),
      ...(search && {
        OR: [
          {
            action: {
              contains: search,
            },
          },
          {
            entity: {
              contains: search,
            },
          },
          {
            entityId: {
              contains: search,
            },
          },
          {
            user: {
              is: {
                OR: [
                  {
                    name: {
                      contains: search,
                    },
                  },
                  {
                    email: {
                      contains: search,
                    },
                  },
                ],
              },
            },
          },
        ],
      }),
    };

    const [logs, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          createdAt: "desc",
        },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              roles: {
                select: {
                  role: {
                    select: {
                      id: true,
                      code: true,
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),

      this.prisma.auditLog.count({
        where,
      }),
    ]);

    return {
      data: logs,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
  // ==========================================
  // DASHBOARD & PERFORMANCE METRICS
  // ==========================================

  async getUserMetrics() {
    const [totalUsers, activeUsers] = await this.prisma.$transaction([
      this.prisma.user.count(),
      this.prisma.user.count({
        where: {
          isActive: true,
        },
      }),
    ]);

    const inactiveUsers = totalUsers - activeUsers;

    // TODO: Ganti dengan perhitungan dari Task / Project.
    const averageEfficiency = null;

    return {
      totalUsers,
      activeUsers,
      inactiveUsers,
      averageEfficiency,
    };
  }

  async getTeamPerformance(period: "7days" | "30days" | "3months" = "7days") {
    const days = period === "30days" ? 30 : period === "3months" ? 90 : 7;

    const dayMs = 24 * 60 * 60 * 1000;
    const offsetMs = 7 * 60 * 60 * 1000;

    // Kalender Asia/Jakarta.
    const today = Math.floor((Date.now() + offsetMs) / dayMs) * dayMs;

    const firstDay = today - (days - 1) * dayMs;

    const from = new Date(firstDay - offsetMs);
    const until = new Date(today + dayMs - offsetMs);

    const logs = await this.prisma.auditLog.findMany({
      where: {
        entity: "Task",
        action: {
          in: ["UPDATE", "MOVE", "CREATE"],
        },
        createdAt: {
          gte: from,
          lt: until,
        },
      },
      select: {
        action: true,
        details: true,
        createdAt: true,
      },
    });

    function asObject(value: unknown) {
      if (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
      ) {
        return value as Record<string, unknown>;
      }

      return {};
    }

    const counts = new Map<string, number>();

    for (const log of logs) {
      const details = asObject(log.details);

      const before = asObject(details.before);
      const after = asObject(details.after);

      const completed =
        (log.action === "UPDATE" &&
          before.status !== undefined &&
          before.status !== "COMPLETED" &&
          after.status === "COMPLETED") ||
        (log.action === "MOVE" &&
          details.fromStatus !== undefined &&
          details.fromStatus !== "COMPLETED" &&
          details.toStatus === "COMPLETED") ||
        (log.action === "CREATE" && details.status === "COMPLETED");

      if (!completed) continue;

      const key = new Date(log.createdAt.getTime() + offsetMs)
        .toISOString()
        .slice(0, 10);

      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const formatter = new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      timeZone: "UTC",
    });

    return Array.from({ length: days }, (_, index) => {
      const day = new Date(firstDay + index * dayMs);

      const key = day.toISOString().slice(0, 10);

      return {
        date: formatter.format(day),
        performance: counts.get(key) ?? 0,
      };
    });
  }

  // ==========================================
  // PRIVATE HELPERS
  // ==========================================

}
