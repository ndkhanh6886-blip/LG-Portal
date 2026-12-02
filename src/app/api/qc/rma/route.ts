import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  goodsReceiptItems,
  goodsReceipts,
  products,
  rmaQcInspections,
  salesOrders,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { normalizeCode } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const createRmaQcSchema = z.object({
  salesOrderId: z.string().uuid(),
  productId: z.string().uuid(),
  locationId: z.string().uuid().optional(),
  lotCode: z.string().max(80).optional().nullable(),
  serialNo: z.string().max(80).optional().nullable(),
  returnedQty: z.coerce.number().positive(),
  passedForRestockQty: z.coerce.number().min(0).default(0),
  repairQty: z.coerce.number().min(0).default(0),
  scrapQty: z.coerce.number().min(0).default(0),
  decision: z.enum(["PENDING", "RESTOCK_APPROVED", "SEND_TO_REPAIR", "SCRAP_QUARANTINE"]),
  createPendingPn: z.boolean().default(true),
  notes: z.string().optional().nullable(),
});

async function handleGET() {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const items = await db
    .select({
      id: rmaQcInspections.id,
      code: rmaQcInspections.code,
      salesOrderId: rmaQcInspections.salesOrderId,
      soCode: salesOrders.code,
      productId: rmaQcInspections.productId,
      sku: products.sku,
      productName: products.name,
      lotCode: rmaQcInspections.lotCodeNorm,
      serialNo: rmaQcInspections.serialNoNorm,
      returnedQty: rmaQcInspections.returnedQty,
      passedForRestockQty: rmaQcInspections.passedForRestockQty,
      repairQty: rmaQcInspections.repairQty,
      scrapQty: rmaQcInspections.scrapQty,
      decision: rmaQcInspections.decision,
      notes: rmaQcInspections.notes,
      createdAt: rmaQcInspections.createdAt,
    })
    .from(rmaQcInspections)
    .innerJoin(salesOrders, eq(rmaQcInspections.salesOrderId, salesOrders.id))
    .innerJoin(products, eq(rmaQcInspections.productId, products.id))
    .orderBy(desc(rmaQcInspections.createdAt))
    .limit(50);

  return NextResponse.json({ items });
}

/**
 * Confirmed Loc Giang rule: Customer Returns (RMA) MUST pass QC inspection BEFORE Warehouse stock-in.
 * When decision === 'RESTOCK_APPROVED' and passedForRestockQty > 0, optionally creates a pending
 * CUSTOMER_RMA Goods Receipt (PN) so Warehouse can confirm and accumulate directly into central stock.
 */
async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createRmaQcSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu đánh giá QC hàng trả không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.passedForRestockQty + data.repairQty + data.scrapQty > data.returnedQty) {
    return NextResponse.json(
      { error: "Tổng SL Đạt nhập lại + Sửa chữa + Hủy không được vượt SL khách trả." },
      { status: 400 }
    );
  }

  const result = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "RMA");
    const [rma] = await tx
      .insert(rmaQcInspections)
      .values({
        code,
        salesOrderId: data.salesOrderId,
        productId: data.productId,
        lotCodeNorm: normalizeCode(data.lotCode),
        serialNoNorm: normalizeCode(data.serialNo),
        returnedQty: data.returnedQty.toFixed(4),
        passedForRestockQty: data.passedForRestockQty.toFixed(4),
        repairQty: data.repairQty.toFixed(4),
        scrapQty: data.scrapQty.toFixed(4),
        decision: data.decision,
        inspectedBy: auth.user.id,
        inspectedAt: new Date(),
        notes: data.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (!rma) throw new Error("Failed to create RMA QC record");

    let pendingPn = null;
    if (
      data.createPendingPn &&
      data.decision === "RESTOCK_APPROVED" &&
      data.passedForRestockQty > 0 &&
      data.locationId
    ) {
      const pnCode = await nextDocumentCode(tx, "PN");
      const todayVn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
        new Date()
      );
      const [pn] = await tx
        .insert(goodsReceipts)
        .values({
          code: pnCode,
          receiptType: "CUSTOMER_RMA",
          locationId: data.locationId,
          sourceRefType: "RMA_QC_INSPECTION",
          sourceRefId: rma.id,
          status: "PENDING_CONFIRM",
          handedOverBy: auth.user.id,
          receiptDate: todayVn,
          notes: `Nhập lại hàng khách trả đã đạt QC (${rma.code})`,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();

      if (pn) {
        await tx.insert(goodsReceiptItems).values({
          goodsReceiptId: pn.id,
          productId: data.productId,
          lotCodeNorm: normalizeCode(data.lotCode),
          serialNoNorm: normalizeCode(data.serialNo),
          quantity: data.passedForRestockQty.toFixed(4),
          unitCost: "0.00",
        });
        pendingPn = pn;
      }
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "RMA_QC_INSPECT",
      entityType: "RMA_QC_INSPECTION",
      entityId: rma.id,
      afterJson: { code: rma.code, decision: rma.decision, pendingPnCode: pendingPn?.code ?? null },
    });

    return { inspection: rma, pendingPn };
  });

  return NextResponse.json(result, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
