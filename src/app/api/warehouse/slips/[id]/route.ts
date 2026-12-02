import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, deliverySlipItems, deliverySlips, invoices } from "@/db/schema";
import { assertAnyPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";
import { applyPgStockAndSource, revalidatePreparingSlip } from "@/lib/warehouse/pg.service";

const patchSlipSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_notes"),
    version: z.number().int().min(1),
    notes: z.string().max(4000).optional().nullable(),
  }),
  z.object({ action: z.literal("issue"), version: z.number().int().min(1) }),
  z.object({
    action: z.literal("cancel"),
    version: z.number().int().min(1),
    reason: z.string().trim().min(3, "Bắt buộc nhập lý do hủy PG (tối thiểu 3 ký tự)."),
  }),
]);

/**
 * Delivery Slip (PG) lifecycle:
 * - update_notes: only while PREPARING (Warehouse cannot edit a PG after issuance).
 * - issue: PREPARING -> ISSUED, re-validates the source document and posts stock movements.
 * - cancel (Manager, warehouse.pg.cancel): PREPARING/ISSUED -> CANCELED. For an ISSUED slip it
 *   posts CANCEL_REVERSAL movements and rolls back SO deliveredQty / PR issuedQty. Blocked once a
 *   department has received the goods or an invoice / debt has been raised on it.
 * Items are never accepted here (prevents the stale-screen overwrite bug).
 */
async function handlePATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("warehouse.stock.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "phiếu xuất kho (PG)");
  const raw = await readJson(req);
  // Backward compatible: a body without `action` is a notes edit.
  const body =
    raw && typeof raw === "object" && !("action" in raw) ? { ...(raw as object), action: "update_notes" } : raw;
  const data = parseOrThrow(patchSlipSchema, body);

  const updated = await db.transaction(async (tx) => {
    const locked = await tx.execute<{ id: string }>(sql`SELECT id FROM delivery_slips WHERE id = ${id} FOR UPDATE`);
    if (locked.rows.length === 0) throw new DomainError("Không tìm thấy phiếu xuất kho (PG).", "NOT_FOUND", 404);
    const [slip] = await tx.select().from(deliverySlips).where(eq(deliverySlips.id, id)).limit(1);
    if (!slip) throw new DomainError("Không tìm thấy phiếu xuất kho (PG).", "NOT_FOUND", 404);
    if (slip.version !== data.version) {
      throw new DomainError("Phiếu xuất đã bị thay đổi bởi người khác (409 Conflict).", "VERSION_CONFLICT", 409);
    }

    let patch: Partial<typeof deliverySlips.$inferInsert> = {};
    let auditAction = "PG_UPDATE_META";
    let auditReason: string | undefined;

    if (data.action === "update_notes") {
      await assertAnyPermission(auth.user, ["warehouse.pg.create"], "Không có quyền sửa phiếu xuất.", {
        entityType: "DELIVERY_SLIP",
        entityId: id,
      });
      if (slip.status !== "PREPARING" || slip.isLockedForWarehouse) {
        await writeAuditLog(tx, {
          actorId: auth.user.id,
          action: "PG_EDIT_BLOCKED",
          entityType: "DELIVERY_SLIP",
          entityId: id,
          reason: "Warehouse cannot edit PG after issuance",
        });
        throw new DomainError(
          "Quy định Lộc Giang: Kho KHÔNG được chỉnh sửa phiếu xuất (PG) sau khi đã phát hành. Vui lòng liên hệ Quản lý nếu cần hủy.",
          "PG_LOCKED_FOR_WAREHOUSE",
          403
        );
      }
      patch = { notes: data.notes ?? slip.notes };
    } else if (data.action === "issue") {
      await assertAnyPermission(auth.user, ["warehouse.pg.create"], "Không có quyền phát hành phiếu xuất.", {
        entityType: "DELIVERY_SLIP",
        entityId: id,
      });
      if (slip.status !== "PREPARING") {
        throw new DomainError(`PG ${slip.code} không ở trạng thái Đang soạn.`, "INVALID_STATE_TRANSITION", 409);
      }
      const lines = await tx.select().from(deliverySlipItems).where(eq(deliverySlipItems.deliverySlipId, id));
      await revalidatePreparingSlip(tx, slip, lines);
      await applyPgStockAndSource(
        tx,
        slip,
        lines.map((l) => ({ ...l, quantity: Number(l.quantity) })),
        auth.user.id,
        1
      );
      patch = { status: "ISSUED", isLockedForWarehouse: true, issuedBy: auth.user.id, issuedAt: new Date() };
      auditAction = "PG_ISSUE";
    } else {
      await assertAnyPermission(
        auth.user,
        ["warehouse.pg.cancel"],
        "Chỉ Quản lý có thẩm quyền mới được hủy phiếu xuất (PG).",
        { entityType: "DELIVERY_SLIP", entityId: id }
      );
      if (slip.status === "RECEIVED") {
        throw new DomainError(
          `PG ${slip.code} đã được bộ phận xác nhận nhận hàng. Hãy lập phiếu trả NVL thay vì hủy.`,
          "PG_ALREADY_RECEIVED",
          409
        );
      }
      if (slip.status === "CANCELED") {
        throw new DomainError(`PG ${slip.code} đã hủy trước đó.`, "INVALID_STATE_TRANSITION", 409);
      }
      const [inv] = await tx
        .select({ code: invoices.code })
        .from(invoices)
        .where(eq(invoices.deliverySlipId, id))
        .limit(1);
      if (inv) {
        throw new DomainError(`PG ${slip.code} đã gắn hóa đơn ${inv.code}, không thể hủy.`, "PG_HAS_INVOICE", 409);
      }
      const [debt] = await tx
        .select({ id: debtLedgers.id })
        .from(debtLedgers)
        .where(and(eq(debtLedgers.sourceType, "DELIVERY_SLIP"), eq(debtLedgers.sourceId, id)))
        .limit(1);
      if (debt) {
        throw new DomainError(`PG ${slip.code} đã phát sinh sổ công nợ, không thể hủy.`, "PG_HAS_DEBT", 409);
      }
      if (slip.status === "ISSUED") {
        const lines = await tx.select().from(deliverySlipItems).where(eq(deliverySlipItems.deliverySlipId, id));
        await applyPgStockAndSource(
          tx,
          slip,
          lines.map((l) => ({ ...l, quantity: Number(l.quantity) })),
          auth.user.id,
          -1
        );
      }
      patch = {
        status: "CANCELED",
        isLockedForWarehouse: true,
        canceledBy: auth.user.id,
        canceledAt: new Date(),
        statusReason: data.reason,
      };
      auditAction = "PG_CANCEL";
      auditReason = data.reason;
    }

    const [u] = await tx
      .update(deliverySlips)
      .set({ ...patch, updatedBy: auth.user.id, updatedAt: new Date(), version: sql`${deliverySlips.version} + 1` })
      .where(and(eq(deliverySlips.id, id), eq(deliverySlips.version, data.version)))
      .returning();
    if (!u) throw new DomainError("Phiếu xuất đã bị thay đổi bởi người khác (409 Conflict).", "VERSION_CONFLICT", 409);

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: auditAction,
      entityType: "DELIVERY_SLIP",
      entityId: id,
      reason: auditReason,
      beforeJson: { status: slip.status, notes: slip.notes, version: slip.version },
      afterJson: { status: u.status, notes: u.notes, version: u.version },
    });
    return u;
  });

  return NextResponse.json({ item: updated });
}

export const PATCH = withApi(handlePATCH);
