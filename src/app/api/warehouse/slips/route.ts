import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  deliverySlipItems,
  deliverySlips,
  departments,
  locations,
  products,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { normalizeCode } from "@/lib/text";
import { InventoryError, postWarehouseMovement } from "@/lib/inventory/ledger.service";
import { writeAuditLog } from "@/lib/audit";

const slipItemSchema = z.object({
  productId: z.string().uuid(),
  lotCode: z.string().max(80).optional().nullable(),
  serialNo: z.string().max(80).optional().nullable(),
  quantity: z.coerce.number().positive("Số lượng xuất phải > 0."),
  unitPrice: z.coerce.number().min(0).default(0),
  notes: z.string().optional().nullable(),
});

const createSlipSchema = z.object({
  slipType: z.enum(["SO_DELIVERY", "PR_DEPT_ISSUE"]),
  locationId: z.string().uuid(),
  salesOrderId: z.string().uuid().optional().nullable(),
  purchaseRequestId: z.string().uuid().optional().nullable(),
  targetDepartmentId: z.string().uuid().optional().nullable(),
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  issueImmediately: z.boolean().default(true),
  notes: z.string().optional().nullable(),
  items: z.array(slipItemSchema).min(1, "Phiếu xuất phải có ít nhất 1 dòng hàng."),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("warehouse.stock.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const slipType = (searchParams.get("slipType") ?? "").trim();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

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

export async function POST(req: NextRequest) {
  const auth = await requireAuth("warehouse.pg.create");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createSlipSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu phiếu xuất không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.slipType === "PR_DEPT_ISSUE" && !data.targetDepartmentId) {
    return NextResponse.json(
      { error: "Xuất NVL cho bộ phận bắt buộc chọn phòng nhận (Lắp ráp / RD / QC)." },
      { status: 400 }
    );
  }

  try {
    const created = await db.transaction(async (tx) => {
      const code = await nextDocumentCode(tx, "PG");
      const status = data.issueImmediately ? "ISSUED" : "PREPARING";
      const [slip] = await tx
        .insert(deliverySlips)
        .values({
          code,
          slipType: data.slipType,
          locationId: data.locationId,
          salesOrderId: data.salesOrderId ?? null,
          purchaseRequestId: data.purchaseRequestId ?? null,
          targetDepartmentId: data.targetDepartmentId ?? null,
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
        data.items.map((item) => ({
          deliverySlipId: slip.id,
          productId: item.productId,
          lotCodeNorm: normalizeCode(item.lotCode),
          serialNoNorm: normalizeCode(item.serialNo),
          quantity: item.quantity.toFixed(4),
          unitPrice: item.unitPrice.toFixed(2),
          lineTotal: (item.quantity * item.unitPrice).toFixed(2),
          notes: item.notes ?? null,
        }))
      );

      if (data.issueImmediately) {
        const movementType = data.slipType === "PR_DEPT_ISSUE" ? "OUT_PR_DEPT" : "OUT_SO";
        for (const item of data.items) {
          await postWarehouseMovement(tx, {
            productId: item.productId,
            locationId: data.locationId,
            lotCode: item.lotCode,
            serialNo: item.serialNo,
            movementType,
            qtyDelta: -item.quantity,
            refType: "DELIVERY_SLIP",
            refId: slip.id,
            notes: `Xuất kho ${slip.code}`,
            actorId: auth.user.id,
          });
        }
      }

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: data.issueImmediately ? "PG_ISSUE" : "PG_CREATE_DRAFT",
        entityType: "DELIVERY_SLIP",
        entityId: slip.id,
        afterJson: { code: slip.code, slipType: slip.slipType, status, itemCount: data.items.length },
      });

      return slip;
    });

    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err) {
    if (err instanceof InventoryError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    throw err;
  }
}
