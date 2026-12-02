import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  deptReturnRequests,
  goodsReceiptItems,
  goodsReceipts,
  productionOrders,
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

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("warehouse.pn.confirm");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Thiếu version xác nhận." }, { status: 400 });
  }

  const parsed = confirmSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Version không hợp lệ." }, { status: 400 });
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [receipt] = await tx
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.id, id))
        .limit(1);

      if (!receipt) {
        throw new InventoryError("Không tìm thấy phiếu nhập kho.", "NOT_FOUND", 404);
      }
      if (receipt.status === "CONFIRMED") {
        throw new InventoryError("Phiếu nhập đã được Kho xác nhận trước đó.", "ALREADY_CONFIRMED", 409);
      }
      if (receipt.status === "CANCELED") {
        throw new InventoryError("Không thể xác nhận phiếu nhập đã hủy.", "CANCELED", 400);
      }

      const lines = await tx
        .select()
        .from(goodsReceiptItems)
        .where(eq(goodsReceiptItems.goodsReceiptId, id));

      if (lines.length === 0) {
        throw new InventoryError("Phiếu nhập không có dòng hàng nào.", "EMPTY_ITEMS", 400);
      }

      // Enforce confirmed Loc Giang rule: CUSTOMER_RMA must have passed QC inspection BEFORE stock-in
      if (receipt.receiptType === "CUSTOMER_RMA") {
        if (!receipt.sourceRefId) {
          throw new InventoryError(
            "PN Khách trả thiếu liên kết hồ sơ QC đánh giá chất lượng trước khi nhập kho.",
            "RMA_QC_REQUIRED",
            400
          );
        }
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

        const totalIncoming = lines.reduce((sum, l) => sum + Number(l.quantity), 0);
        if (totalIncoming > Number(rmaQc.passedForRestockQty)) {
          throw new InventoryError(
            `CB19: Tổng nhập (${totalIncoming}) vượt số lượng QC duyệt nhập lại (${rmaQc.passedForRestockQty}).`,
            "CB19_EXCEEDS_QC_PASSED",
            400
          );
        }
      }

      // Optimistic locking update BEFORE moving stock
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
        .where(and(eq(goodsReceipts.id, id), eq(goodsReceipts.version, parsed.data.version)))
        .returning();

      if (!updated) {
        throw new InventoryError(
          "Phiếu nhập vừa bị thay đổi bởi người khác (409 Conflict). Vui lòng tải lại.",
          "VERSION_CONFLICT",
          409
        );
      }

      const movementType = RECEIPT_TO_MOVEMENT[receipt.receiptType] ?? "IN_PO";

      // If DEPT_NVL_RETURN, deduct from dept_material_balances AND add into central warehouse atomically
      let returnDeptId: string | null = null;
      if (receipt.receiptType === "DEPT_NVL_RETURN" && receipt.sourceRefId) {
        const [retReq] = await tx
          .select()
          .from(deptReturnRequests)
          .where(eq(deptReturnRequests.id, receipt.sourceRefId))
          .limit(1);
        if (retReq) {
          returnDeptId = retReq.departmentId;
          await tx
            .update(deptReturnRequests)
            .set({ status: "COMPLETED", goodsReceiptId: receipt.id, updatedAt: new Date() })
            .where(eq(deptReturnRequests.id, retReq.id));
        }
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

        // Accumulate directly into central warehouse stock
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

      // Cross-module Sync #1: If PN is linked to a PO, update purchase_order_items.receivedQty & PO status
      if (receipt.purchaseOrderId) {
        const poLines = await tx
          .select()
          .from(purchaseOrderItems)
          .where(eq(purchaseOrderItems.purchaseOrderId, receipt.purchaseOrderId));

        for (const line of lines) {
          const match = poLines.find((pl) => pl.productId === line.productId);
          if (match) {
            const newRecv = Number(match.receivedQty) + Number(line.quantity);
            match.receivedQty = newRecv.toFixed(4);
            await tx
              .update(purchaseOrderItems)
              .set({ receivedQty: newRecv.toFixed(4) })
              .where(eq(purchaseOrderItems.id, match.id));
          }
        }

        const allReceived =
          poLines.length > 0 &&
          poLines.every((pl) => Number(pl.receivedQty) >= Number(pl.quantity));
        await tx
          .update(purchaseOrders)
          .set({
            status: allReceived ? "COMPLETED" : "PARTIAL_RECEIVED",
            updatedBy: auth.user.id,
            updatedAt: new Date(),
            version: sql`${purchaseOrders.version} + 1`,
          })
          .where(eq(purchaseOrders.id, receipt.purchaseOrderId));
      }

      // Cross-module Sync #2: If PN is PRODUCTION_FG / PRODUCTION_DEMO linked to QC_RECORD, update LSX stockedQty & stageStatus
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

        if (qc) {
          const [lsx] = await tx
            .select()
            .from(productionOrders)
            .where(eq(productionOrders.id, qc.productionOrderId))
            .limit(1);

          if (lsx) {
            const totalAdded = lines.reduce((sum, l) => sum + Number(l.quantity), 0);
            const newStocked = Number(lsx.stockedQty) + totalAdded;
            const nextStage =
              newStocked >= Number(lsx.plannedQty) ? "COMPLETED" : "PARTIAL_STOCKED";
            await tx
              .update(productionOrders)
              .set({
                stockedQty: newStocked.toFixed(4),
                stageStatus: nextStage,
                updatedBy: auth.user.id,
                updatedAt: new Date(),
                version: sql`${productionOrders.version} + 1`,
              })
              .where(eq(productionOrders.id, lsx.id));
          }
        }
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
  } catch (err) {
    if (err instanceof InventoryError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    throw err;
  }
}
