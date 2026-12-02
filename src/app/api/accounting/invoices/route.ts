import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { deliverySlipItems, deliverySlips, invoices, purchaseOrders } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";

const createInvoiceSchema = z.object({
  direction: z.enum(["AR_CUSTOMER", "AP_SUPPLIER"]),
  deliverySlipId: z.string().uuid().optional().nullable(),
  purchaseOrderId: z.string().uuid().optional().nullable(),
  invoiceNumber: z.string().trim().min(1, "Số hóa đơn là bắt buộc.").max(64),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  invoiceAmount: z.coerce.number().min(0),
  status: z.enum(["NOT_ISSUED", "ISSUED", "ADJUSTED", "REPLACED"]).default("ISSUED"),
  notes: z.string().optional().nullable(),
});

export async function GET() {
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

export async function POST(req: NextRequest) {
  const auth = await requireAuth("accounting.invoice.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createInvoiceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu hóa đơn không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  let expectedAmount: number | null = null;
  if (data.deliverySlipId) {
    const [sumRow] = await db
      .select({ total: sql<string>`COALESCE(SUM(${deliverySlipItems.lineTotal}), 0)` })
      .from(deliverySlipItems)
      .where(eq(deliverySlipItems.deliverySlipId, data.deliverySlipId));
    expectedAmount = Number(sumRow?.total ?? 0);
  } else if (data.purchaseOrderId) {
    const [po] = await db
      .select({ grandTotal: purchaseOrders.grandTotal })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, data.purchaseOrderId))
      .limit(1);
    if (po) expectedAmount = Number(po.grandTotal);
  }

  const isAmountMismatch =
    expectedAmount !== null && Math.abs(expectedAmount - data.invoiceAmount) > 1000;

  const created = await db.transaction(async (tx) => {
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
      afterJson: { code: inv.code, invoiceNumber: inv.invoiceNumber, isAmountMismatch },
    });
    return inv;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
