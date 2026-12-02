import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  deptReturnRequests,
  goodsReceiptItems,
  goodsReceipts,
  productionOrders,
  products,
  purchaseOrderItems,
  purchaseOrders,
  qcRecords,
  rmaQcInspections,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import {
  InventoryError,
  postDeptMaterialMovement,
  postWarehouseMovement,
  type WarehouseMovementType,
} from "@/lib/inventory/ledger.service";
import { writeAuditLog } from "@/lib/audit";
import { assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";

const EPS = 0.0001;

const confirmSchema = z.object({
  version: z.number().int().min(1),
});

const RECEIPT_TO_MOVEMENT: Record<string, WarehouseMovementType> = {
  PO_NVL_OEM: "IN_PO",
  PRODUCTION_FG: "IN_PRODUCTION",
  PRODUCTION_DEMO: "IN_DEMO",
  DEPT_NVL_RETURN: "IN_DEPT_RETURN",
  CUSTOMER_RMA: "IN_CUSTOMER_RMA",
};

/**
 * Warehouse confirms a pending PN. Every source document it touches (PN, PO, LSX, return request)
 * is locked FOR UPDATE, and cumulative limits are enforced: PO ordered qty, LSX planned qty,
 * CB19 QC-passed qty for RMA restock.
 */
async function handlePOST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("warehouse.pn.confirm");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "phiếu nhập kho");
  const data = parseOrThrow(confirmSchema, await readJson(req), "Version không hợp lệ.");

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM goods_receipts WHERE id = ${id} FOR UPDATE`);
    const [receipt] = await tx.select().from(goodsReceipts).where(eq(goodsReceipts.id, id)).limit(1);

    if (!receipt) {
      throw new InventoryError("Không tìm thấy phiếu nhập kho.", "NOT_FOUND", 404);
    }
    if (receipt.status === "CONFIRMED") {
      throw new InventoryError("Phiếu nhập đã được Kho xác nhận trước đó.", "ALREADY_CONFIRMED", 409);
    }
    if (receipt.status === "CANCELED") {
      throw new InventoryError("Không thể xác nhận phiếu nhập đã hủy.", "CANCELED", 400);
    }
    if (receipt.version !== data.version) {
      throw new InventoryError(
        "Phiếu nhập vừa bị thay đổi bởi người khác (409 Conflict). Vui lòng tải lại.",
        "VERSION_CONFLICT",
        409
      );
    }

    const lines = await tx.select().from(goodsReceiptItems).where(eq(goodsReceiptItems.goodsReceiptId, id));
    if (lines.length === 0) {
      throw new InventoryError("Phiếu nhập không có dòng hàng nào.", "EMPTY_ITEMS", 400);
    }
    const thisTotal = lines.reduce((sum, l) => sum + Number(l.quantity), 0);

    // CB20: items whose product requires traceability must carry a Lot or Serial before stock-in.
    if (receipt.receiptType !== "DEPT_NVL_RETURN") {
      const productIds = [...new Set(lines.map((l) => l.productId))];
      const tracked = await tx
        .select({ id: products.id, sku: products.sku })
        .from(products)
        .where(and(inArray(products.id, productIds), eq(products.requiresLotSerial, true)));
      const trackedIds = new Map(tracked.map((p) => [p.id, p.sku]));
      const missing = lines.find(
        (l) => trackedIds.has(l.productId) && !l.lotCodeNorm.trim() && !l.serialNoNorm.trim()
      );
      if (missing) {
        throw new InventoryError(
          `CB20: Mặt hàng ${trackedIds.get(missing.productId)} bắt buộc Lot/Serial. Đã chặn xác nhận nhập kho.`,
          "CB20_MISSING_LOT_SERIAL",
          400
        );
      }
    }

    // Loc Giang rule: CUSTOMER_RMA must have passed QC inspection BEFORE stock-in (CB19 cumulative).
    if (receipt.receiptType === "CUSTOMER_RMA") {
      if (!receipt.sourceRefId) {
        throw new InventoryError(
          "PN Khách trả thiếu liên kết hồ sơ QC đánh giá chất lượng trước khi nhập kho.",
          "RMA_QC_REQUIRED",
          400
        );
      }
      await tx.execute(sql`SELECT id FROM rma_qc_inspections WHERE id = ${receipt.sourceRefId} FOR UPDATE`);
      const [rmaQc] = await tx
        .select()
        .from(rmaQcInspections)
        .where(eq(rmaQcInspections.id, receipt.sourceRefId))
        .limit(1);
      if (!rmaQc || rmaQc.decision !== "RESTOCK_APPROVED") {
        throw new InventoryError(
          "Chặn nhập kho: Hàng khách trả chưa được QC đánh giá Đạt (RESTOCK_APPROVED).",
          "RMA_QC_NOT_APPROVED",
          400
        );
      }
      const [prevRes] = await tx
        .select({ total: sql<string>`COALESCE(SUM(${goodsReceiptItems.quantity}), 0)` })
        .from(goodsReceiptItems)
        .innerJoin(goodsReceipts, eq(goodsReceiptItems.goodsReceiptId, goodsReceipts.id))
        .where(
          and(
            eq(goodsReceipts.receiptType, "CUSTOMER_RMA"),
            eq(goodsReceipts.sourceRefId, rmaQc.id),
            eq(goodsReceipts.status, "CONFIRMED")
          )
        );
      const cumulative = Number(prevRes?.total ?? 0) + thisTotal;
      if (cumulative > Number(rmaQc.passedForRestockQty) + EPS) {
        throw new InventoryError(
          `CB19: Tổng nhập lũy kế (${cumulative}) vượt số lượng QC duyệt nhập lại (${rmaQc.passedForRestockQty}).`,
          "CB19_EXCEEDS_QC_PASSED",
          400
        );
      }
    }

    // Status flip guarded by version BEFORE moving stock (double-confirm protection).
    const [updated] = await tx
      .update(goodsReceipts)
      .set({
        status: "CONFIRMED",
        confirmedBy: auth.user.id,
        confirmedAt: new Date(),
        updatedBy: auth.user.id,
        updatedAt: new Date(),
        version: sql`${goodsReceipts.version} + 1`,
      })
      .where(and(eq(goodsReceipts.id, id), eq(goodsReceipts.version, data.version)))
      .returning();
    if (!updated) {
      throw new InventoryError(
        "Phiếu nhập vừa bị thay đổi bởi người khác (409 Conflict). Vui lòng tải lại.",
        "VERSION_CONFLICT",
        409
      );
    }

    const movementType = RECEIPT_TO_MOVEMENT[receipt.receiptType];
    if (!movementType) {
      throw new InventoryError(`Loại phiếu nhập không hợp lệ: ${receipt.receiptType}`, "INVALID_RECEIPT_TYPE", 400);
    }

    // DEPT_NVL_RETURN: must come from a pending return request; deduct dept stock atomically.
    let returnDeptId: string | null = null;
    if (receipt.receiptType === "DEPT_NVL_RETURN") {
      if (!receipt.sourceRefId) {
        throw new InventoryError("PN hoàn trả NVL thiếu phiếu yêu cầu hoàn trả.", "RETURN_REQUEST_REQUIRED", 400);
      }
      await tx.execute(sql`SELECT id FROM dept_return_requests WHERE id = ${receipt.sourceRefId} FOR UPDATE`);
      const [retReq] = await tx
        .select()
        .from(deptReturnRequests)
        .where(eq(deptReturnRequests.id, receipt.sourceRefId))
        .limit(1);
      if (!retReq || retReq.status !== "PENDING_WAREHOUSE") {
        throw new InventoryError(
          "Phiếu yêu cầu hoàn trả không tồn tại hoặc không ở trạng thái chờ Kho nhận.",
          "RETURN_REQUEST_INVALID",
          409
        );
      }
      returnDeptId = retReq.departmentId;
      await tx
        .update(deptReturnRequests)
        .set({ status: "COMPLETED", goodsReceiptId: receipt.id, updatedAt: new Date() })
        .where(eq(deptReturnRequests.id, retReq.id));
    }

    for (const line of lines) {
      const qty = Number(line.quantity);
      if (returnDeptId) {
        await postDeptMaterialMovement(tx, {
          departmentId: returnDeptId,
          productId: line.productId,
          lotCode: line.lotCodeNorm,
          movementType: "RETURN_TO_WAREHOUSE",
          qtyDelta: -qty,
          purpose: "RETURN",
          refType: "GOODS_RECEIPT",
          refId: receipt.id,
          actorId: auth.user.id,
        });
      }
      await postWarehouseMovement(tx, {
        productId: line.productId,
        locationId: receipt.locationId,
        lotCode: line.lotCodeNorm,
        serialNo: line.serialNoNorm,
        expiryDate: line.expiryDate,
        movementType,
        qtyDelta: qty,
        refType: "GOODS_RECEIPT",
        refId: receipt.id,
        notes: `Xác nhận ${receipt.code}`,
        actorId: auth.user.id,
      });
    }

    // Cross-module Sync #1: PN linked to a PO -> receivedQty (FIFO across PO lines) & PO status.
    if (receipt.purchaseOrderId) {
      await tx.execute(sql`SELECT id FROM purchase_orders WHERE id = ${receipt.purchaseOrderId} FOR UPDATE`);
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, receipt.purchaseOrderId)).limit(1);
      if (!po || !["APPROVED", "ORDERED", "PARTIAL_RECEIVED"].includes(po.status)) {
        throw new InventoryError(
          `Không thể nhập kho theo PO ${po?.code ?? ""} ở trạng thái ${po?.status ?? "không tồn tại"}.`,
          "PO_NOT_RECEIVABLE",
          409
        );
      }
      const poLines = await tx
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.purchaseOrderId, po.id))
        .orderBy(asc(purchaseOrderItems.id));

      for (const line of lines) {
        const matches = poLines.filter((pl) => pl.productId === line.productId);
        if (matches.length === 0) {
          throw new InventoryError(`Mặt hàng nhập không có trong PO ${po.code}.`, "LINE_NOT_IN_PO", 400);
        }
        let left = Number(line.quantity);
        for (const m of matches) {
          if (left <= EPS) break;
          const take = Math.min(Number(m.quantity) - Number(m.receivedQty), left);
          if (take <= EPS) continue;
          m.receivedQty = (Number(m.receivedQty) + take).toFixed(4);
          await tx.update(purchaseOrderItems).set({ receivedQty: m.receivedQty }).where(eq(purchaseOrderItems.id, m.id));
          left -= take;
        }
        if (left > EPS) {
          throw new InventoryError(
            `Chặn nhập vượt số lượng đặt trên PO ${po.code} (dư ${Number(left.toFixed(4))}).`,
            "OVER_RECEIPT_BLOCKED",
            400
          );
        }
      }

      const allReceived = poLines.every((pl) => Number(pl.receivedQty) >= Number(pl.quantity) - EPS);
      await tx
        .update(purchaseOrders)
        .set({
          status: allReceived ? "COMPLETED" : "PARTIAL_RECEIVED",
          updatedBy: auth.user.id,
          updatedAt: new Date(),
          version: sql`${purchaseOrders.version} + 1`,
        })
        .where(eq(purchaseOrders.id, po.id));
    }

    // Cross-module Sync #2: production PN linked to a QC record -> LSX stockedQty & stage.
    if (
      (receipt.receiptType === "PRODUCTION_FG" || receipt.receiptType === "PRODUCTION_DEMO") &&
      receipt.sourceRefType === "QC_RECORD" &&
      receipt.sourceRefId
    ) {
      const [qc] = await tx
        .select({ productionOrderId: qcRecords.productionOrderId })
        .from(qcRecords)
        .where(eq(qcRecords.id, receipt.sourceRefId))
        .limit(1);
      if (!qc) throw new InventoryError("Không tìm thấy hồ sơ QC của phiếu nhập.", "QC_NOT_FOUND", 404);

      await tx.execute(sql`SELECT id FROM production_orders WHERE id = ${qc.productionOrderId} FOR UPDATE`);
      const [lsx] = await tx
        .select()
        .from(productionOrders)
        .where(eq(productionOrders.id, qc.productionOrderId))
        .limit(1);
      if (!lsx) throw new InventoryError("Không tìm thấy LSX của hồ sơ QC.", "LSX_NOT_FOUND", 404);
      if (lines.some((l) => l.productId !== lsx.productId)) {
        throw new InventoryError(`Mặt hàng nhập không khớp sản phẩm của LSX ${lsx.code}.`, "LSX_PRODUCT_MISMATCH", 400);
      }
      const newStocked = Number(lsx.stockedQty) + thisTotal;
      if (newStocked > Number(lsx.plannedQty) + EPS) {
        throw new InventoryError(
          `Chặn nhập vượt kế hoạch LSX ${lsx.code} (đã nhập ${Number(lsx.stockedQty)}/${Number(lsx.plannedQty)}).`,
          "LSX_OVER_STOCK_BLOCKED",
          400
        );
      }
      await tx
        .update(productionOrders)
        .set({
          stockedQty: newStocked.toFixed(4),
          stageStatus: newStocked >= Number(lsx.plannedQty) - EPS ? "COMPLETED" : "PARTIAL_STOCKED",
          updatedBy: auth.user.id,
          updatedAt: new Date(),
          version: sql`${productionOrders.version} + 1`,
        })
        .where(eq(productionOrders.id, lsx.id));
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PN_CONFIRM",
      entityType: "GOODS_RECEIPT",
      entityId: receipt.id,
      beforeJson: { status: receipt.status, version: receipt.version },
      afterJson: { status: updated.status, version: updated.version },
    });

    return updated;
  });

  return NextResponse.json({ item: result });
}

export const POST = withApi(handlePOST);
