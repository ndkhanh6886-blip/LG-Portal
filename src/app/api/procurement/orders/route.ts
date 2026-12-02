import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { z } from "zod";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  partners,
  products,
  purchaseOrderItems,
  purchaseOrders,
  purchaseRequestItems,
  purchaseRequests,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { computeDocumentTotals } from "@/lib/commerce/pricing";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const poLineSchema = z.object({
  productId: z.string().uuid(),
  purchaseRequestItemId: z.string().uuid().optional().nullable(),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().min(0).default(0),
  notes: z.string().optional().nullable(),
});

const createPoSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create").default("create"),
    supplierId: z.string().uuid(),
    purchasePurpose: z.enum(["PRODUCTION", "RD", "OEM"]),
    expectedDeliveryDate: z.string().optional().nullable(),
    vatRate: z.coerce.number().min(0).max(100).default(10),
    taxInclusive: z.boolean().default(false),
    paymentTermDays: z.coerce.number().int().min(0).max(365).default(30),
    notes: z.string().optional().nullable(),
    items: z.array(poLineSchema).min(1, "Đơn mua hàng (PO) cần ít nhất 1 dòng hàng."),
  }),
  z.object({
    mode: z.literal("duplicate"),
    sourcePurchaseOrderId: z.string().uuid(),
  }),
]);

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("procurement.po.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const supplierId = (searchParams.get("supplierId") ?? "").trim();
  const productId = (searchParams.get("productId") ?? "").trim();
  const fromDate = (searchParams.get("fromDate") ?? "").trim();
  const toDate = (searchParams.get("toDate") ?? "").trim();
  const format = (searchParams.get("format") ?? "json").toLowerCase();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const conditions = [];
  if (supplierId) conditions.push(eq(purchaseOrders.supplierId, supplierId));
  if (fromDate) conditions.push(gte(purchaseOrders.createdAt, new Date(`${fromDate}T00:00:00+07:00`)));
  if (toDate) conditions.push(lte(purchaseOrders.createdAt, new Date(`${toDate}T23:59:59+07:00`)));
  if (productId) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM purchase_order_items poi WHERE poi.purchase_order_id = ${purchaseOrders.id} AND poi.product_id = ${productId})`
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(purchaseOrders)
    .where(whereClause);

  const rows = await db
    .select({
      id: purchaseOrders.id,
      code: purchaseOrders.code,
      supplierId: purchaseOrders.supplierId,
      supplierName: partners.name,
      purchasePurpose: purchaseOrders.purchasePurpose,
      expectedDeliveryDate: purchaseOrders.expectedDeliveryDate,
      status: purchaseOrders.status,
      subtotal: purchaseOrders.subtotal,
      vatRate: purchaseOrders.vatRate,
      vatAmount: purchaseOrders.vatAmount,
      grandTotal: purchaseOrders.grandTotal,
      paymentTermDays: purchaseOrders.paymentTermDays,
      notes: purchaseOrders.notes,
      statusReason: purchaseOrders.statusReason,
      version: purchaseOrders.version,
      createdAt: purchaseOrders.createdAt,
    })
    .from(purchaseOrders)
    .innerJoin(partners, eq(purchaseOrders.supplierId, partners.id))
    .where(whereClause)
    .orderBy(desc(purchaseOrders.createdAt))
    .limit(format === "xlsx" ? 5000 : pageSize)
    .offset(format === "xlsx" ? 0 : (page - 1) * pageSize);

  const ids = rows.map((r) => r.id);
  const lines =
    ids.length === 0
      ? []
      : await db
          .select({
            id: purchaseOrderItems.id,
            purchaseOrderId: purchaseOrderItems.purchaseOrderId,
            productId: purchaseOrderItems.productId,
            sku: products.sku,
            productName: products.name,
            unit: products.unit,
            quantity: purchaseOrderItems.quantity,
            receivedQty: purchaseOrderItems.receivedQty,
            unitPrice: purchaseOrderItems.unitPrice,
            lineTotal: purchaseOrderItems.lineTotal,
          })
          .from(purchaseOrderItems)
          .innerJoin(products, eq(purchaseOrderItems.productId, products.id))
          .where(inArray(purchaseOrderItems.purchaseOrderId, ids));

  const linesByPo = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesByPo.get(l.purchaseOrderId) ?? [];
    arr.push(l);
    linesByPo.set(l.purchaseOrderId, arr);
  }

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("DonMuaHang_PO");
    ws.addRow([
      "Mã PO",
      "Nhà cung cấp",
      "Mục đích",
      "Ngày giao dự kiến",
      "Trạng thái",
      "Tiền hàng",
      "Tiền VAT",
      "Tổng cộng",
    ]);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow([
        r.code,
        r.supplierName,
        r.purchasePurpose,
        r.expectedDeliveryDate || "",
        r.status,
        Number(r.subtotal),
        Number(r.vatAmount),
        Number(r.grandTotal),
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    const todayVn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
      new Date()
    );
    return new NextResponse(new Uint8Array(buf as ArrayBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="LocGiang_PO_${todayVn}.xlsx"`,
      },
    });
  }

  return NextResponse.json({
    items: rows.map((r) => ({ ...r, items: linesByPo.get(r.id) ?? [] })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("procurement.po.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const normalized =
    typeof raw === "object" && raw !== null && !("mode" in raw) ? { mode: "create", ...raw } : raw;
  const parsed = createPoSchema.safeParse(normalized);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu PO không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.mode === "duplicate") {
    const dup = await db.transaction(async (tx) => {
      const [src] = await tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, data.sourcePurchaseOrderId))
        .limit(1);
      if (!src) return null;

      const srcLines = await tx
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.purchaseOrderId, src.id));

      const code = await nextDocumentCode(tx, "PO");
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          code,
          supplierId: src.supplierId,
          purchasePurpose: src.purchasePurpose,
          expectedDeliveryDate: src.expectedDeliveryDate,
          status: "DRAFT",
          taxInclusive: src.taxInclusive,
          subtotal: src.subtotal,
          vatRate: src.vatRate,
          vatAmount: src.vatAmount,
          grandTotal: src.grandTotal,
          paymentTermDays: src.paymentTermDays,
          duplicatedFromId: src.id,
          notes: src.notes,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();

      if (!po) throw new Error("Failed to duplicate PO");

      if (srcLines.length > 0) {
        await tx.insert(purchaseOrderItems).values(
          srcLines.map((l) => ({
            purchaseOrderId: po.id,
            productId: l.productId,
            quantity: l.quantity,
            receivedQty: "0",
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
            notes: l.notes,
          }))
        );
      }

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "PO_DUPLICATE",
        entityType: "PURCHASE_ORDER",
        entityId: po.id,
        afterJson: { code: po.code, duplicatedFrom: src.code },
      });
      return po;
    });

    if (!dup) {
      return NextResponse.json({ error: "Không tìm thấy PO gốc để nhân đôi." }, { status: 404 });
    }
    return NextResponse.json({ item: dup }, { status: 201 });
  }

  // Guard: Every linked PR item MUST belong to a Manager-approved PR
  const linkedPrItemIds = data.items
    .map((i) => i.purchaseRequestItemId)
    .filter((id): id is string => Boolean(id));
  if (linkedPrItemIds.length > 0) {
    const prChecks = await db
      .select({
        prItemId: purchaseRequestItems.id,
        prCode: purchaseRequests.code,
        prStatus: purchaseRequests.status,
      })
      .from(purchaseRequestItems)
      .innerJoin(purchaseRequests, eq(purchaseRequestItems.purchaseRequestId, purchaseRequests.id))
      .where(inArray(purchaseRequestItems.id, linkedPrItemIds));

    for (const chk of prChecks) {
      if (!["APPROVED", "PARTIAL_ISSUED"].includes(chk.prStatus)) {
        return NextResponse.json(
          {
            error: `Không thể lập PO từ phiếu đề xuất ${chk.prCode} chưa được Quản lý duyệt (trạng thái: ${chk.prStatus}).`,
            code: "PR_NOT_APPROVED",
          },
          { status: 400 }
        );
      }
    }
  }

  const totals = computeDocumentTotals(data.items, data.vatRate, data.taxInclusive);

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "PO");
    const [po] = await tx
      .insert(purchaseOrders)
      .values({
        code,
        supplierId: data.supplierId,
        purchasePurpose: data.purchasePurpose,
        expectedDeliveryDate: data.expectedDeliveryDate ?? null,
        status: "DRAFT",
        taxInclusive: data.taxInclusive,
        subtotal: totals.subtotal.toFixed(2),
        vatRate: totals.vatRate.toFixed(2),
        vatAmount: totals.vatAmount.toFixed(2),
        grandTotal: totals.grandTotal.toFixed(2),
        paymentTermDays: data.paymentTermDays,
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!po) throw new Error("Failed to create PO");

    await tx.insert(purchaseOrderItems).values(
      data.items.map((item, idx) => ({
        purchaseOrderId: po.id,
        purchaseRequestItemId: item.purchaseRequestItemId ?? null,
        productId: item.productId,
        quantity: item.quantity.toFixed(4),
        unitPrice: item.unitPrice.toFixed(2),
        lineTotal: (totals.lines[idx]?.lineTotal ?? 0).toFixed(2),
        notes: item.notes ?? null,
      }))
    );

    // Update orderedQty on linked PR items
    for (const item of data.items) {
      if (item.purchaseRequestItemId) {
        await tx
          .update(purchaseRequestItems)
          .set({
            orderedQty: sql`${purchaseRequestItems.orderedQty} + ${item.quantity.toFixed(4)}`,
          })
          .where(eq(purchaseRequestItems.id, item.purchaseRequestItemId));
      }
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PO_CREATE",
      entityType: "PURCHASE_ORDER",
      entityId: po.id,
      afterJson: { code: po.code, grandTotal: po.grandTotal },
    });
    return po;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
