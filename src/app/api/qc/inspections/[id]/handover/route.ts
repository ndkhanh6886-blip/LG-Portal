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

const handoverSchema = z.object({
  handoverQty: z.coerce.number().positive("Số lượng bàn giao phải > 0."),
  serialNo: z.string().max(80).optional().nullable(),
  notes: z.string().optional().nullable(),
});

/**
 * QC hands over PASSED quantity to Warehouse as a pending PN (PRODUCTION_FG or PRODUCTION_DEMO).
 * Enforces CB19 (cannot exceed QC passedQty) and CB20 (mandatory Lot/Serial).
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("qc.pn.handover");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = handoverSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu bàn giao không hợp lệ." },
      { status: 400 }
    );
  }

  const [qc] = await db.select().from(qcRecords).where(eq(qcRecords.id, id)).limit(1);
  if (!qc) {
    return NextResponse.json({ error: "Không tìm thấy hồ sơ QC." }, { status: 404 });
  }
  if (qc.overallResult !== "PASSED" || Number(qc.passedQty) <= 0) {
    return NextResponse.json(
      { error: "Chỉ hồ sơ QC Đạt (PASSED) mới được phép lập Phiếu nhập thành phẩm/Demo." },
      { status: 400 }
    );
  }

  const [lsx] = await db
    .select()
    .from(productionOrders)
    .where(eq(productionOrders.id, qc.productionOrderId))
    .limit(1);
  const [prod] = await db.select().from(products).where(eq(products.id, qc.productId)).limit(1);
  if (!lsx || !prod) {
    return NextResponse.json({ error: "Thiếu dữ liệu LSX hoặc sản phẩm." }, { status: 404 });
  }

  // CB19 check: sum of existing non-canceled PN items linked to this QC record + new handoverQty <= passedQty
  const [existingSum] = await db
    .select({
      total: sql<string>`COALESCE(SUM(${goodsReceiptItems.quantity}), 0)`,
    })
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
  if (alreadyHanded + parsed.data.handoverQty > passedLimit) {
    return NextResponse.json(
      {
        error: `CB19: Tổng bàn giao (${alreadyHanded + parsed.data.handoverQty}) vượt số lượng đạt QC (${passedLimit}). Đã chặn xác nhận.`,
        code: "CB19_EXCEEDS_QC_PASSED",
      },
      { status: 400 }
    );
  }

  const lotNorm = normalizeCode(qc.lotCode);
  const serialNorm = normalizeCode(parsed.data.serialNo);
  if (prod.requiresLotSerial && !lotNorm && !serialNorm) {
    return NextResponse.json(
      { error: "CB20: Thiếu Lot/Serial bắt buộc khi bàn giao nhập kho.", code: "CB20_MISSING_LOT_SERIAL" },
      { status: 400 }
    );
  }

  const todayVn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
    new Date()
  );

  const pn = await db.transaction(async (tx) => {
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
        notes: parsed.data.notes ?? `Bàn giao từ ${qc.code} (${lsx.code})`,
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
      quantity: parsed.data.handoverQty.toFixed(4),
      unitCost: "0.00",
    });

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "QC_HANDOVER_PN",
      entityType: "GOODS_RECEIPT",
      entityId: receipt.id,
      afterJson: { pnCode, receiptType, qcCode: qc.code, qty: parsed.data.handoverQty },
    });

    return receipt;
  });

  return NextResponse.json({ item: pn }, { status: 201 });
}
