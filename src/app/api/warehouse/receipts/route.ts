import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  goodsReceiptItems,
  goodsReceipts,
  locations,
  partners,
  products,
  purchaseOrderItems,
  purchaseOrders,
} from "@/db/schema";
import { XLSX_MAX_ROWS, isXlsxRequest, num, parseDateRange, xlsxResponse } from "@/lib/report";

const RECEIPT_TYPE_LABEL: Record<string, string> = {
  PO_NVL_OEM: "PN mua hàng (NVL/OEM)",
  PRODUCTION_FG: "PN sản xuất",
  PRODUCTION_DEMO: "PN hàng Demo",
  DEPT_NVL_RETURN: "PN hoàn trả NVL",
  CUSTOMER_RMA: "PN khách trả",
};
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { normalizeCode } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, dateOnly, optionalUuidQuery, withApi } from "@/lib/http";

const receiptItemSchema = z.object({
  productId: z.string().uuid(),
  lotCode: z.string().max(80).optional().nullable(),
  serialNo: z.string().max(80).optional().nullable(),
  manufactureDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  quantity: z.coerce.number().positive("Số lượng nhập phải > 0."),
  unitCost: z.coerce.number().min(0).default(0),
  notes: z.string().optional().nullable(),
});

const createReceiptSchema = z.object({
  receiptType: z.enum([
    "PO_NVL_OEM",
    "PRODUCTION_FG",
    "PRODUCTION_DEMO",
    "DEPT_NVL_RETURN",
    "CUSTOMER_RMA",
  ]),
  locationId: z.string().uuid(),
  purchaseOrderId: z.string().uuid().optional().nullable(),
  sourceRefType: z.string().max(32).optional().nullable(),
  sourceRefId: z.string().uuid().optional().nullable(),
  receiptDate: dateOnly,
  notes: z.string().optional().nullable(),
  items: z.array(receiptItemSchema).min(1, "Phiếu nhập phải có ít nhất 1 dòng hàng."),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("warehouse.stock.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const receiptType = (searchParams.get("receiptType") ?? "").trim();
  const status = (searchParams.get("status") ?? "").trim();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const { fromDate, toDate } = parseDateRange(searchParams);
  const supplierId = optionalUuidQuery(searchParams, "partnerId");
  const productId = optionalUuidQuery(searchParams, "productId");
  const xlsx = isXlsxRequest(searchParams);

  const conditions = [];
  if (receiptType) conditions.push(eq(goodsReceipts.receiptType, receiptType));
  if (status) conditions.push(eq(goodsReceipts.status, status));
  if (fromDate) conditions.push(gte(goodsReceipts.receiptDate, fromDate));
  if (toDate) conditions.push(lte(goodsReceipts.receiptDate, toDate));
  if (supplierId) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM purchase_orders po WHERE po.id = ${goodsReceipts.purchaseOrderId} AND po.supplier_id = ${supplierId})`
    );
  }
  if (productId) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM goods_receipt_items gi WHERE gi.goods_receipt_id = ${goodsReceipts.id} AND gi.product_id = ${productId})`
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  if (xlsx) {
    const rows = await db
      .select({
        code: goodsReceipts.code,
        receiptType: goodsReceipts.receiptType,
        status: goodsReceipts.status,
        receiptDate: goodsReceipts.receiptDate,
        locationName: locations.name,
        poCode: purchaseOrders.code,
        supplierName: partners.name,
        sku: products.sku,
        productName: products.name,
        unit: products.unit,
        lotCode: goodsReceiptItems.lotCodeNorm,
        serialNo: goodsReceiptItems.serialNoNorm,
        quantity: goodsReceiptItems.quantity,
        unitCost: goodsReceiptItems.unitCost,
        confirmedAt: goodsReceipts.confirmedAt,
      })
      .from(goodsReceipts)
      .innerJoin(locations, eq(goodsReceipts.locationId, locations.id))
      .innerJoin(goodsReceiptItems, eq(goodsReceiptItems.goodsReceiptId, goodsReceipts.id))
      .innerJoin(products, eq(goodsReceiptItems.productId, products.id))
      .leftJoin(purchaseOrders, eq(goodsReceipts.purchaseOrderId, purchaseOrders.id))
      .leftJoin(partners, eq(purchaseOrders.supplierId, partners.id))
      .where(whereClause)
      .orderBy(desc(goodsReceipts.receiptDate), goodsReceipts.code)
      .limit(XLSX_MAX_ROWS);
    return xlsxResponse(
      "PhieuNhapKho",
      ["Mã PN", "Loại PN", "Trạng thái", "Ngày nhập", "Kho", "PO", "Nhà cung cấp", "Mã hàng", "Tên hàng", "ĐVT", "Lot", "Serial", "Số lượng", "Đơn giá", "Kho xác nhận lúc"],
      rows.map((r) => [
        r.code,
        RECEIPT_TYPE_LABEL[r.receiptType] ?? r.receiptType,
        r.status,
        r.receiptDate,
        r.locationName,
        r.poCode ?? "",
        r.supplierName ?? "",
        r.sku,
        r.productName,
        r.unit,
        r.lotCode,
        r.serialNo,
        num(r.quantity),
        num(r.unitCost),
        r.confirmedAt,
      ]),
      "PhieuNhap"
    );
  }

  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(goodsReceipts)
    .where(whereClause);

  const receipts = await db
    .select({
      id: goodsReceipts.id,
      code: goodsReceipts.code,
      receiptType: goodsReceipts.receiptType,
      locationId: goodsReceipts.locationId,
      locationName: locations.name,
      status: goodsReceipts.status,
      receiptDate: goodsReceipts.receiptDate,
      confirmedAt: goodsReceipts.confirmedAt,
      notes: goodsReceipts.notes,
      version: goodsReceipts.version,
      createdAt: goodsReceipts.createdAt,
    })
    .from(goodsReceipts)
    .innerJoin(locations, eq(goodsReceipts.locationId, locations.id))
    .where(whereClause)
    .orderBy(desc(goodsReceipts.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const ids = receipts.map((r) => r.id);
  const lines =
    ids.length === 0
      ? []
      : await db
          .select({
            id: goodsReceiptItems.id,
            goodsReceiptId: goodsReceiptItems.goodsReceiptId,
            productId: goodsReceiptItems.productId,
            sku: products.sku,
            productName: products.name,
            unit: products.unit,
            lotCode: goodsReceiptItems.lotCodeNorm,
            serialNo: goodsReceiptItems.serialNoNorm,
            quantity: goodsReceiptItems.quantity,
            unitCost: goodsReceiptItems.unitCost,
          })
          .from(goodsReceiptItems)
          .innerJoin(products, eq(goodsReceiptItems.productId, products.id))
          .where(inArray(goodsReceiptItems.goodsReceiptId, ids));

  const linesByReceipt = new Map<string, typeof lines>();
  for (const line of lines) {
    const arr = linesByReceipt.get(line.goodsReceiptId) ?? [];
    arr.push(line);
    linesByReceipt.set(line.goodsReceiptId, arr);
  }

  return NextResponse.json({
    items: receipts.map((r) => ({ ...r, items: linesByReceipt.get(r.id) ?? [] })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("warehouse.pn.create");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createReceiptSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu phiếu nhập không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;

  // Validate Demo products cannot be mixed with commercial PN and vice versa
  const productIds = Array.from(new Set(data.items.map((i) => i.productId)));
  const prodRows = await db
    .select({ id: products.id, sku: products.sku, itemGroup: products.itemGroup })
    .from(products)
    .where(inArray(products.id, productIds));

  const prodMap = new Map(prodRows.map((p) => [p.id, p]));
  for (const item of data.items) {
    const prod = prodMap.get(item.productId);
    if (!prod) {
      return NextResponse.json({ error: "Có mã hàng không tồn tại trong danh mục." }, { status: 400 });
    }
    if (data.receiptType === "PRODUCTION_DEMO" && prod.itemGroup !== "DEMO") {
      return NextResponse.json(
        { error: `PN Hàng Demo chỉ được nhập mã thuộc nhóm DEMO (mã ${prod.sku} thuộc nhóm ${prod.itemGroup}).` },
        { status: 400 }
      );
    }
    if (data.receiptType === "PRODUCTION_FG" && prod.itemGroup === "DEMO") {
      return NextResponse.json(
        { error: `Hàng Demo (${prod.sku}) không được nhập vào PN Sản xuất thương mại.` },
        { status: 400 }
      );
    }
  }

  // Confirmed rule: CUSTOMER_RMA MUST have an approved RMA QC Inspection BEFORE creating PN
  if (data.receiptType === "CUSTOMER_RMA" && !data.sourceRefId) {
    return NextResponse.json(
      {
        error:
          "PN Khách trả bắt buộc liên kết với Hồ sơ QC đánh giá chất lượng hàng khách trả (sourceRefId) trước khi nhập kho.",
        code: "RMA_QC_REQUIRED",
      },
      { status: 400 }
    );
  }

  if (data.receiptType === "DEPT_NVL_RETURN") {
    throw new DomainError(
      "PN hoàn trả NVL được tạo tự động từ chức năng Hoàn trả NVL dư của bộ phận.",
      "USE_DEPT_RETURN_FLOW",
      400
    );
  }
  if (data.purchaseOrderId && data.receiptType !== "PO_NVL_OEM") {
    throw new DomainError("Chỉ PN Nhập mua (PO_NVL_OEM) được liên kết PO.", "INVALID_PO_LINK", 400);
  }

  const created = await db.transaction(async (tx) => {
    if (data.purchaseOrderId) {
      await tx.execute(sql`SELECT id FROM purchase_orders WHERE id = ${data.purchaseOrderId} FOR UPDATE`);
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, data.purchaseOrderId)).limit(1);
      if (!po) throw new DomainError("Không tìm thấy PO liên kết.", "PO_NOT_FOUND", 404);
      if (!["APPROVED", "ORDERED", "PARTIAL_RECEIVED"].includes(po.status)) {
        throw new DomainError(
          `PO ${po.code} đang ở trạng thái ${po.status}, không thể lập phiếu nhập.`,
          "PO_NOT_RECEIVABLE",
          409
        );
      }
      const poLines = await tx.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, po.id));
      // Quantities on other PNs of this PO still waiting for confirmation also consume the balance.
      const pendingRows = await tx
        .select({ productId: goodsReceiptItems.productId, qty: goodsReceiptItems.quantity })
        .from(goodsReceiptItems)
        .innerJoin(goodsReceipts, eq(goodsReceiptItems.goodsReceiptId, goodsReceipts.id))
        .where(
          and(eq(goodsReceipts.purchaseOrderId, po.id), inArray(goodsReceipts.status, ["DRAFT", "PENDING_CONFIRM"]))
        );
      const want = new Map<string, number>();
      for (const it of data.items) want.set(it.productId, (want.get(it.productId) ?? 0) + it.quantity);
      for (const [productId, qty] of want) {
        const matches = poLines.filter((l) => l.productId === productId);
        if (matches.length === 0) {
          throw new DomainError(`Mặt hàng nhập không có trong PO ${po.code}.`, "LINE_NOT_IN_PO", 400);
        }
        const pending = pendingRows.filter((r) => r.productId === productId).reduce((s, r) => s + Number(r.qty), 0);
        const remaining = matches.reduce((s, l) => s + Number(l.quantity) - Number(l.receivedQty), 0) - pending;
        if (qty > remaining + 0.0001) {
          throw new DomainError(
            `Chặn nhập vượt PO ${po.code}: còn được nhập ${Number(remaining.toFixed(4))}, yêu cầu ${qty}.`,
            "OVER_RECEIPT_BLOCKED",
            400
          );
        }
      }
    }

    const code = await nextDocumentCode(tx, "PN");
    const [receipt] = await tx
      .insert(goodsReceipts)
      .values({
        code,
        receiptType: data.receiptType,
        locationId: data.locationId,
        purchaseOrderId: data.purchaseOrderId ?? null,
        sourceRefType: data.sourceRefType ?? null,
        sourceRefId: data.sourceRefId ?? null,
        status: "PENDING_CONFIRM",
        receiptDate: data.receiptDate,
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!receipt) throw new Error("Failed to create goods receipt");

    await tx.insert(goodsReceiptItems).values(
      data.items.map((item) => ({
        goodsReceiptId: receipt.id,
        productId: item.productId,
        lotCodeNorm: normalizeCode(item.lotCode),
        serialNoNorm: normalizeCode(item.serialNo),
        manufactureDate: item.manufactureDate ?? null,
        expiryDate: item.expiryDate ?? null,
        quantity: item.quantity.toFixed(4),
        unitCost: item.unitCost.toFixed(2),
        notes: item.notes ?? null,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PN_CREATE",
      entityType: "GOODS_RECEIPT",
      entityId: receipt.id,
      afterJson: { code: receipt.code, receiptType: receipt.receiptType, itemCount: data.items.length },
    });

    return receipt;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
