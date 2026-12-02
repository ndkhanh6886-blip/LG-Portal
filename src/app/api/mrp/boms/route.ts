import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { partners, productBomItems, productBoms, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { validateNoBomCycle } from "@/lib/mrp/mrp.service";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const bomSchema = z.object({
  productId: z.string().uuid(),
  bomVersion: z.string().trim().min(1).max(24).default("V1"),
  notes: z.string().optional().nullable(),
  items: z
    .array(
      z.object({
        componentProductId: z.string().uuid(),
        qtyPerUnit: z.coerce.number().positive(),
        scrapRatePct: z.coerce.number().min(0).max(100).default(0),
        supplySource: z.enum(["PURCHASE", "IN_HOUSE", "SUBCONTRACT"]).default("PURCHASE"),
        defaultSubcontractorId: z.string().uuid().optional().nullable(),
        unitProcessingFee: z.coerce.number().min(0).default(0),
        notes: z.string().optional().nullable(),
      })
    )
    .min(1, "BOM cần ít nhất 1 linh kiện / bộ phận."),
});

async function handleGET() {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const boms = await db
    .select({
      id: productBoms.id,
      productId: productBoms.productId,
      sku: products.sku,
      productName: products.name,
      bomVersion: productBoms.bomVersion,
      notes: productBoms.notes,
      version: productBoms.version,
      updatedAt: productBoms.updatedAt,
    })
    .from(productBoms)
    .innerJoin(products, eq(productBoms.productId, products.id))
    .where(eq(productBoms.isActive, true))
    .orderBy(desc(productBoms.updatedAt));

  const ids = boms.map((b) => b.id);
  const lines =
    ids.length === 0
      ? []
      : await db
          .select({
            id: productBomItems.id,
            bomId: productBomItems.bomId,
            componentProductId: productBomItems.componentProductId,
            sku: products.sku,
            productName: products.name,
            unit: products.unit,
            qtyPerUnit: productBomItems.qtyPerUnit,
            scrapRatePct: productBomItems.scrapRatePct,
            supplySource: productBomItems.supplySource,
            defaultSubcontractorId: productBomItems.defaultSubcontractorId,
            defaultSubcontractorName: partners.name,
            unitProcessingFee: productBomItems.unitProcessingFee,
          })
          .from(productBomItems)
          .innerJoin(products, eq(productBomItems.componentProductId, products.id))
          .leftJoin(partners, eq(productBomItems.defaultSubcontractorId, partners.id))
          .where(inArray(productBomItems.bomId, ids));

  const linesByBom = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesByBom.get(l.bomId) ?? [];
    arr.push(l);
    linesByBom.set(l.bomId, arr);
  }

  return NextResponse.json({
    items: boms.map((b) => ({ ...b, items: linesByBom.get(b.id) ?? [] })),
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

  const parsed = bomSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu BOM không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const cycleCheck = await validateNoBomCycle(
    data.productId,
    data.items.map((i) => i.componentProductId)
  );
  if (!cycleCheck.ok) {
    return NextResponse.json({ error: cycleCheck.error, code: "BOM_CYCLE_DETECTED" }, { status: 400 });
  }

  const saved = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(productBoms)
      .where(and(eq(productBoms.productId, data.productId), eq(productBoms.isActive, true)))
      .limit(1);

    let bomId: string;
    if (existing) {
      bomId = existing.id;
      await tx
        .update(productBoms)
        .set({
          bomVersion: data.bomVersion,
          notes: data.notes ?? null,
          updatedBy: auth.user.id,
          updatedAt: new Date(),
        })
        .where(eq(productBoms.id, existing.id));
      await tx.delete(productBomItems).where(eq(productBomItems.bomId, existing.id));
    } else {
      const [created] = await tx
        .insert(productBoms)
        .values({
          productId: data.productId,
          bomVersion: data.bomVersion,
          notes: data.notes ?? null,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();
      bomId = created!.id;
    }

    await tx.insert(productBomItems).values(
      data.items.map((i) => ({
        bomId,
        componentProductId: i.componentProductId,
        qtyPerUnit: i.qtyPerUnit.toFixed(4),
        scrapRatePct: i.scrapRatePct.toFixed(2),
        supplySource: i.supplySource,
        defaultSubcontractorId: i.defaultSubcontractorId ?? null,
        unitProcessingFee: i.unitProcessingFee.toFixed(2),
        notes: i.notes ?? null,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "BOM_UPSERT",
      entityType: "PRODUCT_BOM",
      entityId: bomId,
      afterJson: { productId: data.productId, componentCount: data.items.length },
    });

    return { id: bomId };
  });

  return NextResponse.json({ item: saved }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
