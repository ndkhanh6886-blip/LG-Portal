import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { internalAssets } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const patchAssetSchema = z.object({
  version: z.number().int().min(1),
  status: z.enum(["ACTIVE", "UNDER_MAINTENANCE", "BROKEN_LOCKED", "RETIRED"]).optional(),
  custodianId: z.string().uuid().optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  locationName: z.string().trim().max(160).optional().nullable(),
  maintenanceCycleMonths: z.coerce.number().int().min(0).optional(),
  nextMaintenanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  notes: z.string().trim().optional().nullable(),
});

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

  const parsed = patchAssetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật thiết bị không hợp lệ." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const [updated] = await db
    .update(internalAssets)
    .set({
      status: d.status,
      custodianId: d.custodianId,
      departmentId: d.departmentId,
      locationName: d.locationName,
      maintenanceCycleMonths: d.maintenanceCycleMonths,
      nextMaintenanceDate: d.nextMaintenanceDate,
      notes: d.notes,
      updatedAt: new Date(),
      version: sql`${internalAssets.version} + 1`,
    })
    .where(and(eq(internalAssets.id, id), eq(internalAssets.version, d.version)))
    .returning();

  if (!updated) {
    return NextResponse.json(
      { error: "Thiết bị không tồn tại hoặc vừa bị cập nhật bởi người khác (409 Conflict)." },
      { status: 409 }
    );
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "INTERNAL_ASSET_UPDATE",
    entityType: "INTERNAL_ASSET",
    entityId: updated.id,
    afterJson: { status: updated.status, nextMaintenanceDate: updated.nextMaintenanceDate },
  });

  return NextResponse.json({ item: updated });
}
