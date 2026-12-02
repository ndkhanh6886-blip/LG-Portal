import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { deliverySlips, invoices, purchaseOrders } from "@/db/schema";
import { deliverySlipGrossValue, purchaseOrderGrossValue } from "@/lib/accounting/source-value";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { DomainError, dateOnly, parseOrThrow, pgErrorCode, readJson, withApi } from "@/lib/http";

const createInvoiceSchema = z.object({
  direction: z.enum(["AR_CUSTOMER", "AP_SUPPLIER"]),
  deliverySlipId: z.string().uuid().optional().nullable(),
  purchaseOrderId: z.string().uuid().optional().nullable(),
  invoiceNumber: z.string().trim().min(1, "Số hóa đơn là bắt buộc.").max(64),
  invoiceDate: dateOnly,
  invoiceAmount: z.coerce.number().min(0).max(1e14),
  status: z.enum(["NOT_ISSUED", "ISSUED", "ADJUSTED", "REPLACED"]).default("ISSUED"),
  notes: z.string().optional().nullable(),
});

async function handleGET() {
  const auth = await requireAuth("accounting.invoice.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const items = await db
    .select({
      id: invoices.id,
      code: invoices.code,
      direction: invoices.direction,
      deliverySlipId: invoices.deliverySlipId,
      pgCode: deliverySlips.code,
      purchaseOrderId: invoices.purchaseOrderId,
      poCode: purchaseOrders.code,
      invoiceNumber: invoices.invoiceNumber,
      invoiceDate: invoices.invoiceDate,
      invoiceAmount: invoices.invoiceAmount,
      status: invoices.status,
      isAmountMismatch: invoices.isAmountMismatch,
      notes: invoices.notes,
      version: invoices.version,
      createdAt: invoices.createdAt,
    })
    .from(invoices)
    .leftJoin(deliverySlips, eq(invoices.deliverySlipId, deliverySlips.id))
    .leftJoin(purchaseOrders, eq(invoices.purchaseOrderId, purchaseOrders.id))
    .orderBy(desc(invoices.createdAt))
    .limit(50);

  const fileMap = await getFilesByEntityIds("INVOICE_DOC", items.map((i) => i.id));
  return NextResponse.json({
    items: items.map((i) => ({ ...i, files: fileMap.get(i.id) ?? [] })),
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("accounting.invoice.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(createInvoiceSchema, await readJson(req), "Dữ liệu hóa đơn không hợp lệ.");

  // AR invoices reference a PG, AP invoices a PO - never both, never the wrong one.
  if (data.direction === "AR_CUSTOMER" && (!data.deliverySlipId || data.purchaseOrderId)) {
    throw new DomainError("Hóa đơn bán ra phải liên kết đúng 1 Phiếu giao hàng (PG).", "INVALID_SOURCE", 400);
  }
  if (data.direction === "AP_SUPPLIER" && (!data.purchaseOrderId || data.deliverySlipId)) {
    throw new DomainError("Hóa đơn mua vào phải liên kết đúng 1 Đơn mua hàng (PO).", "INVALID_SOURCE", 400);
  }

  try {
    const created = await db.transaction(async (tx) => {
      let expectedAmount: number;
      if (data.deliverySlipId) {
        const pg = await deliverySlipGrossValue(tx, data.deliverySlipId);
        if (pg.status !== "ISSUED" && pg.status !== "RECEIVED") {
          throw new DomainError(`PG ${pg.code} chưa phát hành hoặc đã hủy.`, "SOURCE_NOT_ISSUED", 409);
        }
        expectedAmount = pg.value;
      } else {
        const po = await purchaseOrderGrossValue(tx, data.purchaseOrderId!);
        if (po.status === "DRAFT" || po.status === "CANCELED") {
          throw new DomainError(`PO ${po.code} chưa duyệt hoặc đã hủy.`, "SOURCE_NOT_APPROVED", 409);
        }
        expectedAmount = po.value;
      }
      // Tolerance: 1,000 đ rounding difference (VAT rounding per line on the supplier side).
      const isAmountMismatch = Math.abs(expectedAmount - data.invoiceAmount) > 1000;

      const code = await nextDocumentCode(tx, "INV");
      const [inv] = await tx
        .insert(invoices)
        .values({
          code,
          direction: data.direction,
          deliverySlipId: data.deliverySlipId ?? null,
          purchaseOrderId: data.purchaseOrderId ?? null,
          invoiceNumber: data.invoiceNumber,
          invoiceDate: data.invoiceDate,
          invoiceAmount: data.invoiceAmount.toFixed(2),
          status: data.status,
          isAmountMismatch,
          notes: data.notes ?? null,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();
      if (!inv) throw new Error("Failed to create invoice");

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "INVOICE_CREATE",
        entityType: "INVOICE",
        entityId: inv.id,
        afterJson: { code: inv.code, invoiceNumber: inv.invoiceNumber, isAmountMismatch, expectedAmount },
      });
      return inv;
    });
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      throw new DomainError("Số hóa đơn này đã được ghi nhận trước đó.", "DUPLICATE_INVOICE_NUMBER", 409);
    }
    throw err;
  }
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
