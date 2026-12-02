import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { z } from "zod";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  partners,
  products,
  quotationItems,
  quotations,
  salesOrderItems,
  salesOrders,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { computeDocumentTotals } from "@/lib/commerce/pricing";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, withApi } from "@/lib/http";

const lineSchema = z.object({
  productId: z.string().uuid(),
  unit: z.string().trim().min(1).max(32),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().min(0).default(0),
  notes: z.string().optional().nullable(),
});

const createSoSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create").default("create"),
    partnerId: z.string().uuid(),
    orderType: z.enum(["STANDARD", "DEMO", "RETURN_RMA", "COMPENSATION"]).default("STANDARD"),
    vatRate: z.coerce.number().min(0).max(100).default(10),
    taxInclusive: z.boolean().default(false),
    paymentTermDays: z.coerce.number().int().min(0).max(365).default(30),
    notes: z.string().optional().nullable(),
    items: z.array(lineSchema).min(1, "Đơn hàng cần ít nhất 1 dòng hàng."),
  }),
  z.object({
    mode: z.literal("from_quotation"),
    quotationId: z.string().uuid(),
    orderType: z.enum(["STANDARD", "DEMO", "RETURN_RMA", "COMPENSATION"]).default("STANDARD"),
  }),
  z.object({
    mode: z.literal("duplicate"),
    sourceOrderId: z.string().uuid(),
  }),
]);

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("sales.so.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const partnerId = (searchParams.get("partnerId") ?? "").trim();
  const productId = (searchParams.get("productId") ?? "").trim();
  const orderType = (searchParams.get("orderType") ?? "").trim();
  const fulfillmentStatus = (searchParams.get("fulfillmentStatus") ?? "").trim();
  const fromDate = (searchParams.get("fromDate") ?? "").trim();
  const toDate = (searchParams.get("toDate") ?? "").trim();
  const format = (searchParams.get("format") ?? "json").toLowerCase();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const conditions = [];
  if (partnerId) conditions.push(eq(salesOrders.partnerId, partnerId));
  if (orderType) conditions.push(eq(salesOrders.orderType, orderType));
  if (fulfillmentStatus) conditions.push(eq(salesOrders.fulfillmentStatus, fulfillmentStatus));
  if (fromDate) conditions.push(gte(salesOrders.createdAt, new Date(`${fromDate}T00:00:00+07:00`)));
  if (toDate) conditions.push(lte(salesOrders.createdAt, new Date(`${toDate}T23:59:59+07:00`)));
  if (productId) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM sales_order_items soi WHERE soi.sales_order_id = ${salesOrders.id} AND soi.product_id = ${productId})`
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(salesOrders)
    .where(whereClause);

  const rows = await db
    .select({
      id: salesOrders.id,
      code: salesOrders.code,
      quotationId: salesOrders.quotationId,
      partnerId: salesOrders.partnerId,
      partnerName: partners.name,
      orderType: salesOrders.orderType,
      approvalStatus: salesOrders.approvalStatus,
      fulfillmentStatus: salesOrders.fulfillmentStatus,
      isLocked: salesOrders.isLocked,
      taxInclusive: salesOrders.taxInclusive,
      subtotal: salesOrders.subtotal,
      vatRate: salesOrders.vatRate,
      vatAmount: salesOrders.vatAmount,
      grandTotal: salesOrders.grandTotal,
      paymentTermDays: salesOrders.paymentTermDays,
      notes: salesOrders.notes,
      statusReason: salesOrders.statusReason,
      version: salesOrders.version,
      createdAt: salesOrders.createdAt,
    })
    .from(salesOrders)
    .innerJoin(partners, eq(salesOrders.partnerId, partners.id))
    .where(whereClause)
    .orderBy(desc(salesOrders.createdAt))
    .limit(format === "xlsx" ? 5000 : pageSize)
    .offset(format === "xlsx" ? 0 : (page - 1) * pageSize);

  const ids = rows.map((r) => r.id);
  const lines =
    ids.length === 0
      ? []
      : await db
          .select({
            id: salesOrderItems.id,
            salesOrderId: salesOrderItems.salesOrderId,
            lineNo: salesOrderItems.lineNo,
            productId: salesOrderItems.productId,
            sku: products.sku,
            productName: products.name,
            manufacturer: products.manufacturer,
            originCountry: products.originCountry,
            warrantyMonths: products.warrantyMonths,
            specs: products.specs,
            standardAccessories: products.standardAccessories,
            unit: salesOrderItems.unit,
            quantity: salesOrderItems.quantity,
            deliveredQty: salesOrderItems.deliveredQty,
            unitPrice: salesOrderItems.unitPrice,
            lineTotal: salesOrderItems.lineTotal,
          })
          .from(salesOrderItems)
          .innerJoin(products, eq(salesOrderItems.productId, products.id))
          .where(inArray(salesOrderItems.salesOrderId, ids));

  const linesBySo = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesBySo.get(l.salesOrderId) ?? [];
    arr.push(l);
    linesBySo.set(l.salesOrderId, arr);
  }

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("DonHang_SO");
    ws.addRow([
      "Mã SO",
      "Khách hàng",
      "Loại đơn",
      "Trạng thái duyệt",
      "Trạng thái giao",
      "Tiền hàng",
      "Tiền VAT",
      "Tổng cộng",
      "Ngày tạo",
    ]);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow([
        r.code,
        r.partnerName,
        r.orderType,
        r.approvalStatus,
        r.fulfillmentStatus,
        Number(r.subtotal),
        Number(r.vatAmount),
        Number(r.grandTotal),
        new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(r.createdAt),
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
        "Content-Disposition": `attachment; filename="LocGiang_DonHang_${todayVn}.xlsx"`,
      },
    });
  }

  return NextResponse.json({
    items: rows.map((r) => ({ ...r, items: linesBySo.get(r.id) ?? [] })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("sales.so.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const normalized =
    typeof raw === "object" && raw !== null && !("mode" in raw) ? { mode: "create", ...raw } : raw;
  const parsed = createSoSchema.safeParse(normalized);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu đơn hàng không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;

  if (data.mode === "from_quotation") {
    const converted = await db.transaction(async (tx) => {
      // Lock the quotation: two concurrent conversions must not both create an SO.
      await tx.execute(sql`SELECT id FROM quotations WHERE id = ${data.quotationId} FOR UPDATE`);
      const [qt] = await tx
        .select()
        .from(quotations)
        .where(eq(quotations.id, data.quotationId))
        .limit(1);
      if (!qt) return null;
      if (["ACCEPTED", "REJECTED", "EXPIRED", "CANCELED"].includes(qt.status)) {
        throw new DomainError(
          `Báo giá ${qt.code} đang ở trạng thái ${qt.status}, không thể chuyển thành đơn hàng.`,
          "QT_NOT_CONVERTIBLE",
          409
        );
      }
      const todayVn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
      if (qt.validUntil && qt.validUntil < todayVn) {
        throw new DomainError(
          `Báo giá ${qt.code} đã hết hiệu lực từ ${qt.validUntil}. Vui lòng lập báo giá mới.`,
          "QT_EXPIRED",
          409
        );
      }

      const qtLines = await tx
        .select()
        .from(quotationItems)
        .where(eq(quotationItems.quotationId, qt.id));

      const needsApproval = data.orderType === "COMPENSATION" || data.orderType === "DEMO";
      const code = await nextDocumentCode(tx, "SO");
      const [so] = await tx
        .insert(salesOrders)
        .values({
          code,
          quotationId: qt.id,
          partnerId: qt.partnerId,
          salesRepId: auth.user.id,
          orderType: data.orderType,
          approvalStatus: needsApproval ? "PENDING" : "NOT_REQUIRED",
          fulfillmentStatus: "UNDELIVERED",
          taxInclusive: qt.taxInclusive,
          subtotal: qt.subtotal,
          vatRate: qt.vatRate,
          vatAmount: qt.vatAmount,
          grandTotal: qt.grandTotal,
          notes: qt.notes,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();

      if (!so) throw new Error("Failed to convert quotation to SO");

      if (qtLines.length > 0) {
        await tx.insert(salesOrderItems).values(
          qtLines.map((l) => ({
            salesOrderId: so.id,
            lineNo: l.lineNo,
            productId: l.productId,
            unit: l.unit,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
            notes: l.notes,
          }))
        );
      }

      await tx
        .update(quotations)
        .set({
          status: "ACCEPTED",
          updatedBy: auth.user.id,
          updatedAt: new Date(),
          version: sql`${quotations.version} + 1`,
        })
        .where(eq(quotations.id, qt.id));

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "SO_CREATE_FROM_QT",
        entityType: "SALES_ORDER",
        entityId: so.id,
        afterJson: { code: so.code, fromQuotation: qt.code, orderType: so.orderType },
      });

      return so;
    });

    if (!converted) {
      return NextResponse.json({ error: "Không tìm thấy báo giá gốc." }, { status: 404 });
    }
    return NextResponse.json({ item: converted }, { status: 201 });
  }

  if (data.mode === "duplicate") {
    const dup = await db.transaction(async (tx) => {
      const [src] = await tx
        .select()
        .from(salesOrders)
        .where(eq(salesOrders.id, data.sourceOrderId))
        .limit(1);
      if (!src) return null;

      const srcLines = await tx
        .select()
        .from(salesOrderItems)
        .where(eq(salesOrderItems.salesOrderId, src.id));

      const needsApproval = src.orderType === "COMPENSATION" || src.orderType === "DEMO";
      const code = await nextDocumentCode(tx, "SO");
      const [so] = await tx
        .insert(salesOrders)
        .values({
          code,
          partnerId: src.partnerId,
          salesRepId: auth.user.id,
          orderType: src.orderType,
          approvalStatus: needsApproval ? "PENDING" : "NOT_REQUIRED",
          fulfillmentStatus: "UNDELIVERED",
          isLocked: false,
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

      if (!so) throw new Error("Failed to duplicate SO");

      if (srcLines.length > 0) {
        await tx.insert(salesOrderItems).values(
          srcLines.map((l) => ({
            salesOrderId: so.id,
            lineNo: l.lineNo,
            productId: l.productId,
            unit: l.unit,
            quantity: l.quantity,
            deliveredQty: "0",
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
            notes: l.notes,
          }))
        );
      }

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "SO_DUPLICATE",
        entityType: "SALES_ORDER",
        entityId: so.id,
        afterJson: { code: so.code, duplicatedFrom: src.code },
      });

      return so;
    });

    if (!dup) {
      return NextResponse.json({ error: "Không tìm thấy đơn hàng gốc để nhân đôi." }, { status: 404 });
    }
    return NextResponse.json({ item: dup }, { status: 201 });
  }

  // Direct create SO
  const totals = computeDocumentTotals(data.items, data.vatRate, data.taxInclusive);
  const needsApproval = data.orderType === "COMPENSATION" || data.orderType === "DEMO";

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "SO");
    const [so] = await tx
      .insert(salesOrders)
      .values({
        code,
        partnerId: data.partnerId,
        salesRepId: auth.user.id,
        orderType: data.orderType,
        approvalStatus: needsApproval ? "PENDING" : "NOT_REQUIRED",
        fulfillmentStatus: "UNDELIVERED",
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

    if (!so) throw new Error("Failed to create SO");

    await tx.insert(salesOrderItems).values(
      data.items.map((item, idx) => ({
        salesOrderId: so.id,
        lineNo: idx + 1,
        productId: item.productId,
        unit: item.unit,
        quantity: item.quantity.toFixed(4),
        unitPrice: item.unitPrice.toFixed(2),
        lineTotal: (totals.lines[idx]?.lineTotal ?? 0).toFixed(2),
        notes: item.notes ?? null,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "SO_CREATE",
      entityType: "SALES_ORDER",
      entityId: so.id,
      afterJson: { code: so.code, orderType: so.orderType, grandTotal: so.grandTotal },
    });

    return so;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
