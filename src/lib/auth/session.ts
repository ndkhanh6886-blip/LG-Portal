import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { and, eq, gt, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  departments,
  permissions,
  rolePermissions,
  roles,
  userPermissionOverrides,
  userRoles,
  userSessions,
  users,
} from "@/db/schema";
import { env } from "@/lib/env";
import { resolveEffectivePermissions } from "./effective-permissions";

export const SESSION_COOKIE_NAME = "lg_erp_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface AuthRoleAssignment {
  roleCode: string;
  roleName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  isPrimary: boolean;
}

export interface AuthenticatedUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  roles: AuthRoleAssignment[];
  /** Union of all permissions across concurrent appointments (kiêm nhiệm) */
  permissions: Set<string>;
  departmentIds: Set<string>;
  departmentCodes: Set<string>;
  isAdmin: boolean;
  /** True after bootstrap / admin reset: every business API is blocked until the password is changed. */
  mustChangePassword: boolean;
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHmac("sha256", env.SESSION_SECRET).update(rawToken).digest("hex");
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Pre-computed bcrypt hash used to equalise login timing when the username does not exist. */
const DUMMY_HASH = "$2b$12$w7k/3q9MsxqpEhPJ2sAud.44gS6qIc4ml5h1C5Ea4ce3PynWTM4wi";
export async function burnPasswordCheck(plain: string): Promise<void> {
  await bcrypt.compare(plain, DUMMY_HASH).catch(() => false);
}

/**
 * Password policy: >= 10 chars, at least one letter and one digit, not containing the username.
 * Returns an error message or null when valid.
 */
export function validatePasswordPolicy(password: string, username?: string): string | null {
  if (password.length < 10) return "Mật khẩu phải có tối thiểu 10 ký tự.";
  if (password.length > 128) return "Mật khẩu tối đa 128 ký tự.";
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return "Mật khẩu phải chứa cả chữ cái và chữ số.";
  }
  if (username && password.toLowerCase().includes(username.toLowerCase())) {
    return "Mật khẩu không được chứa tên đăng nhập.";
  }
  return null;
}

/** Revokes every active session of a user (optionally keeping the current one). */
export async function revokeAllSessionsForUser(userId: string, exceptRawToken?: string): Promise<void> {
  const conditions = [eq(userSessions.userId, userId), isNull(userSessions.revokedAt)];
  if (exceptRawToken) {
    conditions.push(ne(userSessions.tokenHash, hashSessionToken(exceptRawToken)));
  }
  await db.update(userSessions).set({ revokedAt: new Date() }).where(and(...conditions));
}

export async function createSession(params: {
  userId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(userSessions).values({
    userId: params.userId,
    tokenHash,
    expiresAt,
    ipAddress: params.ipAddress ?? null,
    userAgent: params.userAgent ?? null,
  });

  return { rawToken, expiresAt };
}

export async function revokeSessionByRawToken(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await db
    .update(userSessions)
    .set({ revokedAt: new Date() })
    .where(eq(userSessions.tokenHash, tokenHash));
}

export async function loadAuthenticatedUserById(
  userId: string
): Promise<AuthenticatedUser | null> {
  const [userRow] = await db
    .select({
      id: users.id,
      username: users.username,
      email: users.email,
      fullName: users.fullName,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!userRow || !userRow.isActive) return null;

  const assignments = await db
    .select({
      roleId: roles.id,
      roleCode: roles.code,
      roleName: roles.name,
      departmentId: departments.id,
      departmentCode: departments.code,
      departmentName: departments.name,
      isPrimary: userRoles.isPrimary,
    })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(departments, eq(userRoles.departmentId, departments.id))
    .where(eq(userRoles.userId, userRow.id));

  const permRows =
    assignments.length === 0
      ? []
      : await db
          .select({ code: permissions.code })
          .from(rolePermissions)
          .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
          .innerJoin(userRoles, eq(userRoles.roleId, rolePermissions.roleId))
          .where(eq(userRoles.userId, userRow.id));

  const overrideRows = await db
    .select({ code: permissions.code, effect: userPermissionOverrides.effect })
    .from(userPermissionOverrides)
    .innerJoin(permissions, eq(userPermissionOverrides.permissionId, permissions.id))
    .where(eq(userPermissionOverrides.userId, userRow.id));

  const permissionSet = resolveEffectivePermissions(
    permRows.map((p) => p.code),
    overrideRows
  );
  const departmentIds = new Set<string>(assignments.map((a) => a.departmentId));
  const departmentCodes = new Set<string>(assignments.map((a) => a.departmentCode));
  const isAdmin = assignments.some((a) => a.roleCode === "ADMIN");

  return {
    id: userRow.id,
    username: userRow.username,
    email: userRow.email,
    fullName: userRow.fullName,
    roles: assignments.map((a) => ({
      roleCode: a.roleCode,
      roleName: a.roleName,
      departmentId: a.departmentId,
      departmentCode: a.departmentCode,
      departmentName: a.departmentName,
      isPrimary: a.isPrimary,
    })),
    permissions: permissionSet,
    departmentIds,
    departmentCodes,
    isAdmin,
    mustChangePassword: userRow.mustChangePassword,
  };
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const [session] = await db
    .select({ userId: userSessions.userId })
    .from(userSessions)
    .where(
      and(
        eq(userSessions.tokenHash, tokenHash),
        isNull(userSessions.revokedAt),
        gt(userSessions.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!session) return null;
  return loadAuthenticatedUserById(session.userId);
}
