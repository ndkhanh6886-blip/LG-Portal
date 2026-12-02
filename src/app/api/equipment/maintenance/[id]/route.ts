import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { internalAssets, maintenanceOrders } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const patchMaintenanceSchema = z.object({
  version: z.number().int().min(1),
  status: z.enum(["SCHEDULED", "IN_PROGRESS", "COMPLETED", "CANCELED"]).optional(),
  workPerformed: z.string().trim().optional().nullable(),
  partsReplaced: z.string().trim().optional().nullable(),
  qualityImpactAssessment: z.string().trim().optional().nullable(),
  costVnd: z.coerce.number().min(0).optional(),
  completedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  nextScheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

function addMonthsIso(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1 + months, d ?? 1));
  return dt.toISOString().slice(0, 10);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchMaintenanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật bảo trì không hợp lệ." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const todayStr = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
    new Date()
  );

  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(maintenanceOrders)
      .where(eq(maintenanceOrders.id, id))
      .limit(1);
    if (!existing) return null;

    const effectiveCompletedDate =
      d.status === "COMPLETED" ? (d.completedDate ?? todayStr) : d.completedDate;

    let computedNextDate = d.nextScheduledDate ?? existing.nextScheduledDate;
    if (d.status === "COMPLETED" && existing.internalAssetId) {
      const [asset] = await tx
        .select()
        .from(internalAssets)
        .where(eq(internalAssets.id, existing.internalAssetId))
        .limit(1);
      if (asset) {
        if (!computedNextDate && effectiveCompletedDate && asset.maintenanceCycleMonths > 0) {
          computedNextDate = addMonthsIso(effectiveCompletedDate, asset.maintenanceCycleMonths);
        }
        // Unlock & restore asset to ACTIVE + advance maintenance dates
        await tx
          .update(internalAssets)
          .set({
            status: "ACTIVE",
            lastMaintenanceDate: effectiveCompletedDate ?? todayStr,
            nextMaintenanceDate: computedNextDate ?? asset.nextMaintenanceDate,
            updatedAt: new Date(),
            version: sql`${internalAssets.version} + 1`,
          })
          .where(eq(internalAssets.id, asset.id));
      }
    } else if (d.status === "IN_PROGRESS" && existing.internalAssetId) {
      await tx
        .update(internalAssets)
        .set({
          status:
            existing.maintenanceType === "CORRECTIVE_CM" ? "BROKEN_LOCKED" : "UNDER_MAINTENANCE",
          updatedAt: new Date(),
          version: sql`${internalAssets.version} + 1`,
        })
        .where(eq(internalAssets.id, existing.internalAssetId));
    }

    const [u] = await tx
      .update(maintenanceOrders)
      .set({
        status: d.status ?? existing.status,
        workPerformed: d.workPerformed !== undefined ? d.workPerformed : existing.workPerformed,
        partsReplaced: d.partsReplaced !== undefined ? d.partsReplaced : existing.partsReplaced,
        qualityImpactAssessment:
          d.qualityImpactAssessment !== undefined
            ? d.qualityImpactAssessment
            : existing.qualityImpactAssessment,
        costVnd: d.costVnd !== undefined ? d.costVnd.toFixed(2) : existing.costVnd,
        completedDate: effectiveCompletedDate ?? existing.completedDate,
        nextScheduledDate: computedNextDate,
        updatedAt: new Date(),
        version: sql`${maintenanceOrders.version} + 1`,
      })
      .where(and(eq(maintenanceOrders.id, id), eq(maintenanceOrders.version, d.version)))
      .returning();

    if (!u) return null;

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "MAINTENANCE_ORDER_UPDATE",
      entityType: "MAINTENANCE_ORDER",
      entityId: u.id,
      afterJson: { code: u.code, status: u.status, completedDate: u.completedDate },
    });
    return u;
  });

  if (!updated) {
    return NextResponse.json(
      { error: "Phiếu bảo trì không tồn tại hoặc vừa bị cập nhật (409 Conflict)." },
      { status: 409 }
    );
  }

  return NextResponse.json({ item: updated });
}
