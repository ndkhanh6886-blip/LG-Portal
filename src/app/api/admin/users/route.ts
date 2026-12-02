import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  departments,
  permissions,
  rolePermissions,
  roles,
  userPermissionOverrides,
  userRoles,
  users,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { hashPassword } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/, "Tên đăng nhập không chứa khoảng trắng/ký tự đặc biệt."),
  email: z.string().trim().email("Email không hợp lệ."),
  fullName: z.string().trim().min(2, "Họ tên là bắt buộc."),
  phone: z.string().trim().optional().nullable(),
  password: z.string().min(8, "Mật khẩu phải có ít nhất 8 ký tự."),
  assignments: z
    .array(
      z.object({
        roleId: z.string().uuid(),
        departmentId: z.string().uuid(),
        isPrimary: z.boolean().default(false),
      })
    )
    .min(1, "Cần gán ít nhất 1 vai trò & phòng ban."),
});

export async function GET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  if (!auth.user.isAdmin && !auth.user.permissions.has("admin.users.manage")) {
    return NextResponse.json(
      { error: "Chỉ Quản trị hệ thống / BGĐ mới có quyền quản lý nhân sự & phân quyền." },
      { status: 403 }
    );
  }

  const [userList, roleList, deptList, permList, rolePermRows, assignmentRows, overrideRows] =
    await Promise.all([
      db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          fullName: users.fullName,
          phone: users.phone,
          isActive: users.isActive,
          lastLoginAt: users.lastLoginAt,
          version: users.version,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(asc(users.username)),
      db.select().from(roles).orderBy(asc(roles.code)),
      db.select().from(departments).orderBy(asc(departments.code)),
      db.select().from(permissions).orderBy(asc(permissions.module), asc(permissions.code)),
      db.select().from(rolePermissions),
      db
        .select({
          id: userRoles.id,
          userId: userRoles.userId,
          roleId: userRoles.roleId,
          roleCode: roles.code,
          roleName: roles.name,
          departmentId: userRoles.departmentId,
          departmentCode: departments.code,
          departmentName: departments.name,
          isPrimary: userRoles.isPrimary,
        })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .innerJoin(departments, eq(userRoles.departmentId, departments.id)),
      db
        .select({
          userId: userPermissionOverrides.userId,
          permissionId: userPermissionOverrides.permissionId,
          effect: userPermissionOverrides.effect,
        })
        .from(userPermissionOverrides),
    ]);

  const rolePermMap = new Map<string, string[]>();
  for (const rp of rolePermRows) {
    const arr = rolePermMap.get(rp.roleId) ?? [];
    arr.push(rp.permissionId);
    rolePermMap.set(rp.roleId, arr);
  }

  const assignByUser = new Map<string, typeof assignmentRows>();
  for (const a of assignmentRows) {
    const arr = assignByUser.get(a.userId) ?? [];
    arr.push(a);
    assignByUser.set(a.userId, arr);
  }

  const ovByUser = new Map<string, Record<string, "GRANT" | "DENY">>();
  for (const ov of overrideRows) {
    const rec = ovByUser.get(ov.userId) ?? {};
    rec[ov.permissionId] = ov.effect as "GRANT" | "DENY";
    ovByUser.set(ov.userId, rec);
  }

  const items = userList.map((u) => {
    const uAssign = assignByUser.get(u.id) ?? [];
    const inheritedPermIds = new Set<string>();
    for (const a of uAssign) {
      for (const pid of rolePermMap.get(a.roleId) ?? []) {
        inheritedPermIds.add(pid);
      }
    }
    return {
      ...u,
      assignments: uAssign,
      inheritedPermissionIds: Array.from(inheritedPermIds),
      overrides: ovByUser.get(u.id) ?? {},
    };
  });

  return NextResponse.json({
    users: items,
    roles: roleList,
    departments: deptList,
    permissions: permList,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  if (!auth.user.isAdmin && !auth.user.permissions.has("admin.users.manage")) {
    return NextResponse.json({ error: "Không có quyền tạo tài khoản nhân sự." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu tài khoản không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const passwordHash = await hashPassword(data.password);

  try {
    const created = await db.transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({
          username: data.username.toLowerCase(),
          email: data.email.toLowerCase(),
          fullName: data.fullName,
          phone: data.phone || null,
          passwordHash,
          isActive: true,
        })
        .returning({ id: users.id, username: users.username, fullName: users.fullName });

      if (!u) throw new Error("Failed to create user");

      await tx.insert(userRoles).values(
        data.assignments.map((a, idx) => ({
          userId: u.id,
          roleId: a.roleId,
          departmentId: a.departmentId,
          isPrimary: idx === 0 ? true : a.isPrimary,
        }))
      );

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "USER_CREATE",
        entityType: "USER",
        entityId: u.id,
        afterJson: { username: u.username, fullName: u.fullName, roleCount: data.assignments.length },
      });

      return u;
    });

    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("duplicate") || msg.includes("unique")) {
      return NextResponse.json(
        { error: "Tên đăng nhập hoặc Email đã tồn tại trong hệ thống." },
        { status: 409 }
      );
    }
    throw err;
  }
}
