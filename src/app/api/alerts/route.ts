import { NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { alerts, notifications, userNotificationPreferences } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";
import { alertDepartmentScope, canTriggerAlertSweep, visibleAlertEntityTypes } from "@/lib/alerts/visibility";
import { DomainError, withApi } from "@/lib/http";

const SEVERITY_RANK: Record<string, number> = {
  INFO: 1,
  WARNING: 2,
  CRITICAL: 3,
};

async function handleGET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const allowedTypes = visibleAlertEntityTypes(auth.user);
  if (allowedTypes.length === 0) {
    return NextResponse.json({ items: [], totalActive: 0, unreadCount: 0 });
  }

  const deptScope = alertDepartmentScope(auth.user);
  const [activeAlerts, prefs] = await Promise.all([
    db
    .select()
    .from(alerts)
    .where(
      and(
        inArray(alerts.status, ["ACTIVE", "ESCALATED"]),
        inArray(alerts.entityType, allowedTypes),
        deptScope === null
          ? undefined
          : deptScope.length > 0
            ? or(isNull(alerts.departmentId), inArray(alerts.departmentId, deptScope))
            : isNull(alerts.departmentId)
      )
    )
    // Escalated first, then most severe, then newest.
    .orderBy(
      sql`CASE ${alerts.status} WHEN 'ESCALATED' THEN 0 ELSE 1 END`,
      sql`CASE ${alerts.severity} WHEN 'CRITICAL' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END`,
      desc(alerts.createdAt)
    )
    .limit(200),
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
  return NextResponse.json({
    items,
    totalActive: items.length,
    unreadCount,
    canSweep: canTriggerAlertSweep(auth.user),
  });
}

async function handlePOST() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;
  if (!canTriggerAlertSweep(auth.user)) {
    throw new DomainError("Chỉ Quản trị / BGĐ được chạy quét cảnh báo thủ công.", "FORBIDDEN", 403);
  }

  const summary = await runAlertEvaluationSweep();
  return NextResponse.json(summary);
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
