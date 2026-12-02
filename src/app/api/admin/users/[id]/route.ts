import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { permissions, roles, userPermissionOverrides, userRoles, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { hashPassword, revokeAllSessionsForUser, validatePasswordPolicy } from "@/lib/auth/session";
import { assignmentIdSchema, validateAssignmentIds } from "@/lib/auth/user-admin";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, getClientIp, parseOrThrow, readJson, withApi } from "@/lib/http";

const version = z.number().int().min(1);

const patchUserSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("toggle_active"), version, isActive: z.boolean() }),
  z.object({
    mode: z.literal("reset_password"),
    version,
    newPassword: z.string().min(1, "Vui lòng nhập mật khẩu tạm.").max(128),
  }),
  z.object({ mode: z.literal("unlock"), version }),
  z.object({
    mode: z.literal("update_profile"),
    version,
    fullName: z.string().trim().min(2).max(200),
    email: z.string().trim().toLowerCase().email().max(255),
    phone: z.string().trim().max(32).optional().nullable(),
  }),
  z.object({
    mode: z.literal("set_roles"),
    version,
    assignments: z.array(assignmentIdSchema).min(1, "Nhân sự cần có ít nhất 1 vai trò."),
  }),
  z.object({
    mode: z.literal("set_permission_overrides"),
    version,
    overrides: z
      .array(z.object({ permissionId: z.string().uuid(), effect: z.enum(["GRANT", "DENY"]) }))
      .max(1000),
  }),
]);

/**
 * Account administration. Every change is optimistic-locked on `users.version`; deactivation and
 * password resets revoke all sessions immediately; an admin cannot lock themselves out.
 */
async function handlePATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "tài khoản");
  const data = parseOrThrow(patchUserSchema, await readJson(req));
  const ip = getClientIp(req);

  const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!target) throw new DomainError("Không tìm thấy tài khoản.", "NOT_FOUND", 404);
  const isSelf = target.id === auth.user.id;

  if (isSelf && data.mode === "toggle_active" && !data.isActive) {
    throw new DomainError("Không thể tự khóa tài khoản của chính mình.", "SELF_LOCKOUT", 400);
  }

  let patch: Record<string, unknown> = {};
  if (data.mode === "toggle_active") patch = { isActive: data.isActive };
  if (data.mode === "unlock") patch = { failedLoginCount: 0, lockedUntil: null };
  if (data.mode === "update_profile") {
    patch = { fullName: data.fullName, email: data.email, phone: data.phone || null };
  }
  if (data.mode === "reset_password") {
    const policyError = validatePasswordPolicy(data.newPassword, target.username);
    if (policyError) throw new DomainError(policyError, "WEAK_PASSWORD", 400);
    patch = {
      passwordHash: await hashPassword(data.newPassword),
      mustChangePassword: true,
      failedLoginCount: 0,
      lockedUntil: null,
    };
  }
  const assignments = data.mode === "set_roles" ? await validateAssignmentIds(data.assignments) : [];

  let overridePerms: Array<{ id: string; code: string }> = [];
  if (data.mode === "set_permission_overrides" && data.overrides.length > 0) {
    const ids = [...new Set(data.overrides.map((o) => o.permissionId))];
    overridePerms = await db
      .select({ id: permissions.id, code: permissions.code })
      .from(permissions)
      .where(inArray(permissions.id, ids));
    if (overridePerms.length !== ids.length) {
      throw new DomainError("Có quyền không tồn tại trong danh sách.", "UNKNOWN_PERMISSION", 400);
    }
    if (isSelf) {
      const codeById = new Map(overridePerms.map((p) => [p.id, p.code]));
      if (data.overrides.some((o) => o.effect === "DENY" && codeById.get(o.permissionId) === "admin.users.manage")) {
        throw new DomainError("Không thể tự chặn quyền quản trị tài khoản của chính mình.", "SELF_LOCKOUT", 400);
      }
    }
  }

  const result = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(users)
      .set({ ...patch, updatedAt: new Date(), version: sql`${users.version} + 1` })
      .where(and(eq(users.id, id), eq(users.version, data.version)))
      .returning({ id: users.id, version: users.version, isActive: users.isActive });
    if (!u) {
      throw new DomainError("Tài khoản vừa bị thay đổi (409 Conflict). Vui lòng tải lại.", "VERSION_CONFLICT", 409);
    }

    if (data.mode === "set_roles") {
      if (isSelf && auth.user.isAdmin) {
        const [adminRole] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, "ADMIN")).limit(1);
        if (adminRole && !assignments.some((a) => a.roleId === adminRole.id)) {
          throw new DomainError("Không thể tự gỡ vai trò ADMIN của chính mình.", "SELF_LOCKOUT", 400);
        }
      }
      await tx.delete(userRoles).where(eq(userRoles.userId, id));
      await tx.insert(userRoles).values(assignments.map((a) => ({ ...a, userId: id })));
    }

    if (data.mode === "set_permission_overrides") {
      await tx.delete(userPermissionOverrides).where(eq(userPermissionOverrides.userId, id));
      if (data.overrides.length > 0) {
        await tx.insert(userPermissionOverrides).values(
          data.overrides.map((ov) => ({
            userId: id,
            permissionId: ov.permissionId,
            effect: ov.effect,
            updatedBy: auth.user.id,
            updatedAt: new Date(),
          }))
        );
      }
    }

    const action =
      data.mode === "toggle_active"
        ? data.isActive
          ? "USER_ACTIVATE"
          : "USER_DEACTIVATE"
        : `USER_${data.mode.toUpperCase()}`;
    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action,
      entityType: "USER",
      entityId: id,
      afterJson:
        data.mode === "set_roles"
          ? { assignments }
          : data.mode === "set_permission_overrides"
            ? {
                overrides: data.overrides.map((o) => ({
                  permission: overridePerms.find((p) => p.id === o.permissionId)?.code ?? o.permissionId,
                  effect: o.effect,
                })),
              }
            : data.mode === "toggle_active"
              ? { isActive: data.isActive }
              : data.mode === "update_profile"
                ? { fullName: data.fullName, email: data.email }
                : { mode: data.mode },
      ipAddress: ip,
    });
    return u;
  });

  // Deactivation / password reset must take effect immediately on every device.
  if (data.mode === "reset_password" || (data.mode === "toggle_active" && !data.isActive)) {
    await revokeAllSessionsForUser(id);
  }

  return NextResponse.json({ item: result });
}

export const PATCH = withApi(handlePATCH);
