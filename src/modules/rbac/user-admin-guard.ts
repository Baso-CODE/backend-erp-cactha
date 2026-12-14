import type { Prisma } from "@prisma/client";
import { ApiError } from "../../utils/api-error";
import { actorPolicy, assertDelegation, assertOtherUser, assertOwnerSurvives } from "./user-admin-policy";

const roleInclude = { permissions: { include: { permission: { select: { code: true } } } } } as const;
const userInclude = { roles: { include: { role: { include: roleInclude } } }, clientContact: { select: { id: true } } } as const;
export async function lockAdmin(tx: Prisma.TransactionClient, actorId: string, action: string, ownerOnly = false) {
  // Shared by every RBAC mutation in RbacService. Not a general database write lock.
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('catha.rbac.user-admin.v1')::bigint)`;
  const actor = await tx.user.findUnique({ where: { id: actorId }, include: userInclude });
  if (!actor?.isActive || actor.clientContact) throw new ApiError("Akun internal aktif diperlukan.", 403);
  return actorPolicy(actor.roles.map(r => r.role), action, ownerOnly);
}
export async function managedTarget(tx: Prisma.TransactionClient, actorId: string, id: string, actor: Awaited<ReturnType<typeof lockAdmin>>) {
  assertOtherUser(actorId,id);
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
  const target = await tx.user.findUnique({ where: { id }, include: userInclude });
  if (!target) throw new ApiError("User tidak ditemukan.", 404);
  assertDelegation(actor, target.roles.map(r => r.role), Boolean(target.clientContact));
  return target;
}
export async function activeRoles(tx: Prisma.TransactionClient, ids: string[], actor: Awaited<ReturnType<typeof lockAdmin>>) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 30 || ids.some(id => typeof id !== "string" || !id)) throw new ApiError("Pilih 1–30 role aktif.",400);
  const unique = [...new Set(ids)];
  const roles = await tx.role.findMany({ where: { id: { in: unique }, isActive: true }, include: roleInclude });
  if (roles.length !== unique.length) throw new ApiError("Satu atau lebih role tidak valid atau tidak aktif.",400);
  assertDelegation(actor, roles);
  return roles;
}
export async function protectOwner(tx: Prisma.TransactionClient, target: Awaited<ReturnType<typeof managedTarget>>, nextActive: boolean, nextRoles: {code:string;isActive:boolean}[]) {
  const was = target.isActive && target.roles.some(r => r.role.code === "OWNER" && r.role.isActive);
  if (!was || (nextActive && nextRoles.some(r=>r.code==="OWNER"&&r.isActive))) return;
  const other = await tx.user.count({where:{id:{not:target.id},isActive:true,clientContact:{is:null},roles:{some:{role:{code:"OWNER",isActive:true}},none:{role:{code:"CLIENT"}}}}});
  assertOwnerSurvives(was,false,other);
}
export async function revokeUserSessions(tx: Prisma.TransactionClient, userId: string, reason: string) {
  await tx.authSession.updateMany({where:{userId,revokedAt:null},data:{revokedAt:new Date(),revokeReason:reason}});
}
