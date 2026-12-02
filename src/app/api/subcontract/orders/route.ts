import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  locations,
  partners,
  products,
  subcontractOrderMaterials,
  subcontractOrders,
  subcontractorStockBalances,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const createLgcSchema = z.object({
  productionOrderId: z.string().uuid().optional().nullable(),
  subcontractorId: z.string().uuid(),
  locationId: z.string().uuid(),
  outputProductId: z.string().uuid(),
  plannedOutputQty: z.coerce.number().positive(),
  unitProcessingFee: z.coerce.number().min(0).default(0),
  dueDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  materials: z
    .array(
      z.object({
        materialProductId: z.string().uuid(),
        plannedQty: z.coerce.number().positive(),
      })
    )
    .default([]),
});

async function handleGET() {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const orders = await db
    .select({
      id: subcontractOrders.id,
      code: subcontractOrders.code,
      productionOrderId: subcontractOrders.productionOrderId,
      subcontractorId: subcontractOrders.subcontractorId,
      subcontractorName: partners.name,
      locationId: subcontractOrders.locationId,
      locationName: locations.name,
      outputProductId: subcontractOrders.outputProductId,
      outputSku: products.sku,
      outputName: products.name,
      plannedOutputQty: subcontractOrders.plannedOutputQty,
      receivedOutputQty: subcontractOrders.receivedOutputQty,
      unitProcessingFee: subcontractOrders.unitProcessingFee,
      dueDate: subcontractOrders.dueDate,
      status: subcontractOrders.status,
      version: subcontractOrders.version,
      createdAt: subcontractOrders.createdAt,
    })
    .from(subcontractOrders)
    .innerJoin(partners, eq(subcontractOrders.subcontractorId, partners.id))
    .innerJoin(locations, eq(subcontractOrders.locationId, locations.id))
    .innerJoin(products, eq(subcontractOrders.outputProductId, products.id))
    .orderBy(desc(subcontractOrders.createdAt))
    .limit(50);

  const ids = orders.map((o) => o.id);
  const mats =
    ids.length === 0
      ? []
      : await db
          .select({
            id: subcontractOrderMaterials.id,
            subcontractOrderId: subcontractOrderMaterials.subcontractOrderId,
            materialProductId: subcontractOrderMaterials.materialProductId,
            sku: products.sku,
            name: products.name,
            plannedQty: subcontractOrderMaterials.plannedQty,
            sentQty: subcontractOrderMaterials.sentQty,
            consumedQty: subcontractOrderMaterials.consumedQty,
            scrapQty: subcontractOrderMaterials.scrapQty,
          })
          .from(subcontractOrderMaterials)
          .innerJoin(products, eq(subcontractOrderMaterials.materialProductId, products.id))
          .where(inArray(subcontractOrderMaterials.subcontractOrderId, ids));

  const matsByOrder = new Map<string, typeof mats>();
  for (const m of mats) {
    const arr = matsByOrder.get(m.subcontractOrderId) ?? [];
    arr.push(m);
    matsByOrder.set(m.subcontractOrderId, arr);
  }

  const vendorBalances = await db
    .select({
      id: subcontractorStockBalances.id,
      subcontractorName: partners.name,
      sku: products.sku,
      productName: products.name,
      unit: products.unit,
      lotCode: subcontractorStockBalances.lotCodeNorm,
      qtyHeld: subcontractorStockBalances.qtyHeld,
    })
    .from(subcontractorStockBalances)
    .innerJoin(partners, eq(subcontractorStockBalances.subcontractorId, partners.id))
    .innerJoin(products, eq(subcontractorStockBalances.productId, products.id))
    .orderBy(desc(subcontractorStockBalances.updatedAt))
    .limit(50);

  return NextResponse.json({
    items: orders.map((o) => ({ ...o, materials: matsByOrder.get(o.id) ?? [] })),
    vendorBalances,
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("assembly.lsx.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createLgcSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu Lệnh gia công ngoài không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "LGC");
    const [lgc] = await tx
      .insert(subcontractOrders)
      .values({
        code,
        productionOrderId: data.productionOrderId ?? null,
        subcontractorId: data.subcontractorId,
        locationId: data.locationId,
        outputProductId: data.outputProductId,
        plannedOutputQty: data.plannedOutputQty.toFixed(4),
        unitProcessingFee: data.unitProcessingFee.toFixed(2),
        dueDate: data.dueDate ?? null,
        status: "DRAFT",
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (data.materials.length > 0) {
      await tx.insert(subcontractOrderMaterials).values(
        data.materials.map((m) => ({
          subcontractOrderId: lgc!.id,
          materialProductId: m.materialProductId,
          plannedQty: m.plannedQty.toFixed(4),
        }))
      );
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "SUBCONTRACT_CREATE",
      entityType: "SUBCONTRACT_ORDER",
      entityId: lgc!.id,
      afterJson: { code: lgc!.code, plannedOutputQty: lgc!.plannedOutputQty },
    });
    return lgc;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
