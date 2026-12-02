import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sql, eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  SESSION_COOKIE_NAME,
  burnPasswordCheck,
  createSession,
  loadAuthenticatedUserById,
  verifyPassword,
} from "@/lib/auth/session";
import { checkRateLimit, resetRateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/lib/audit";
import { getClientIp, logEvent, withApi } from "@/lib/http";

const loginSchema = z.object({
  username: z.string().trim().min(1, "Vui lòng nhập tên đăng nhập.").max(64),
  password: z.string().min(1, "Vui lòng nhập mật khẩu.").max(256),
});

const MAX_FAILED_BEFORE_LOCK = 5;
const LOCK_MINUTES = 15;
const GENERIC_FAIL = "Tên đăng nhập hoặc mật khẩu không chính xác.";

async function handlePOST(req: NextRequest) {
  const ip = getClientIp(req);
  // Generous per-IP cap: a whole office shares one NAT address. Per-username limits + DB lockout
  // are the brute-force controls.
  const ipLimit = checkRateLimit(`login:ip:${ip}`, 100, 5 * 60 * 1000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: `Quá nhiều lần đăng nhập. Vui lòng thử lại sau ${ipLimit.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSec) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu yêu cầu không hợp lệ." }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." },
      { status: 400 }
    );
  }

  const normalizedUsername = parsed.data.username.toLowerCase();
  // Per-username throttle (independent of IP) so rotating IPs cannot brute force one account.
  const userLimit = checkRateLimit(`login:user:${normalizedUsername}`, 10, 5 * 60 * 1000);
  if (!userLimit.allowed) {
    return NextResponse.json(
      { error: `Quá nhiều lần đăng nhập cho tài khoản này. Thử lại sau ${userLimit.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(userLimit.retryAfterSec) } }
    );
  }

  let userRow;
  try {
    const rows = await db
      .select()
      .from(users)
      .where(sql`LOWER(TRIM(${users.username})) = ${normalizedUsername}`)
      .limit(1);
    userRow = rows[0];
  } catch (err) {
    logEvent("error", "auth.login.db_error", { message: (err as Error).message });
    return NextResponse.json(
      { error: "Hệ thống tạm thời không kết nối được cơ sở dữ liệu. Vui lòng thử lại sau." },
      { status: 503 }
    );
  }

  // Same response + same bcrypt cost whether the account exists, is inactive or is locked,
  // so the endpoint cannot be used to enumerate usernames.
  if (!userRow || !userRow.isActive) {
    await burnPasswordCheck(parsed.data.password);
    return NextResponse.json({ error: GENERIC_FAIL }, { status: 401 });
  }

  const valid = await verifyPassword(parsed.data.password, userRow.passwordHash);
  const isLocked = !!userRow.lockedUntil && userRow.lockedUntil > new Date();

  if (isLocked) {
    // A correct password does not bypass an active lock; a wrong one does not extend it.
    await writeAuditLog(db, {
      actorId: userRow.id,
      action: "LOGIN_BLOCKED_LOCKED",
      entityType: "USER",
      entityId: userRow.id,
      ipAddress: ip,
      userAgent: req.headers.get("user-agent"),
    });
    return NextResponse.json(
      {
        error: valid
          ? "Tài khoản đang tạm khóa do nhập sai nhiều lần. Vui lòng thử lại sau hoặc liên hệ quản trị."
          : GENERIC_FAIL,
      },
      { status: valid ? 423 : 401 }
    );
  }

  if (!valid) {
    // Atomic increment: concurrent wrong attempts can never slip past the lock threshold.
    const [updated] = await db
      .update(users)
      .set({
        failedLoginCount: sql`${users.failedLoginCount} + 1`,
        lockedUntil: sql`CASE WHEN ${users.failedLoginCount} + 1 >= ${MAX_FAILED_BEFORE_LOCK}
          THEN NOW() + (${LOCK_MINUTES} * INTERVAL '1 minute') ELSE NULL END`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRow.id))
      .returning({ failedLoginCount: users.failedLoginCount });

    await writeAuditLog(db, {
      actorId: userRow.id,
      action: "LOGIN_FAILED",
      entityType: "USER",
      entityId: userRow.id,
      reason: `failedLoginCount=${updated?.failedLoginCount ?? "?"}`,
      ipAddress: ip,
      userAgent: req.headers.get("user-agent"),
    });

    return NextResponse.json({ error: GENERIC_FAIL }, { status: 401 });
  }

  resetRateLimit(`login:user:${normalizedUsername}`);
  await db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, userRow.id));

  const { rawToken, expiresAt } = await createSession({
    userId: userRow.id,
    ipAddress: ip,
    userAgent: req.headers.get("user-agent"),
  });

  const authUser = await loadAuthenticatedUserById(userRow.id);
  await writeAuditLog(db, {
    actorId: userRow.id,
    action: "LOGIN_SUCCESS",
    entityType: "USER",
    entityId: userRow.id,
    ipAddress: ip,
    userAgent: req.headers.get("user-agent"),
  });

  const response = NextResponse.json({
    user: authUser
      ? {
          id: authUser.id,
          username: authUser.username,
          email: authUser.email,
          fullName: authUser.fullName,
          roles: authUser.roles,
          permissions: Array.from(authUser.permissions),
          isAdmin: authUser.isAdmin,
          mustChangePassword: authUser.mustChangePassword,
        }
      : null,
  });

  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });

  return response;
}

export const POST = withApi(handlePOST);
