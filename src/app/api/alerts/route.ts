import { NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { alerts, notifications, userNotificationPreferences } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";

const SEVERITY_RANK: Record<string, number> = {
  INFO: 1,
  WARNING: 2,
  CRITICAL: 3,
};

export async function GET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const [activeAlerts, prefs] = await Promise.all([
    db
      .select()
      .from(alerts)
      .where(inArray(alerts.status, ["ACTIVE", "ESCALATED"]))
      .orderBy(desc(alerts.createdAt))
      .limit(50),
    db
      .select()
      .from(userNotificationPreferences)
      .where(eq(userNotificationPreferences.userId, auth.user.id)),
  ]);

  const prefByCode = new Map(prefs.map((p) => [p.alertCode, p]));
  const filteredAlerts = activeAlerts.filter((a) => {
    const pref = prefByCode.get(a.alertCode);
    if (!pref) return true; // default enabled when no explicit override
    if (!pref.enabledInApp) return false;
    const alertRank = SEVERITY_RANK[a.severity] ?? 2;
    const minRank = SEVERITY_RANK[pref.minSeverity] ?? 1;
    return alertRank >= minRank;
  });

  const alertIds = filteredAlerts.map((a) => a.id);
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
  const items = filteredAlerts.map((a) => ({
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
