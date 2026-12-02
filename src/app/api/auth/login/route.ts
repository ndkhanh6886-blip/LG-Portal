import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sql, eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  SESSION_COOKIE_NAME,
  createSession,
  loadAuthenticatedUserById,
  verifyPassword,
} from "@/lib/auth/session";
import { checkRateLimit, resetRateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/lib/audit";

const loginSchema = z.object({
  username: z.string().trim().min(1, "Vui lòng nhập tên đăng nhập."),
  password: z.string().min(1, "Vui lòng nhập mật khẩu."),
});

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rl = checkRateLimit(`login:${ip}`, 10, 5 * 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau ${rl.retryAfterSec}s.` },
      { status: 429 }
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
  let userRow;
  try {
    const rows = await db
      .select()
      .from(users)
      .where(sql`LOWER(TRIM(${users.username})) = ${normalizedUsername}`)
      .limit(1);
    userRow = rows[0];
  } catch (err) {
    console.error("[auth/login] Database error:", err);
    return NextResponse.json(
      {
        error:
          "Không thể kết nối CSDL PostgreSQL hoặc chưa chạy db:migrate. Vui lòng kiểm tra .env.local và dịch vụ PostgreSQL.",
      },
      { status: 503 }
    );
  }

  if (!userRow || !userRow.isActive) {
    return NextResponse.json(
      { error: "Tên đăng nhập hoặc mật khẩu không chính xác." },
      { status: 401 }
    );
  }

  if (userRow.lockedUntil && userRow.lockedUntil > new Date()) {
    return NextResponse.json(
      { error: "Tài khoản đang bị tạm khóa do nhập sai nhiều lần. Vui lòng thử lại sau." },
      { status: 423 }
    );
  }

  const valid = await verifyPassword(parsed.data.password, userRow.passwordHash);
  if (!valid) {
    const nextFailed = userRow.failedLoginCount + 1;
    const lockUntil = nextFailed >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
    await db
      .update(users)
      .set({ failedLoginCount: nextFailed, lockedUntil: lockUntil, updatedAt: new Date() })
      .where(eq(users.id, userRow.id));

    await writeAuditLog(db, {
      actorId: userRow.id,
      action: "LOGIN_FAILED",
      entityType: "USER",
      entityId: userRow.id,
      ipAddress: ip,
      userAgent: req.headers.get("user-agent"),
    });

    return NextResponse.json(
      { error: "Tên đăng nhập hoặc mật khẩu không chính xác." },
      { status: 401 }
    );
  }

  resetRateLimit(`login:${ip}`);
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
