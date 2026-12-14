import { ApiError } from "../../utils/api-error";

export type Grant = { permissionId: string; scope: string; permission: { code: string } };
export type ManagedRole = { code: string; isActive: boolean; permissions: Grant[] };
export type ActorPolicy = { owner: boolean; grants: Grant[] };
const privileged = new Set([
  "admin.user.create", "admin.user.update", "admin.user.delete",
  "admin.role.create", "admin.role.update", "admin.role.delete", "admin.permission.manage",
]);
export function actorPolicy(roles: ManagedRole[], action: string, ownerOnly = false): ActorPolicy {
  const active = roles.filter(r => r.isActive);
  const owner = active.some(r => r.code === "OWNER");
  const grants = active.flatMap(r => r.permissions);
  if (roles.some(r => r.code === "CLIENT") || !grants.some(g => g.permission.code === action && g.scope === "ALL") || (ownerOnly && !owner)) {
    throw new ApiError("Aksi administrasi membutuhkan permission ALL yang sesuai.", 403);
  }
  return { owner, grants };
}
export function assertDelegation(actor: ActorPolicy, roles: ManagedRole[], clientLinked = false) {
  if (clientLinked || roles.some(r => r.code === "CLIENT")) throw new ApiError("Kelola akun CLIENT melalui Client Portal Management.", 403);
  if (actor.owner) return;
  if (roles.some(r => r.code === "OWNER" || r.code === "ADMIN" || r.permissions.some(g => privileged.has(g.permission.code)))) {
    throw new ApiError("Hanya Owner yang dapat mengelola akun atau role administratif.", 403);
  }
  for (const role of roles) for (const grant of role.permissions) {
    if (!actor.grants.some(g => g.permissionId === grant.permissionId && (g.scope === "ALL" || g.scope === grant.scope))) {
      throw new ApiError("Role berada di luar cakupan permission Anda.", 403);
    }
  }
}
export function assertOtherUser(actorId: string, targetId: string) {
  if (actorId === targetId) throw new ApiError("Perubahan akun sendiri tidak tersedia melalui User Management.", 403);
}
export function assertOwnerSurvives(wasActiveOwner: boolean, remainsActiveOwner: boolean, otherActiveOwners: number) {
  if (wasActiveOwner && !remainsActiveOwner && otherActiveOwners < 1) throw new ApiError("Minimal satu Owner aktif wajib dipertahankan.", 409);
}
export function assertExpectedVersion(expected: string | undefined, actual: Date) {
  if (expected !== undefined && (typeof expected !== "string" || !Number.isFinite(Date.parse(expected)) || new Date(expected).toISOString() !== actual.toISOString())) {
    throw new ApiError("Data user telah berubah. Muat ulang sebelum menyimpan.", 409);
  }
}
export function sameRoleIds(a: string[], b: string[]) { const aa=[...a].sort(), bb=[...b].sort(); return aa.length === bb.length && aa.every((v,i) => v === bb[i]); }
