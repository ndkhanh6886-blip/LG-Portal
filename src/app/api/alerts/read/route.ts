import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { alerts, notifications } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";

const markReadSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("single"),
    alertId: z.string().uuid(),
  }),
  z.object({
    mode: z.literal("all"),
  }),
]);

/**
 * Persists per-user read acknowledgement for alerts in `notifications` table.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = markReadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400 });
  }

  const targetAlerts =
    parsed.data.mode === "single"
      ? await db.select().from(alerts).where(eq(alerts.id, parsed.data.alertId)).limit(1)
      : await db
          .select()
          .from(alerts)
          .where(inArray(alerts.status, ["ACTIVE", "ESCALATED"]))
          .limit(100);

  for (const a of targetAlerts) {
    const [existing] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, auth.user.id), eq(notifications.alertId, a.id)))
      .limit(1);

    if (existing) {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.id, existing.id));
    } else {
      await db.insert(notifications).values({
        userId: auth.user.id,
        alertId: a.id,
        title: a.title,
        body: a.message,
        entityType: a.entityType,
        entityId: a.entityId,
        isRead: true,
      });
    }
  }

  return NextResponse.json({ ok: true, markedCount: targetAlerts.length });
}
