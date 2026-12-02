import { NextRequest, NextResponse } from "next/server";
import { desc, eq, ilike, or } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";

export async function GET(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  if (!auth.user.isAdmin && !auth.user.permissions.has("admin.users.manage")) {
    return NextResponse.json(
      { error: "Chỉ Quản trị hệ thống / BGĐ mới có quyền xem Nhật ký kiểm toán." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim();

  const items = await db
    .select({
      id: auditLogs.id,
      actorName: users.fullName,
      actorUsername: users.username,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      reason: auditLogs.reason,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorId, users.id))
    .where(
      q
        ? or(
            ilike(auditLogs.action, `%${q}%`),
            ilike(auditLogs.entityType, `%${q}%`),
            ilike(auditLogs.reason, `%${q}%`)
          )
        : undefined
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(100);

  return NextResponse.json({ items });
}
