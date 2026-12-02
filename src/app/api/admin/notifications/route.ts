import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { userNotificationPreferences } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { SYSTEM_ALERT_CATALOG } from "@/lib/company-profile";
import { writeAuditLog } from "@/lib/audit";

const savePrefsSchema = z.object({
  userId: z.string().uuid().optional(),
  preferences: z.array(
    z.object({
      alertCode: z.string().min(2).max(32),
      enabledInApp: z.boolean(),
      enabledEmail: z.boolean(),
      minSeverity: z.enum(["INFO", "WARNING", "CRITICAL"]).default("INFO"),
    })
  ),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const requestedUserId = (searchParams.get("userId") ?? "").trim();
  const canManageOthers = auth.user.isAdmin || auth.user.permissions.has("admin.users.manage");
  const targetUserId = requestedUserId && canManageOthers ? requestedUserId : auth.user.id;

  const saved = await db
    .select()
    .from(userNotificationPreferences)
    .where(eq(userNotificationPreferences.userId, targetUserId));

  const savedMap = new Map(saved.map((s) => [s.alertCode, s]));
  const items = SYSTEM_ALERT_CATALOG.map((cat) => {
    const row = savedMap.get(cat.code);
    return {
      alertCode: cat.code,
      module: cat.module,
      label: cat.label,
      enabledInApp: row ? row.enabledInApp : true,
      enabledEmail: row ? row.enabledEmail : false,
      minSeverity: (row?.minSeverity ?? "INFO") as "INFO" | "WARNING" | "CRITICAL",
    };
  });

  return NextResponse.json({ userId: targetUserId, items });
}

export async function PUT(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = savePrefsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dữ liệu cài đặt thông báo không hợp lệ." }, { status: 400 });
  }

  const canManageOthers = auth.user.isAdmin || auth.user.permissions.has("admin.users.manage");
  const targetUserId = parsed.data.userId && canManageOthers ? parsed.data.userId : auth.user.id;

  await db.transaction(async (tx) => {
    for (const p of parsed.data.preferences) {
      await tx
        .insert(userNotificationPreferences)
        .values({
          userId: targetUserId,
          alertCode: p.alertCode,
          enabledInApp: p.enabledInApp,
          enabledEmail: p.enabledEmail,
          minSeverity: p.minSeverity,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [userNotificationPreferences.userId, userNotificationPreferences.alertCode],
          set: {
            enabledInApp: p.enabledInApp,
            enabledEmail: p.enabledEmail,
            minSeverity: p.minSeverity,
            updatedAt: new Date(),
          },
        });
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "USER_NOTIFICATION_PREFS_UPDATE",
      entityType: "USER",
      entityId: targetUserId,
      afterJson: { count: parsed.data.preferences.length },
    });
  });

  return NextResponse.json({ ok: true, userId: targetUserId });
}
