import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { userPermissionOverrides, userRoles, users, userSessions } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { hashPassword } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";

const patchUserSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("toggle_active"),
    isActive: z.boolean(),
  }),
  z.object({
    mode: z.literal("reset_password"),
    newPassword: z.string().min(8, "Mật khẩu mới phải có ít nhất 8 ký tự."),
  }),
  z.object({
    mode: z.literal("set_roles"),
    assignments: z
      .array(
        z.object({
          roleId: z.string().uuid(),
          departmentId: z.string().uuid(),
          isPrimary: z.boolean().default(false),
        })
      )
      .min(1, "Nhân sự cần có ít nhất 1 vai trò."),
  }),
  z.object({
    mode: z.literal("set_permission_overrides"),
    overrides: z.array(
      z.object({
        permissionId: z.string().uuid(),
        effect: z.enum(["GRANT", "DENY"]),
      })
    ),
  }),
]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  if (!auth.user.isAdmin && !auth.user.permissions.has("admin.users.manage")) {
    return NextResponse.json(
      { error: "Chỉ Quản trị hệ thống / BGĐ mới có quyền cập nhật nhân sự & phân quyền." },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Yêu cầu cập nhật không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;

  if (data.mode === "toggle_active") {
    if (id === auth.user.id && !data.isActive) {
      return NextResponse.json({ error: "Không thể tự khóa tài khoản của chính mình." }, { status: 400 });
    }
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ isActive: data.isActive, updatedAt: new Date(), version: sql`${users.version} + 1` })
        .where(eq(users.id, id));
      if (!data.isActive) {
        await tx
          .update(userSessions)
          .set({ revokedAt: new Date() })
          .where(eq(userSessions.userId, id));
      }
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: data.isActive ? "USER_UNLOCK" : "USER_LOCK",
        entityType: "USER",
        entityId: id,
        afterJson: { isActive: data.isActive },
      });
    });
    return NextResponse.json({ ok: true });
  }

  if (data.mode === "reset_password") {
    const hash = await hashPassword(data.newPassword);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash: hash, updatedAt: new Date(), version: sql`${users.version} + 1` })
        .where(eq(users.id, id));
      await tx
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(eq(userSessions.userId, id));
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "USER_RESET_PASSWORD",
        entityType: "USER",
        entityId: id,
      });
    });
    return NextResponse.json({ ok: true });
  }

  if (data.mode === "set_roles") {
    await db.transaction(async (tx) => {
      await tx.delete(userRoles).where(eq(userRoles.userId, id));
      await tx.insert(userRoles).values(
        data.assignments.map((a, idx) => ({
          userId: id,
          roleId: a.roleId,
          departmentId: a.departmentId,
          isPrimary: idx === 0 ? true : a.isPrimary,
        }))
      );
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "USER_ROLES_UPDATE",
        entityType: "USER",
        entityId: id,
        afterJson: { assignments: data.assignments },
      });
    });
    return NextResponse.json({ ok: true });
  }

  // set_permission_overrides
  await db.transaction(async (tx) => {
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
    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "USER_PERMISSION_OVERRIDES_UPDATE",
      entityType: "USER",
      entityId: id,
      afterJson: { count: data.overrides.length },
    });
  });

  return NextResponse.json({ ok: true });
}
