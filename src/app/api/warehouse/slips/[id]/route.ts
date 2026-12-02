import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { deliverySlips } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const patchSlipSchema = z.object({
  version: z.number().int().min(1),
  notes: z.string().optional().nullable(),
});

/**
 * Partial PATCH on Delivery Slip (PG):
 * - NEVER accepts or overwrites `items` here (prevents TBR stale-screen overwrite bug ce8250c).
 * - Strictly enforces Loc Giang rule: Warehouse CANNOT edit PG once issued (`isLockedForWarehouse = true`).
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("warehouse.pg.create");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchSlipSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Thiếu version hợp lệ." }, { status: 400 });
  }

  const [existing] = await db
    .select()
    .from(deliverySlips)
    .where(eq(deliverySlips.id, id))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Không tìm thấy phiếu xuất kho (PG)." }, { status: 404 });
  }

  if (existing.isLockedForWarehouse && !hasPermission(auth.user, "warehouse.pg.cancel")) {
    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "PG_EDIT_BLOCKED",
      entityType: "DELIVERY_SLIP",
      entityId: id,
      reason: "Warehouse cannot edit PG after issuance",
    });
    return NextResponse.json(
      {
        error:
          "Quy định Lộc Giang: Kho KHÔNG được chỉnh sửa phiếu xuất (PG) sau khi đã phát hành. Vui lòng liên hệ Quản lý nếu cần hủy/điều chỉnh.",
        code: "PG_LOCKED_FOR_WAREHOUSE",
      },
      { status: 403 }
    );
  }

  const [updated] = await db
    .update(deliverySlips)
    .set({
      notes: parsed.data.notes ?? existing.notes,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${deliverySlips.version} + 1`,
    })
    .where(and(eq(deliverySlips.id, id), eq(deliverySlips.version, parsed.data.version)))
    .returning();

  if (!updated) {
    return NextResponse.json(
      { error: "Phiếu xuất đã bị thay đổi bởi người khác (409 Conflict).", code: "VERSION_CONFLICT" },
      { status: 409 }
    );
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "PG_UPDATE_META",
    entityType: "DELIVERY_SLIP",
    entityId: id,
    beforeJson: { notes: existing.notes, version: existing.version },
    afterJson: { notes: updated.notes, version: updated.version },
  });

  return NextResponse.json({ item: updated });
}
