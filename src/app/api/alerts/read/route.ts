import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { alerts, notifications } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { visibleAlertEntityTypes } from "@/lib/alerts/visibility";
import { parseOrThrow, readJson, withApi } from "@/lib/http";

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
 * Persists per-user read acknowledgement for alerts in `notifications` table
 * (single set-based upsert; unique index notifications_user_alert_uq prevents duplicates).
 */
async function handlePOST(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(markReadSchema, await readJson(req));
  const allowedTypes = visibleAlertEntityTypes(auth.user);
  if (allowedTypes.length === 0) return NextResponse.json({ ok: true, markedCount: 0 });

  const conditions = [inArray(alerts.entityType, allowedTypes)];
  if (data.mode === "single") conditions.push(eq(alerts.id, data.alertId));
  else conditions.push(inArray(alerts.status, ["ACTIVE", "ESCALATED"]));

  const targetAlerts = await db
    .select()
    .from(alerts)
    .where(and(...conditions))
    .limit(500);

  if (targetAlerts.length > 0) {
    await db
      .insert(notifications)
      .values(
        targetAlerts.map((a) => ({
          userId: auth.user.id,
          alertId: a.id,
          title: a.title,
          body: a.message,
          entityType: a.entityType,
          entityId: a.entityId,
          isRead: true,
        }))
      )
      .onConflictDoUpdate({
        target: [notifications.userId, notifications.alertId],
        targetWhere: sql`${notifications.alertId} IS NOT NULL`,
        set: { isRead: true },
      });
  }

  return NextResponse.json({ ok: true, markedCount: targetAlerts.length });
}

export const POST = withApi(handlePOST);
