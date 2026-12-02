import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { roles, userRoles, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { hashPassword, revokeAllSessionsForUser, validatePasswordPolicy } from "@/lib/auth/session";
import { resolveAssignments, roleAssignmentSchema } from "@/lib/auth/user-admin";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, getClientIp, parseOrThrow, readJson, withApi } from "@/lib/http";

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_active"), version: z.number().int().min(1), isActive: z.boolean() }),
  z.object({
    action: z.literal("reset_password"),
    version: z.number().int().min(1),
    temporaryPassword: z.string().min(1).max(128),
  }),
  z.object({ action: z.literal("unlock"), version: z.number().int().min(1) }),
  z.object({
    action: z.literal("set_roles"),
    version: z.number().int().min(1),
    roles: z.array(roleAssignmentSchema).min(1, "Phải gán ít nhất 1 vai trò."),
  }),
  z.object({
    action: z.literal("update_profile"),
    version: z.number().int().min(1),
    fullName: z.string().trim().min(2).max(200),
    email: z.string().trim().toLowerCase().email().max(255),
    phone: z.string().trim().max(32).optional().nullable(),
  }),
]);

async function handlePATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "tài khoản");
  const data = parseOrThrow(patchSchema, await readJson(req));
  const ip = getClientIp(req);

  const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!target) throw new DomainError("Không tìm thấy tài khoản.", "NOT_FOUND", 404);

  const isSelf = target.id === auth.user.id;
  if (isSelf && data.action === "set_active" && !data.isActive) {
    throw new DomainError("Không thể tự vô hiệu hóa tài khoản của chính mình.", "SELF_LOCKOUT", 400);
  }

  let patch: Record<string, unknown> = {};
  if (data.action === "set_active") patch = { isActive: data.isActive };
  if (data.action === "unlock") patch = { failedLoginCount: 0, lockedUntil: null };
  if (data.action === "update_profile") {
    patch = { fullName: data.fullName, email: data.email, phone: data.phone ?? null };
  }
  if (data.action === "reset_password") {
    const policyError = validatePasswordPolicy(data.temporaryPassword, target.username);
    if (policyError) throw new DomainError(policyError, "WEAK_PASSWORD", 400);
    patch = {
      passwordHash: await hashPassword(data.temporaryPassword),
      mustChangePassword: true,
      failedLoginCount: 0,
      lockedUntil: null,
    };
  }
  const assignments = data.action === "set_roles" ? await resolveAssignments(data.roles) : [];

  const result = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(users)
      .set({ ...patch, updatedAt: new Date(), version: sql`${users.version} + 1` })
      .where(and(eq(users.id, id), eq(users.version, data.version)))
      .returning({ id: users.id, version: users.version, isActive: users.isActive });
    if (!u) {
      throw new DomainError("Tài khoản vừa bị thay đổi (409 Conflict). Vui lòng tải lại.", "VERSION_CONFLICT", 409);
    }

    if (data.action === "set_roles") {
      if (isSelf && auth.user.isAdmin) {
        const [adminRole] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, "ADMIN")).limit(1);
        if (adminRole && !assignments.some((a) => a.roleId === adminRole.id)) {
          throw new DomainError("Không thể tự gỡ vai trò ADMIN của chính mình.", "SELF_LOCKOUT", 400);
        }
      }
      await tx.delete(userRoles).where(eq(userRoles.userId, id));
      await tx.insert(userRoles).values(assignments.map((a) => ({ ...a, userId: id })));
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: `USER_${data.action.toUpperCase()}`,
      entityType: "USER",
      entityId: id,
      afterJson:
        data.action === "set_roles"
          ? { roles: data.roles }
          : data.action === "set_active"
            ? { isActive: data.isActive }
            : data.action === "update_profile"
              ? { fullName: data.fullName, email: data.email }
              : { action: data.action },
      ipAddress: ip,
    });
    return u;
  });

  // Deactivation / password reset must take effect immediately on every device.
  if (data.action === "reset_password" || (data.action === "set_active" && !data.isActive)) {
    await revokeAllSessionsForUser(id);
  }

  return NextResponse.json({ item: result });
}

export const PATCH = withApi(handlePATCH);
