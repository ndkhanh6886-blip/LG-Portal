import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { departments, roles, userRoles, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/session";
import { resolveAssignments, roleAssignmentSchema } from "@/lib/auth/user-admin";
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
  temporaryPassword: z.string().min(1).max(128),
  roles: z.array(roleAssignmentSchema).min(1, "Phải gán ít nhất 1 vai trò."),
});

async function handleGET() {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const rows = await db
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
    })
    .from(users)
    .orderBy(asc(users.username))
    .limit(1000);

  const assignments = await db
    .select({
      userId: userRoles.userId,
      roleCode: roles.code,
      roleName: roles.name,
      departmentCode: departments.code,
      departmentName: departments.name,
      isPrimary: userRoles.isPrimary,
    })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(departments, eq(userRoles.departmentId, departments.id));

  const byUser = new Map<string, typeof assignments>();
  for (const a of assignments) {
    const arr = byUser.get(a.userId) ?? [];
    arr.push(a);
    byUser.set(a.userId, arr);
  }
  return NextResponse.json({ items: rows.map((u) => ({ ...u, roles: byUser.get(u.id) ?? [] })) });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(createUserSchema, await readJson(req));
  const policyError = validatePasswordPolicy(data.temporaryPassword, data.username);
  if (policyError) throw new DomainError(policyError, "WEAK_PASSWORD", 400);
  const assignments = await resolveAssignments(data.roles);
  const passwordHash = await hashPassword(data.temporaryPassword);

  const created = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        username: data.username,
        email: data.email,
        fullName: data.fullName,
        phone: data.phone ?? null,
        passwordHash,
        mustChangePassword: true,
      })
      .returning({ id: users.id, username: users.username });
    if (!u) throw new Error("Failed to create user");
    await tx.insert(userRoles).values(assignments.map((a) => ({ ...a, userId: u.id })));
    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "USER_CREATE",
      entityType: "USER",
      entityId: u.id,
      afterJson: { username: u.username, roles: data.roles },
      ipAddress: getClientIp(req),
    });
    return u;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
