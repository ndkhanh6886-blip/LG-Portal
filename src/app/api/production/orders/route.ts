import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { locations, productionOrders, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";

const createLsxSchema = z.object({
  productId: z.string().uuid(),
  locationId: z.string().uuid(),
  orderKind: z.enum(["COMMERCIAL", "DEMO"]).default("COMMERCIAL"),
  plannedQty: z.coerce.number().positive("Số lượng kế hoạch phải > 0."),
  dueDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const stageStatus = (searchParams.get("stageStatus") ?? "").trim();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const whereClause = stageStatus ? eq(productionOrders.stageStatus, stageStatus) : undefined;
  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(productionOrders)
    .where(whereClause);

  const items = await db
    .select({
      id: productionOrders.id,
      code: productionOrders.code,
      productId: productionOrders.productId,
      sku: products.sku,
      productName: products.name,
      unit: products.unit,
      locationId: productionOrders.locationId,
      locationName: locations.name,
      orderKind: productionOrders.orderKind,
      plannedQty: productionOrders.plannedQty,
      stockedQty: productionOrders.stockedQty,
      autoLotCode: productionOrders.autoLotCode,
      dueDate: productionOrders.dueDate,
      stageStatus: productionOrders.stageStatus,
      approvedAt: productionOrders.approvedAt,
      notes: productionOrders.notes,
      version: productionOrders.version,
      createdAt: productionOrders.createdAt,
    })
    .from(productionOrders)
    .innerJoin(products, eq(productionOrders.productId, products.id))
    .innerJoin(locations, eq(productionOrders.locationId, locations.id))
    .where(whereClause)
    .orderBy(desc(productionOrders.createdAt))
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

export async function POST(req: NextRequest) {
  const auth = await requireAuth("assembly.lsx.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createLsxSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu Lệnh sản xuất không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const [prod] = await db
    .select({ id: products.id, sku: products.sku, itemGroup: products.itemGroup })
    .from(products)
    .where(eq(products.id, data.productId))
    .limit(1);

  if (!prod) {
    return NextResponse.json({ error: "Không tìm thấy mã sản phẩm." }, { status: 404 });
  }
  if (data.orderKind === "DEMO" && prod.itemGroup !== "DEMO") {
    return NextResponse.json(
      { error: `Lệnh sản xuất Demo bắt buộc chọn sản phẩm thuộc nhóm DEMO (mã ${prod.sku} là ${prod.itemGroup}).` },
      { status: 400 }
    );
  }
  if (data.orderKind === "COMMERCIAL" && prod.itemGroup === "DEMO") {
    return NextResponse.json(
      { error: `Sản phẩm Demo (${prod.sku}) phải lập theo Lệnh sản xuất Demo, không lẫn thương mại.` },
      { status: 400 }
    );
  }

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "LSX");
    // System automatically generates unique Lot code for every Production Order
    const autoLotCode = await nextDocumentCode(tx, "LOT");

    const [lsx] = await tx
      .insert(productionOrders)
      .values({
        code,
        productId: data.productId,
        locationId: data.locationId,
        orderKind: data.orderKind,
        plannedQty: data.plannedQty.toFixed(4),
        autoLotCode,
        dueDate: data.dueDate ?? null,
        stageStatus: "DRAFT",
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!lsx) throw new Error("Failed to create LSX");

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "LSX_CREATE",
      entityType: "PRODUCTION_ORDER",
      entityId: lsx.id,
      afterJson: { code: lsx.code, autoLotCode: lsx.autoLotCode, orderKind: lsx.orderKind },
    });

    return lsx;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
