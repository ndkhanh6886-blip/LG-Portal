import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, getCurrentUser, revokeSessionByRawToken } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit";
import { db } from "@/db";
import { getClientIp, withApi } from "@/lib/http";

async function handlePOST(req: NextRequest) {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const user = await getCurrentUser();

  if (rawToken) {
    await revokeSessionByRawToken(rawToken);
  }

  if (user) {
    await writeAuditLog(db, {
      actorId: user.id,
      action: "LOGOUT",
      entityType: "USER",
      entityId: user.id,
      ipAddress: getClientIp(req),
    });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}

export const POST = withApi(handlePOST);
