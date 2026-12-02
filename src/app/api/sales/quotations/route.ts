import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { z } from "zod";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { partners, products, quotationItems, quotations } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { computeDocumentTotals } from "@/lib/commerce/pricing";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const lineSchema = z.object({
  productId: z.string().uuid(),
  unit: z.string().trim().min(1).max(32),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().min(0).default(0),
  notes: z.string().optional().nullable(),
});

const createQuotationSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create").default("create"),
    partnerId: z.string().uuid(),
    validUntil: z.string().optional().nullable(),
    vatRate: z.coerce.number().min(0).max(100).default(10),
    taxInclusive: z.boolean().default(false),
    notes: z.string().optional().nullable(),
    items: z.array(lineSchema).min(1, "Báo giá cần ít nhất 1 dòng hàng."),
  }),
  z.object({
    mode: z.literal("duplicate"),
    sourceQuotationId: z.string().uuid(),
  }),
]);

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("sales.qt.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const partnerId = (searchParams.get("partnerId") ?? "").trim();
  const productId = (searchParams.get("productId") ?? "").trim();
  const fromDate = (searchParams.get("fromDate") ?? "").trim();
  const toDate = (searchParams.get("toDate") ?? "").trim();
  const format = (searchParams.get("format") ?? "json").toLowerCase();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const conditions = [];
  if (partnerId) conditions.push(eq(quotations.partnerId, partnerId));
  if (fromDate) conditions.push(gte(quotations.createdAt, new Date(`${fromDate}T00:00:00+07:00`)));
  if (toDate) conditions.push(lte(quotations.createdAt, new Date(`${toDate}T23:59:59+07:00`)));
  if (productId) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM quotation_items qi WHERE qi.quotation_id = ${quotations.id} AND qi.product_id = ${productId})`
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(quotations)
    .where(whereClause);

  const rows = await db
    .select({
      id: quotations.id,
      code: quotations.code,
      partnerId: quotations.partnerId,
      partnerName: partners.name,
      validUntil: quotations.validUntil,
      taxInclusive: quotations.taxInclusive,
      subtotal: quotations.subtotal,
      vatRate: quotations.vatRate,
      vatAmount: quotations.vatAmount,
      grandTotal: quotations.grandTotal,
      status: quotations.status,
      notes: quotations.notes,
      version: quotations.version,
      createdAt: quotations.createdAt,
    })
    .from(quotations)
    .innerJoin(partners, eq(quotations.partnerId, partners.id))
    .where(whereClause)
    .orderBy(desc(quotations.createdAt))
    .limit(format === "xlsx" ? 5000 : pageSize)
    .offset(format === "xlsx" ? 0 : (page - 1) * pageSize);

  const ids = rows.map((r) => r.id);
  const lines =
    ids.length === 0
      ? []
      : await db
          .select({
            id: quotationItems.id,
            quotationId: quotationItems.quotationId,
            lineNo: quotationItems.lineNo,
            productId: quotationItems.productId,
            sku: products.sku,
            productName: products.name,
            manufacturer: products.manufacturer,
            originCountry: products.originCountry,
            warrantyMonths: products.warrantyMonths,
            specs: products.specs,
            standardAccessories: products.standardAccessories,
            unit: quotationItems.unit,
            quantity: quotationItems.quantity,
            unitPrice: quotationItems.unitPrice,
            lineTotal: quotationItems.lineTotal,
            notes: quotationItems.notes,
          })
          .from(quotationItems)
          .innerJoin(products, eq(quotationItems.productId, products.id))
          .where(inArray(quotationItems.quotationId, ids));

  const linesByQt = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesByQt.get(l.quotationId) ?? [];
    arr.push(l);
    linesByQt.set(l.quotationId, arr);
  }

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BaoGia_QT");
    ws.addRow([
      "Mã QT",
      "Khách hàng",
      "Trạng thái",
      "Tiền hàng",
      "VAT (%)",
      "Tiền VAT",
      "Tổng cộng",
      "Ngày tạo",
    ]);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow([
        r.code,
        r.partnerName,
        r.status,
        Number(r.subtotal),
        Number(r.vatRate),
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
        "Content-Disposition": `attachment; filename="LocGiang_BaoGia_${todayVn}.xlsx"`,
      },
    });
  }

  return NextResponse.json({
    items: rows.map((r) => ({ ...r, items: linesByQt.get(r.id) ?? [] })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("sales.qt.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const normalized =
    typeof raw === "object" && raw !== null && !("mode" in raw) ? { mode: "create", ...raw } : raw;
  const parsed = createQuotationSchema.safeParse(normalized);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu báo giá không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;

  if (data.mode === "duplicate") {
    const duplicated = await db.transaction(async (tx) => {
      const [src] = await tx
        .select()
        .from(quotations)
        .where(eq(quotations.id, data.sourceQuotationId))
        .limit(1);
      if (!src) return null;

      const srcItems = await tx
        .select()
        .from(quotationItems)
        .where(eq(quotationItems.quotationId, src.id));

      const newCode = await nextDocumentCode(tx, "QT");
      const [created] = await tx
        .insert(quotations)
        .values({
          code: newCode,
          partnerId: src.partnerId,
          salesRepId: auth.user.id,
          validUntil: src.validUntil,
          taxInclusive: src.taxInclusive,
          subtotal: src.subtotal,
          vatRate: src.vatRate,
          vatAmount: src.vatAmount,
          grandTotal: src.grandTotal,
          status: "DRAFT",
          duplicatedFromId: src.id,
          notes: src.notes,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();

      if (!created) throw new Error("Failed to duplicate quotation");

      if (srcItems.length > 0) {
        await tx.insert(quotationItems).values(
          srcItems.map((l) => ({
            quotationId: created.id,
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

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "QT_DUPLICATE",
        entityType: "QUOTATION",
        entityId: created.id,
        afterJson: { code: created.code, duplicatedFrom: src.code },
      });
      return created;
    });

    if (!duplicated) {
      return NextResponse.json({ error: "Không tìm thấy báo giá gốc để nhân đôi." }, { status: 404 });
    }
    return NextResponse.json({ item: duplicated }, { status: 201 });
  }

  // Server-calculated totals
  const totals = computeDocumentTotals(data.items, data.vatRate, data.taxInclusive);

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "QT");
    const [qt] = await tx
      .insert(quotations)
      .values({
        code,
        partnerId: data.partnerId,
        salesRepId: auth.user.id,
        validUntil: data.validUntil ?? null,
        taxInclusive: data.taxInclusive,
        subtotal: totals.subtotal.toFixed(2),
        vatRate: totals.vatRate.toFixed(2),
        vatAmount: totals.vatAmount.toFixed(2),
        grandTotal: totals.grandTotal.toFixed(2),
        status: "DRAFT",
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!qt) throw new Error("Failed to create quotation");

    await tx.insert(quotationItems).values(
      data.items.map((item, idx) => ({
        quotationId: qt.id,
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
      action: "QT_CREATE",
      entityType: "QUOTATION",
      entityId: qt.id,
      afterJson: { code: qt.code, grandTotal: qt.grandTotal },
    });
    return qt;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
