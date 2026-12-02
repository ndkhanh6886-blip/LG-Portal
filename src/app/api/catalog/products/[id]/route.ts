import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { removeVietnameseTones } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const patchProductSchema = z.object({
  version: z.number().int().min(1, "Thiếu version để chống ghi đè dữ liệu cũ."),
  name: z.string().trim().min(1).optional(),
  unit: z.string().trim().min(1).max(32).optional(),
  minStockQty: z.coerce.number().min(0).optional(),
  defaultPrice: z.coerce.number().min(0).optional(),
  requiresLotSerial: z.boolean().optional(),
  manufacturer: z.string().trim().max(160).optional().nullable(),
  originCountry: z.string().trim().max(100).optional().nullable(),
  warrantyMonths: z.coerce.number().int().min(0).max(120).optional(),
  specs: z.string().optional().nullable(),
  standardAccessories: z.string().optional().nullable(),
});

async function handlePATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("catalog.product.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật không hợp lệ." },
      { status: 400 }
    );
  }

  const [before] = await db.select().from(products).where(eq(products.id, id)).limit(1);
  if (!before) {
    return NextResponse.json({ error: "Không tìm thấy hàng hóa." }, { status: 404 });
  }

  const updateFields: Record<string, unknown> = {
    updatedBy: auth.user.id,
    updatedAt: new Date(),
    version: sql`${products.version} + 1`,
  };
  if (parsed.data.name !== undefined) {
    updateFields.name = parsed.data.name;
    updateFields.nameUnaccent = removeVietnameseTones(parsed.data.name);
  }
  if (parsed.data.unit !== undefined) updateFields.unit = parsed.data.unit;
  if (parsed.data.minStockQty !== undefined) {
    updateFields.minStockQty = parsed.data.minStockQty.toFixed(4);
  }
  if (parsed.data.defaultPrice !== undefined) {
    updateFields.defaultPrice = parsed.data.defaultPrice.toFixed(2);
  }
  if (parsed.data.requiresLotSerial !== undefined) {
    updateFields.requiresLotSerial = parsed.data.requiresLotSerial;
  }
  if (parsed.data.manufacturer !== undefined) updateFields.manufacturer = parsed.data.manufacturer;
  if (parsed.data.originCountry !== undefined) updateFields.originCountry = parsed.data.originCountry;
  if (parsed.data.warrantyMonths !== undefined) updateFields.warrantyMonths = parsed.data.warrantyMonths;
  if (parsed.data.specs !== undefined) updateFields.specs = parsed.data.specs;
  if (parsed.data.standardAccessories !== undefined) {
    updateFields.standardAccessories = parsed.data.standardAccessories;
  }

  const [updated] = await db
    .update(products)
    .set(updateFields)
    .where(and(eq(products.id, id), eq(products.version, parsed.data.version)))
    .returning();

  if (!updated) {
    return NextResponse.json(
      {
        error:
          "Dữ liệu hàng hóa vừa được người khác cập nhật (409 Conflict). Vui lòng tải lại trang trước khi lưu.",
        code: "VERSION_CONFLICT",
      },
      { status: 409 }
    );
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "PRODUCT_UPDATE",
    entityType: "PRODUCT",
    entityId: id,
    beforeJson: before,
    afterJson: updated,
  });

  return NextResponse.json({ item: updated });
}

export const PATCH = withApi(handlePATCH);
