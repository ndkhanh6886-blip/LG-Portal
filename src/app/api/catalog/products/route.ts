import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { productSearchCondition } from "@/lib/search";
import { db } from "@/db";
import { products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { normalizeCode, removeVietnameseTones } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";
import { parsePagination, pgErrorCode, withApi } from "@/lib/http";

const createProductSchema = z.object({
  sku: z.string().trim().min(1, "Mã hàng (SKU) là bắt buộc.").max(64),
  name: z.string().trim().min(1, "Tên hàng là bắt buộc."),
  itemGroup: z.enum(["NVL", "FINISHED_GOOD", "OEM", "DEMO", "RD_EQUIPMENT", "SERVICE"]),
  isStockTracked: z.boolean().optional(),
  requiresLotSerial: z.boolean().default(false),
  unit: z.string().trim().min(1).max(32).default("Cái"),
  minStockQty: z.coerce.number().min(0).default(0),
  defaultPrice: z.coerce.number().min(0).default(0),
  manufacturer: z.string().trim().max(160).optional().nullable(),
  originCountry: z.string().trim().max(100).optional().nullable(),
  warrantyMonths: z.coerce.number().int().min(0).max(120).default(12),
  specs: z.string().optional().nullable(),
  standardAccessories: z.string().optional().nullable(),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("catalog.product.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim();
  const group = (searchParams.get("group") ?? "").trim();
  // lookup=1: dropdown mode for forms — up to 2000 active rows ordered by code, so pickers are
  // never silently truncated at the 100-row page limit.
  const lookup = searchParams.get("lookup") === "1";
  const { page, pageSize } = parsePagination(searchParams, {
    defaultSize: lookup ? 2000 : 25,
    maxSize: lookup ? 2000 : 100,
  });

  const conditions = [eq(products.isActive, true)];
  if (group) {
    conditions.push(eq(products.itemGroup, group));
  }
  if (q) {
    conditions.push(productSearchCondition(q));
  }

  const whereClause = and(...conditions);
  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(products)
    .where(whereClause);

  const items = await db
    .select()
    .from(products)
    .where(whereClause)
    .orderBy(lookup ? asc(products.sku) : desc(products.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return NextResponse.json({
    items,
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("catalog.product.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." },
      { status: 400 }
    );
  }

  const skuNorm = normalizeCode(parsed.data.sku);
  const isStockTracked =
    parsed.data.itemGroup === "SERVICE" ? false : (parsed.data.isStockTracked ?? true);

  try {
    const [created] = await db
      .insert(products)
      .values({
        sku: skuNorm,
        name: parsed.data.name,
        nameUnaccent: removeVietnameseTones(parsed.data.name),
        itemGroup: parsed.data.itemGroup,
        isStockTracked,
        requiresLotSerial: parsed.data.requiresLotSerial,
        unit: parsed.data.unit,
        minStockQty: parsed.data.minStockQty.toFixed(4),
        defaultPrice: parsed.data.defaultPrice.toFixed(2),
        manufacturer: parsed.data.manufacturer ?? null,
        originCountry: parsed.data.originCountry ?? null,
        warrantyMonths: parsed.data.warrantyMonths,
        specs: parsed.data.specs ?? null,
        standardAccessories: parsed.data.standardAccessories ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (created) {
      await writeAuditLog(db, {
        actorId: auth.user.id,
        action: "PRODUCT_CREATE",
        entityType: "PRODUCT",
        entityId: created.id,
        afterJson: created,
      });
    }

    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err: unknown) {
    if (pgErrorCode(err) === "23505") {
      return NextResponse.json(
        {
          error: `Mã hàng "${skuNorm}" đã tồn tại trong danh mục (mỗi NVL/sản phẩm chỉ có 1 mã duy nhất).`,
          code: "DUPLICATE_SKU",
        },
        { status: 409 }
      );
    }
    throw err;
  }
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
