import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import {
  SESSION_COOKIE_NAME,
  hashPassword,
  revokeAllSessionsForUser,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";
import { checkRateLimit } from "@/lib/rate-limit";
import { DomainError, getClientIp, parseOrThrow, readJson, withApi } from "@/lib/http";

const schema = z.object({
  currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại.").max(256),
  newPassword: z.string().min(1, "Vui lòng nhập mật khẩu mới.").max(128),
});

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth(undefined, { allowPendingPasswordChange: true });
  if ("errorResponse" in auth) return auth.errorResponse;

  const rl = checkRateLimit(`pwchange:${auth.user.id}`, 5, 10 * 60 * 1000);
  if (!rl.allowed) {
    throw new DomainError(`Thử đổi mật khẩu quá nhiều lần. Thử lại sau ${rl.retryAfterSec}s.`, "RATE_LIMITED", 429);
  }

  const data = parseOrThrow(schema, await readJson(req));
  const [row] = await db.select().from(users).where(eq(users.id, auth.user.id)).limit(1);
  if (!row) throw new DomainError("Không tìm thấy tài khoản.", "NOT_FOUND", 404);

  if (!(await verifyPassword(data.currentPassword, row.passwordHash))) {
    throw new DomainError("Mật khẩu hiện tại không đúng.", "INVALID_CURRENT_PASSWORD", 400);
  }
  const policyError = validatePasswordPolicy(data.newPassword, row.username);
  if (policyError) throw new DomainError(policyError, "WEAK_PASSWORD", 400);
  if (await verifyPassword(data.newPassword, row.passwordHash)) {
    throw new DomainError("Mật khẩu mới phải khác mật khẩu hiện tại.", "PASSWORD_REUSED", 400);
  }

  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(data.newPassword),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      updatedAt: new Date(),
      version: row.version + 1,
    })
    .where(eq(users.id, row.id));

  // Sign out every other device; keep the current session alive.
  const cookieStore = await cookies();
  await revokeAllSessionsForUser(row.id, cookieStore.get(SESSION_COOKIE_NAME)?.value);

  await writeAuditLog(db, {
    actorId: row.id,
    action: "PASSWORD_CHANGED",
    entityType: "USER",
    entityId: row.id,
    ipAddress: getClientIp(req),
  });

  return NextResponse.json({ ok: true });
}

export const POST = withApi(handlePOST);
