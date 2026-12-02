import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { partners, products, supplierProducts } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const addSuppliedItemSchema = z.object({
  productId: z.string().uuid(),
  supplyMode: z.enum(["SUPPLY_NVL", "SUBCONTRACT"]).default("SUPPLY_NVL"),
  unitPrice: z.coerce.number().min(0).default(0),
  leadTimeDays: z.coerce.number().int().min(0).max(365).default(7),
  moq: z.coerce.number().positive().default(1),
  notes: z.string().trim().optional().nullable(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("catalog.partner.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: supplierId } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = addSuppliedItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu mã vật tư NCC không hợp lệ." },
      { status: 400 }
    );
  }

  const [sup] = await db.select().from(partners).where(eq(partners.id, supplierId)).limit(1);
  if (!sup) {
    return NextResponse.json({ error: "Không tìm thấy Nhà cung cấp." }, { status: 404 });
  }
  const [prod] = await db
    .select({ id: products.id, sku: products.sku })
    .from(products)
    .where(eq(products.id, parsed.data.productId))
    .limit(1);
  if (!prod) {
    return NextResponse.json({ error: "Không tìm thấy mã hàng / nguyên liệu." }, { status: 404 });
  }

  const [saved] = await db
    .insert(supplierProducts)
    .values({
      supplierId,
      productId: parsed.data.productId,
      supplyMode: parsed.data.supplyMode,
      unitPrice: parsed.data.unitPrice.toFixed(2),
      leadTimeDays: parsed.data.leadTimeDays,
      moq: parsed.data.moq.toFixed(4),
      notes: parsed.data.notes || null,
    })
    .onConflictDoUpdate({
      target: [supplierProducts.supplierId, supplierProducts.productId, supplierProducts.supplyMode],
      set: {
        unitPrice: parsed.data.unitPrice.toFixed(2),
        leadTimeDays: parsed.data.leadTimeDays,
        moq: parsed.data.moq.toFixed(4),
        notes: parsed.data.notes || null,
      },
    })
    .returning();

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "SUPPLIER_PRODUCT_UPSERT",
    entityType: "PARTNER",
    entityId: supplierId,
    afterJson: { sku: prod.sku, supplyMode: parsed.data.supplyMode, unitPrice: parsed.data.unitPrice },
  });

  return NextResponse.json({ item: saved }, { status: 201 });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("catalog.partner.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: supplierId } = await context.params;
  const { searchParams } = new URL(req.url);
  const itemId = (searchParams.get("itemId") ?? "").trim();
  if (!itemId) {
    return NextResponse.json({ error: "Thiếu itemId." }, { status: 400 });
  }

  await db
    .delete(supplierProducts)
    .where(and(eq(supplierProducts.id, itemId), eq(supplierProducts.supplierId, supplierId)));

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "SUPPLIER_PRODUCT_DELETE",
    entityType: "PARTNER",
    entityId: supplierId,
    afterJson: { deletedItemId: itemId },
  });

  return NextResponse.json({ ok: true });
}
