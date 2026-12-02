import { NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { alerts, notifications } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";

export async function GET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const activeAlerts = await db
    .select()
    .from(alerts)
    .where(inArray(alerts.status, ["ACTIVE", "ESCALATED"]))
    .orderBy(desc(alerts.createdAt))
    .limit(50);

  const alertIds = activeAlerts.map((a) => a.id);
  const readRows =
    alertIds.length === 0
      ? []
      : await db
          .select({ alertId: notifications.alertId })
          .from(notifications)
          .where(
            and(
              eq(notifications.userId, auth.user.id),
              eq(notifications.isRead, true),
              inArray(notifications.alertId, alertIds)
            )
          );

  const readSet = new Set(readRows.map((r) => r.alertId).filter(Boolean));
  const items = activeAlerts.map((a) => ({
    ...a,
    isRead: readSet.has(a.id),
  }));

  const unreadCount = items.filter((i) => !i.isRead).length;
  return NextResponse.json({ items, totalActive: items.length, unreadCount });
}

export async function POST() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const summary = await runAlertEvaluationSweep();
  return NextResponse.json(summary);
}
