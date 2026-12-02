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
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/session";
import { assignmentIdSchema, validateAssignmentIds } from "@/lib/auth/user-admin";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, getClientIp, parseOrThrow, readJson, withApi } from "@/lib/http";

const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,64}$/, "Tên đăng nhập 3–64 ký tự: chữ thường, số, dấu . _ -"),
  email: z.string().trim().toLowerCase().email("Email không hợp lệ.").max(255),
  fullName: z.string().trim().min(2, "Họ tên tối thiểu 2 ký tự.").max(200),
  phone: z.string().trim().max(32).optional().nullable(),
  /** Temporary password: the user must change it at first login. */
  password: z.string().min(1, "Vui lòng nhập mật khẩu tạm.").max(128),
  assignments: z.array(assignmentIdSchema).min(1, "Cần gán ít nhất 1 vai trò & phòng ban."),
});

async function handleGET() {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const [userList, roleList, deptList, permList, rolePermRows, assignmentRows, overrideRows] = await Promise.all([
    db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        lockedUntil: users.lockedUntil,
        lastLoginAt: users.lastLoginAt,
        version: users.version,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(asc(users.username))
      .limit(1000),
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
      for (const pid of rolePermMap.get(a.roleId) ?? []) inheritedPermIds.add(pid);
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

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(createUserSchema, await readJson(req));
  const policyError = validatePasswordPolicy(data.password, data.username);
  if (policyError) throw new DomainError(policyError, "WEAK_PASSWORD", 400);
  const assignments = await validateAssignmentIds(data.assignments);

  const [dup] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, data.username))
    .limit(1);
  if (dup) throw new DomainError("Tên đăng nhập đã tồn tại.", "DUPLICATE_USERNAME", 409);

  const passwordHash = await hashPassword(data.password);
  const created = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        username: data.username,
        email: data.email,
        fullName: data.fullName,
        phone: data.phone || null,
        passwordHash,
        isActive: true,
        mustChangePassword: true,
      })
      .returning({ id: users.id, username: users.username, fullName: users.fullName });
    if (!u) throw new Error("Failed to create user");
    await tx.insert(userRoles).values(assignments.map((a) => ({ ...a, userId: u.id })));
    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "USER_CREATE",
      entityType: "USER",
      entityId: u.id,
      afterJson: { username: u.username, fullName: u.fullName, assignments },
      ipAddress: getClientIp(req),
    });
    return u;
  });

  return NextResponse.json({ user: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
