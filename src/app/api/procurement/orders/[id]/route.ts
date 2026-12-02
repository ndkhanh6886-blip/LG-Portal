import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { goodsReceipts, purchaseOrderItems, purchaseOrders, purchaseRequestItems } from "@/db/schema";
import { assertAnyPermission, hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";
import { PO_MACHINE, resolveTransition } from "@/lib/workflow";

const patchPoSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("mark_ordered"),
    version: z.number().int().min(1),
    expectedDeliveryDate: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("mark_partial_received"),
    version: z.number().int().min(1),
    notes: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("mark_completed"),
    version: z.number().int().min(1),
    notes: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("update_progress"),
    version: z.number().int().min(1),
    expectedDeliveryDate: z.string().optional().nullable(),
    notes: z.string().trim().min(1, "Vui lòng nhập nội dung cập nhật tiến độ giao hàng."),
  }),
  z.object({ action: z.literal("approve"), version: z.number().int().min(1) }),
  z.object({
    action: z.literal("cancel"),
    version: z.number().int().min(1),
    reason: z.string().trim().min(3, "Bắt buộc nhập lý do hủy PO (tối thiểu 3 ký tự)."),
  }),
]);

/**
 * PO status changes with an explicit state machine:
 * DRAFT --approve--> APPROVED --mark_ordered--> ORDERED (--PN confirm--> PARTIAL_RECEIVED/COMPLETED)
 * DRAFT/APPROVED/ORDERED --cancel--> CANCELED (only while nothing has been received or is pending).
 */
async function handlePATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("procurement.po.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "đơn mua hàng (PO)");
  const data = parseOrThrow(patchPoSchema, await readJson(req));

  const updated = await db.transaction(async (tx) => {
    const locked = await tx.execute<{ id: string }>(
      sql`SELECT id FROM purchase_orders WHERE id = ${id} FOR UPDATE`
    );
    if (locked.rows.length === 0) throw new DomainError("Không tìm thấy PO.", "NOT_FOUND", 404);
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).limit(1);
    if (!po) throw new DomainError("Không tìm thấy PO.", "NOT_FOUND", 404);
    if (po.version !== data.version) {
      throw new DomainError("PO vừa bị thay đổi (409 Conflict). Vui lòng tải lại.", "VERSION_CONFLICT", 409);
    }

    const t = resolveTransition(PO_MACHINE, data.action, po.status, `PO ${po.code}`);
    // Ordering straight from DRAFT implies approval, so only an approver may do it.
    const perms =
      data.action === "mark_ordered" && po.status === "DRAFT" ? ["procurement.po.approve"] : [...t.permissions];
    await assertAnyPermission(
      auth.user,
      perms,
      data.action === "mark_ordered" && po.status === "DRAFT"
        ? "PO chưa được duyệt: chỉ Quản lý / BGĐ mới được chuyển thẳng sang Đã đặt hàng."
        : "Bạn không có quyền thực hiện thao tác này trên PO.",
      { entityType: "PURCHASE_ORDER", entityId: id }
    );

    const lines = await tx.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, id));
    if (data.action === "cancel") {
      if (lines.some((l) => Number(l.receivedQty) > 0)) {
        throw new DomainError(
          `Không thể hủy ${po.code}: đã có hàng nhập kho theo PO này.`,
          "PO_HAS_RECEIPTS",
          409
        );
      }
      const [pendingPn] = await tx
        .select({ id: goodsReceipts.id, code: goodsReceipts.code })
        .from(goodsReceipts)
        .where(and(eq(goodsReceipts.purchaseOrderId, id), inArray(goodsReceipts.status, ["DRAFT", "PENDING_CONFIRM"])))
        .limit(1);
      if (pendingPn) {
        throw new DomainError(
          `Không thể hủy ${po.code}: còn phiếu nhập ${pendingPn.code} đang chờ Kho xác nhận.`,
          "PO_HAS_PENDING_RECEIPTS",
          409
        );
      }
      // Release the quantities this PO had reserved on the linked PR lines.
      for (const l of lines) {
        if (l.purchaseRequestItemId) {
          await tx
            .update(purchaseRequestItems)
            .set({ orderedQty: sql`${purchaseRequestItems.orderedQty} - ${l.quantity}` })
            .where(eq(purchaseRequestItems.id, l.purchaseRequestItemId));
        }
      }
    }
    if (data.action === "mark_partial_received" || data.action === "mark_completed") {
      // PO receiving status is driven by confirmed PN; never mark it received with nothing in stock.
      if (!lines.some((l) => Number(l.receivedQty) > 0)) {
        throw new DomainError(
          `${po.code} chưa có phiếu nhập kho nào được xác nhận. Trạng thái nhận hàng được cập nhật khi Kho xác nhận PN; nếu không nhận nữa hãy Hủy PO.`,
          "PO_NOT_RECEIVED",
          409
        );
      }
      if (data.action === "mark_partial_received" && lines.every((l) => Number(l.receivedQty) >= Number(l.quantity))) {
        throw new DomainError(`${po.code} đã nhận đủ hàng — không thể đánh dấu nhận một phần.`, "PO_FULLY_RECEIVED", 409);
      }
    }

    const nextNotes = "notes" in data && data.notes ? data.notes : undefined;
    const nextEta = "expectedDeliveryDate" in data && data.expectedDeliveryDate ? data.expectedDeliveryDate : undefined;
    const approvedNow = data.action === "approve" || (data.action === "mark_ordered" && po.status === "DRAFT");
    const [u] = await tx
      .update(purchaseOrders)
      .set({
        status: data.action === "update_progress" ? po.status : t.to,
        expectedDeliveryDate: nextEta,
        notes: nextNotes,
        approvedBy: approvedNow ? auth.user.id : undefined,
        approvedAt: approvedNow ? new Date() : undefined,
        statusReason: data.action === "cancel" ? data.reason : undefined,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
        version: sql`${purchaseOrders.version} + 1`,
      })
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.version, data.version)))
      .returning();
    if (!u) throw new DomainError("PO vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: `PO_${data.action.toUpperCase()}`,
      entityType: "PURCHASE_ORDER",
      entityId: id,
      reason: data.action === "cancel" ? data.reason : nextNotes,
      beforeJson: { status: po.status },
      afterJson: { status: u.status, expectedDeliveryDate: u.expectedDeliveryDate, approvedByActor: approvedNow, isApprover: hasPermission(auth.user, "procurement.po.approve") },
    });
    return u;
  });

  return NextResponse.json({ item: updated });
}

export const PATCH = withApi(handlePATCH);
