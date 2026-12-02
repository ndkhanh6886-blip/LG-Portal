import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { goodsReceiptItems, goodsReceipts, locations, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { normalizeCode } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";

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
  receiptDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày nhập phải theo định dạng YYYY-MM-DD."),
  notes: z.string().optional().nullable(),
  items: z.array(receiptItemSchema).min(1, "Phiếu nhập phải có ít nhất 1 dòng hàng."),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("warehouse.stock.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const receiptType = (searchParams.get("receiptType") ?? "").trim();
  const status = (searchParams.get("status") ?? "").trim();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const conditions = [];
  if (receiptType) conditions.push(eq(goodsReceipts.receiptType, receiptType));
  if (status) conditions.push(eq(goodsReceipts.status, status));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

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

export async function POST(req: NextRequest) {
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

  const created = await db.transaction(async (tx) => {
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
