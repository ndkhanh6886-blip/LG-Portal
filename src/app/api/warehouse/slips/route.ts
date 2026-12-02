import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { deliverySlipItems, deliverySlips, departments, locations, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { applyPgStockAndSource, preparePgLines } from "@/lib/warehouse/pg.service";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, dateOnly, parseOrThrow, parsePagination, readJson, withApi } from "@/lib/http";

const slipItemSchema = z.object({
  productId: z.string().uuid(),
  lotCode: z.string().max(80).optional().nullable(),
  serialNo: z.string().max(80).optional().nullable(),
  quantity: z.coerce.number().positive("Số lượng xuất phải > 0.").max(1e9),
  notes: z.string().optional().nullable(),
});

const createSlipSchema = z.object({
  slipType: z.enum(["SO_DELIVERY", "PR_DEPT_ISSUE"]),
  locationId: z.string().uuid(),
  salesOrderId: z.string().uuid().optional().nullable(),
  purchaseRequestId: z.string().uuid().optional().nullable(),
  targetDepartmentId: z.string().uuid().optional().nullable(),
  deliveryDate: dateOnly,
  issueImmediately: z.boolean().default(true),
  notes: z.string().optional().nullable(),
  items: z.array(slipItemSchema).min(1, "Phiếu xuất phải có ít nhất 1 dòng hàng.").max(500),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("warehouse.stock.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const slipType = (searchParams.get("slipType") ?? "").trim();
  const { page, pageSize } = parsePagination(searchParams, { defaultSize: 25, maxSize: 100 });

  const whereClause = slipType ? eq(deliverySlips.slipType, slipType) : undefined;
  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(deliverySlips)
    .where(whereClause);

  const slips = await db
    .select({
      id: deliverySlips.id,
      code: deliverySlips.code,
      slipType: deliverySlips.slipType,
      locationId: deliverySlips.locationId,
      locationName: locations.name,
      targetDepartmentId: deliverySlips.targetDepartmentId,
      targetDepartmentName: departments.name,
      status: deliverySlips.status,
      isLockedForWarehouse: deliverySlips.isLockedForWarehouse,
      deliveryDate: deliverySlips.deliveryDate,
      issuedAt: deliverySlips.issuedAt,
      receivedAt: deliverySlips.receivedAt,
      notes: deliverySlips.notes,
      version: deliverySlips.version,
      createdAt: deliverySlips.createdAt,
    })
    .from(deliverySlips)
    .innerJoin(locations, eq(deliverySlips.locationId, locations.id))
    .leftJoin(departments, eq(deliverySlips.targetDepartmentId, departments.id))
    .where(whereClause)
    .orderBy(desc(deliverySlips.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const ids = slips.map((s) => s.id);
  const lines =
    ids.length === 0
      ? []
      : await db
          .select({
            id: deliverySlipItems.id,
            deliverySlipId: deliverySlipItems.deliverySlipId,
            productId: deliverySlipItems.productId,
            sku: products.sku,
            productName: products.name,
            unit: products.unit,
            lotCode: deliverySlipItems.lotCodeNorm,
            serialNo: deliverySlipItems.serialNoNorm,
            quantity: deliverySlipItems.quantity,
            unitPrice: deliverySlipItems.unitPrice,
            lineTotal: deliverySlipItems.lineTotal,
          })
          .from(deliverySlipItems)
          .innerJoin(products, eq(deliverySlipItems.productId, products.id))
          .where(inArray(deliverySlipItems.deliverySlipId, ids));

  const linesBySlip = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesBySlip.get(l.deliverySlipId) ?? [];
    arr.push(l);
    linesBySlip.set(l.deliverySlipId, arr);
  }

  return NextResponse.json({
    items: slips.map((s) => ({ ...s, items: linesBySlip.get(s.id) ?? [] })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("warehouse.pg.create");
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(createSlipSchema, await readJson(req));

  const created = await db.transaction(async (tx) => {
    const [loc] = await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, data.locationId)).limit(1);
    if (!loc) throw new DomainError("Không tìm thấy kho xuất.", "LOCATION_NOT_FOUND", 404);

    // Locks the SO / PR, blocks unknown lines and over-delivery, prices lines from the SO.
    const lines = await preparePgLines(tx, {
      slipType: data.slipType,
      salesOrderId: data.salesOrderId,
      purchaseRequestId: data.purchaseRequestId,
      targetDepartmentId: data.targetDepartmentId,
      items: data.items,
    });

    const code = await nextDocumentCode(tx, "PG");
    const status = data.issueImmediately ? "ISSUED" : "PREPARING";
    const [slip] = await tx
      .insert(deliverySlips)
      .values({
        code,
        slipType: data.slipType,
        locationId: data.locationId,
        salesOrderId: data.slipType === "SO_DELIVERY" ? (data.salesOrderId ?? null) : null,
        purchaseRequestId: data.slipType === "PR_DEPT_ISSUE" ? (data.purchaseRequestId ?? null) : null,
        targetDepartmentId: data.slipType === "PR_DEPT_ISSUE" ? (data.targetDepartmentId ?? null) : null,
        status,
        // Hard business rule: once ISSUED, Warehouse CANNOT edit PG
        isLockedForWarehouse: data.issueImmediately,
        deliveryDate: data.deliveryDate,
        issuedBy: data.issueImmediately ? auth.user.id : null,
        issuedAt: data.issueImmediately ? new Date() : null,
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();
    if (!slip) throw new Error("Failed to create delivery slip");

    await tx.insert(deliverySlipItems).values(
      lines.map((l) => ({
        deliverySlipId: slip.id,
        productId: l.productId,
        lotCodeNorm: l.lotCodeNorm,
        serialNoNorm: l.serialNoNorm,
        quantity: l.quantity.toFixed(4),
        unitPrice: l.unitPrice.toFixed(2),
        lineTotal: (l.quantity * l.unitPrice).toFixed(2),
        notes: l.notes,
      }))
    );

    if (data.issueImmediately) {
      await applyPgStockAndSource(tx, slip, lines, auth.user.id, 1);
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: data.issueImmediately ? "PG_ISSUE" : "PG_CREATE_DRAFT",
      entityType: "DELIVERY_SLIP",
      entityId: slip.id,
      afterJson: { code: slip.code, slipType: slip.slipType, status, itemCount: lines.length },
    });

    return slip;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
