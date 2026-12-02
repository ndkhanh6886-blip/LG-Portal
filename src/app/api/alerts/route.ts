import { NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { alerts, notifications } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";
import { alertDepartmentScope, canTriggerAlertSweep, visibleAlertEntityTypes } from "@/lib/alerts/visibility";
import { DomainError, withApi } from "@/lib/http";

async function handleGET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const allowedTypes = visibleAlertEntityTypes(auth.user);
  if (allowedTypes.length === 0) {
    return NextResponse.json({ items: [], totalActive: 0, unreadCount: 0 });
  }

  const deptScope = alertDepartmentScope(auth.user);
  const activeAlerts = await db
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
    .limit(200);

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
  const items = activeAlerts.map((a) => ({ ...a, isRead: readSet.has(a.id) }));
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
