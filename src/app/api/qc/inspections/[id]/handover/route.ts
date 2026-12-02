import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  goodsReceiptItems,
  goodsReceipts,
  productionOrders,
  products,
  qcRecords,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { normalizeCode } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";

const handoverSchema = z.object({
  handoverQty: z.coerce.number().positive("Số lượng bàn giao phải > 0."),
  serialNo: z.string().max(80).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
});

/**
 * QC hands over PASSED quantity to Warehouse as a pending PN (PRODUCTION_FG or PRODUCTION_DEMO).
 * Enforces CB19 (cannot exceed QC passedQty) and CB20 (mandatory Lot/Serial).
 */
async function handlePOST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("qc.pn.handover");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "hồ sơ QC");
  const data = parseOrThrow(handoverSchema, await readJson(req), "Dữ liệu bàn giao không hợp lệ.");

  const todayVn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());

  // Lock the QC record so two concurrent handovers cannot both pass the CB19 cumulative check.
  const pn = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM qc_records WHERE id = ${id} FOR UPDATE`);
    const [qc] = await tx.select().from(qcRecords).where(eq(qcRecords.id, id)).limit(1);
    if (!qc) throw new DomainError("Không tìm thấy hồ sơ QC.", "NOT_FOUND", 404);
    if (qc.overallResult !== "PASSED" || Number(qc.passedQty) <= 0) {
      throw new DomainError(
        "Chỉ hồ sơ QC Đạt (PASSED) mới được phép lập Phiếu nhập thành phẩm/Demo.",
        "QC_NOT_PASSED",
        400
      );
    }

    const [lsx] = await tx.select().from(productionOrders).where(eq(productionOrders.id, qc.productionOrderId)).limit(1);
    const [prod] = await tx.select().from(products).where(eq(products.id, qc.productId)).limit(1);
    if (!lsx || !prod) throw new DomainError("Thiếu dữ liệu LSX hoặc sản phẩm.", "NOT_FOUND", 404);
    if (lsx.stageStatus === "CANCELED") {
      throw new DomainError(`LSX ${lsx.code} đã hủy, không thể bàn giao nhập kho.`, "LSX_CANCELED", 409);
    }

    // CB19: non-canceled PNs already handed over for this QC record + this one <= passedQty.
    const [existingSum] = await tx
      .select({ total: sql<string>`COALESCE(SUM(${goodsReceiptItems.quantity}), 0)` })
      .from(goodsReceiptItems)
      .innerJoin(goodsReceipts, eq(goodsReceiptItems.goodsReceiptId, goodsReceipts.id))
      .where(
        and(
          eq(goodsReceipts.sourceRefType, "QC_RECORD"),
          eq(goodsReceipts.sourceRefId, qc.id),
          sql`${goodsReceipts.status} <> 'CANCELED'`
        )
      );
    const alreadyHanded = Number(existingSum?.total ?? 0);
    const passedLimit = Number(qc.passedQty);
    if (alreadyHanded + data.handoverQty > passedLimit + 0.0001) {
      throw new DomainError(
        `CB19: Tổng bàn giao (${alreadyHanded + data.handoverQty}) vượt số lượng đạt QC (${passedLimit}). Đã chặn xác nhận.`,
        "CB19_EXCEEDS_QC_PASSED",
        400
      );
    }

    const lotNorm = normalizeCode(qc.lotCode);
    const serialNorm = normalizeCode(data.serialNo);
    if (prod.requiresLotSerial && !lotNorm && !serialNorm) {
      throw new DomainError("CB20: Thiếu Lot/Serial bắt buộc khi bàn giao nhập kho.", "CB20_MISSING_LOT_SERIAL", 400);
    }

    const pnCode = await nextDocumentCode(tx, "PN");
    const receiptType = lsx.orderKind === "DEMO" ? "PRODUCTION_DEMO" : "PRODUCTION_FG";
    const [receipt] = await tx
      .insert(goodsReceipts)
      .values({
        code: pnCode,
        receiptType,
        locationId: lsx.locationId,
        sourceRefType: "QC_RECORD",
        sourceRefId: qc.id,
        status: "PENDING_CONFIRM",
        handedOverBy: auth.user.id,
        receiptDate: todayVn,
        notes: data.notes ?? `Bàn giao từ ${qc.code} (${lsx.code})`,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();
    if (!receipt) throw new Error("Failed to create handover PN");

    await tx.insert(goodsReceiptItems).values({
      goodsReceiptId: receipt.id,
      productId: qc.productId,
      lotCodeNorm: lotNorm,
      serialNoNorm: serialNorm,
      manufactureDate: todayVn,
      quantity: data.handoverQty.toFixed(4),
      unitCost: "0.00",
    });

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "QC_HANDOVER_PN",
      entityType: "GOODS_RECEIPT",
      entityId: receipt.id,
      afterJson: { pnCode, receiptType, qcCode: qc.code, qty: data.handoverQty },
    });
    return receipt;
  });

  return NextResponse.json({ item: pn }, { status: 201 });
}

export const POST = withApi(handlePOST);
