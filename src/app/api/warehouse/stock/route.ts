import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { locations, products, warehouseStockBalances } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { removeVietnameseTones } from "@/lib/text";

export async function GET(req: NextRequest) {
  const auth = await requireAuth("warehouse.stock.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim();
  const locationId = (searchParams.get("locationId") ?? "").trim();
  const format = (searchParams.get("format") ?? "json").toLowerCase();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const conditions = [sql`${warehouseStockBalances.qtyOnHand} > 0`];
  if (locationId) {
    conditions.push(eq(warehouseStockBalances.locationId, locationId));
  }
  if (q) {
    const qNorm = removeVietnameseTones(q);
    conditions.push(
      or(
        ilike(products.sku, `%${q}%`),
        ilike(products.name, `%${q}%`),
        ilike(products.nameUnaccent, `%${qNorm}%`),
        ilike(warehouseStockBalances.lotCodeNorm, `%${q}%`),
        ilike(warehouseStockBalances.serialNoNorm, `%${q}%`)
      )!
    );
  }

  const whereClause = and(...conditions);

  const baseQuery = db
    .select({
      id: warehouseStockBalances.id,
      productId: products.id,
      sku: products.sku,
      productName: products.name,
      itemGroup: products.itemGroup,
      unit: products.unit,
      minStockQty: products.minStockQty,
      locationId: locations.id,
      locationCode: locations.code,
      locationName: locations.name,
      lotCode: warehouseStockBalances.lotCodeNorm,
      serialNo: warehouseStockBalances.serialNoNorm,
      expiryDate: warehouseStockBalances.expiryDate,
      qtyOnHand: warehouseStockBalances.qtyOnHand,
      qtyReserved: warehouseStockBalances.qtyReserved,
      updatedAt: warehouseStockBalances.updatedAt,
    })
    .from(warehouseStockBalances)
    .innerJoin(products, eq(warehouseStockBalances.productId, products.id))
    .innerJoin(locations, eq(warehouseStockBalances.locationId, locations.id))
    .where(whereClause)
    .orderBy(products.sku, desc(warehouseStockBalances.updatedAt));

  if (format === "xlsx") {
    const rows = await baseQuery.limit(5000);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("TonKho_TheoLot");
    ws.addRow([
      "Mã hàng (SKU)",
      "Tên hàng hóa",
      "Nhóm",
      "ĐVT",
      "Địa điểm kho",
      "Số Lot",
      "Số Serial",
      "Hạn dùng",
      "Tồn thực tế",
      "Đang giữ chỗ",
      "Khả dụng (ATP)",
    ]);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      const onHand = Number(r.qtyOnHand);
      const reserved = Number(r.qtyReserved);
      ws.addRow([
        r.sku,
        r.productName,
        r.itemGroup,
        r.unit,
        r.locationName,
        r.lotCode || "",
        r.serialNo || "",
        r.expiryDate || "",
        onHand,
        reserved,
        Number((onHand - reserved).toFixed(4)),
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    const todayVn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
      new Date()
    );
    return new NextResponse(new Uint8Array(buf as ArrayBuffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="LocGiang_TonKho_${todayVn}.xlsx"`,
      },
    });
  }

  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(warehouseStockBalances)
    .innerJoin(products, eq(warehouseStockBalances.productId, products.id))
    .where(whereClause);

  const items = await baseQuery.limit(pageSize).offset((page - 1) * pageSize);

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
