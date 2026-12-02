import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { parseOrThrow, readJson, withApi } from "@/lib/http";
import { ALERT_THRESHOLDS_KEY, alertThresholdsSchema, normalizeAlertThresholds } from "@/lib/alerts/thresholds";

/** Alert thresholds (ngưỡng, thời hạn cảnh báo) — read by the alert sweep on every run. */
async function handleGET() {
  const auth = await requireAuth("admin.settings.manage");
  if ("errorResponse" in auth) return auth.errorResponse;
  const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, ALERT_THRESHOLDS_KEY)).limit(1);
  return NextResponse.json({
    alertThresholds: normalizeAlertThresholds(row?.valueJson),
    updatedAt: row?.updatedAt ?? null,
  });
}

const patchSchema = z.object({ alertThresholds: alertThresholdsSchema.strict() });

async function handlePUT(req: NextRequest) {
  const auth = await requireAuth("admin.settings.manage");
  if ("errorResponse" in auth) return auth.errorResponse;
  const data = parseOrThrow(patchSchema, await readJson(req), "Ngưỡng cảnh báo không hợp lệ.");

  const saved = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(systemSettings).where(eq(systemSettings.key, ALERT_THRESHOLDS_KEY)).limit(1);
    const [row] = await tx
      .insert(systemSettings)
      .values({
        key: ALERT_THRESHOLDS_KEY,
        valueJson: data.alertThresholds,
        description: "Cấu hình ngưỡng cảnh báo tự động (CB01–CB21, Kế toán, Pháp chế, APP)",
        updatedBy: auth.user.id,
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { valueJson: data.alertThresholds, updatedBy: auth.user.id, updatedAt: new Date() },
      })
      .returning();
    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "SETTINGS_ALERT_THRESHOLDS_UPDATE",
      entityType: "SYSTEM_SETTING",
      entityId: auth.user.id,
      beforeJson: before?.valueJson ?? null,
      afterJson: data.alertThresholds,
    });
    return row;
  });
  return NextResponse.json({ alertThresholds: normalizeAlertThresholds(saved?.valueJson), updatedAt: saved?.updatedAt });
}

export const GET = withApi(handleGET);
export const PUT = withApi(handlePUT);
