import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  internalAssets,
  maintenanceOrders,
  partners,
  products,
  users,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { normalizeCode } from "@/lib/text";

const createMaintenanceSchema = z.object({
  targetScope: z.enum(["INTERNAL_ASSET", "CUSTOMER_EQUIPMENT"]),
  maintenanceType: z
    .enum(["PREVENTIVE_PM", "CORRECTIVE_CM", "CALIBRATION_CHECK"])
    .default("PREVENTIVE_PM"),
  internalAssetId: z.string().uuid().optional().nullable(),
  partnerId: z.string().uuid().optional().nullable(),
  productId: z.string().uuid().optional().nullable(),
  deviceSerialNo: z.string().trim().max(80).optional().nullable(),
  title: z.string().trim().min(3),
  issueDescription: z.string().trim().optional().nullable(),
  workPerformed: z.string().trim().optional().nullable(),
  partsReplaced: z.string().trim().optional().nullable(),
  qualityImpactAssessment: z.string().trim().optional().nullable(),
  costVnd: z.coerce.number().min(0).default(0),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  assignedToId: z.string().uuid().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("catalog.product.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const scope = (searchParams.get("targetScope") ?? "").trim();

  const rows = await db
    .select({
      id: maintenanceOrders.id,
      code: maintenanceOrders.code,
      targetScope: maintenanceOrders.targetScope,
      maintenanceType: maintenanceOrders.maintenanceType,
      internalAssetId: maintenanceOrders.internalAssetId,
      assetCode: internalAssets.assetCode,
      assetName: internalAssets.name,
      partnerId: maintenanceOrders.partnerId,
      partnerName: partners.name,
      productId: maintenanceOrders.productId,
      productSku: products.sku,
      productName: products.name,
      deviceSerialNo: maintenanceOrders.deviceSerialNo,
      title: maintenanceOrders.title,
      issueDescription: maintenanceOrders.issueDescription,
      workPerformed: maintenanceOrders.workPerformed,
      partsReplaced: maintenanceOrders.partsReplaced,
      qualityImpactAssessment: maintenanceOrders.qualityImpactAssessment,
      costVnd: maintenanceOrders.costVnd,
      scheduledDate: maintenanceOrders.scheduledDate,
      completedDate: maintenanceOrders.completedDate,
      nextScheduledDate: maintenanceOrders.nextScheduledDate,
      status: maintenanceOrders.status,
      assignedToId: maintenanceOrders.assignedToId,
      assignedToName: users.fullName,
      version: maintenanceOrders.version,
      createdAt: maintenanceOrders.createdAt,
    })
    .from(maintenanceOrders)
    .leftJoin(internalAssets, eq(maintenanceOrders.internalAssetId, internalAssets.id))
    .leftJoin(partners, eq(maintenanceOrders.partnerId, partners.id))
    .leftJoin(products, eq(maintenanceOrders.productId, products.id))
    .leftJoin(users, eq(maintenanceOrders.assignedToId, users.id))
    .where(scope ? eq(maintenanceOrders.targetScope, scope) : undefined)
    .orderBy(desc(maintenanceOrders.createdAt))
    .limit(150);

  const fileMap = await getFilesByEntityIds(
    "MAINTENANCE_ORDER",
    rows.map((r) => r.id)
  );

  return NextResponse.json({
    items: rows.map((r) => ({ ...r, files: fileMap.get(r.id) ?? [] })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createMaintenanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu phiếu bảo trì không hợp lệ." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (d.targetScope === "INTERNAL_ASSET" && !d.internalAssetId) {
    return NextResponse.json(
      { error: "Vui lòng chọn Thiết bị nội bộ cần bảo trì / sửa chữa." },
      { status: 400 }
    );
  }
  if (d.targetScope === "CUSTOMER_EQUIPMENT" && !d.partnerId) {
    return NextResponse.json(
      { error: "Vui lòng chọn Khách hàng cho lịch bảo trì thiết bị kinh doanh." },
      { status: 400 }
    );
  }

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "MNT");
    let resolvedSerial = d.deviceSerialNo ? normalizeCode(d.deviceSerialNo) : null;

    // ISO 13485 Clause 6.3 Interlock: Corrective repair on an internal asset locks it automatically
    if (d.targetScope === "INTERNAL_ASSET" && d.internalAssetId) {
      const [asset] = await tx
        .select()
        .from(internalAssets)
        .where(eq(internalAssets.id, d.internalAssetId))
        .limit(1);
      if (asset) {
        if (!resolvedSerial && asset.serialNo) resolvedSerial = asset.serialNo;
        if (d.maintenanceType === "CORRECTIVE_CM") {
          await tx
            .update(internalAssets)
            .set({
              status: "BROKEN_LOCKED",
              updatedAt: new Date(),
              version: sql`${internalAssets.version} + 1`,
            })
            .where(eq(internalAssets.id, asset.id));
        }
      }
    }

    const [order] = await tx
      .insert(maintenanceOrders)
      .values({
        code,
        targetScope: d.targetScope,
        maintenanceType: d.maintenanceType,
        internalAssetId: d.internalAssetId ?? null,
        partnerId: d.partnerId ?? null,
        productId: d.productId ?? null,
        deviceSerialNo: resolvedSerial,
        title: d.title,
        issueDescription: d.issueDescription ?? null,
        workPerformed: d.workPerformed ?? null,
        partsReplaced: d.partsReplaced ?? null,
        qualityImpactAssessment: d.qualityImpactAssessment ?? null,
        costVnd: d.costVnd.toFixed(2),
        scheduledDate: d.scheduledDate,
        status: d.maintenanceType === "CORRECTIVE_CM" ? "IN_PROGRESS" : "SCHEDULED",
        assignedToId: d.assignedToId ?? auth.user.id,
        createdBy: auth.user.id,
      })
      .returning();

    if (!order) throw new Error("Failed to create maintenance order");

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "MAINTENANCE_ORDER_CREATE",
      entityType: "MAINTENANCE_ORDER",
      entityId: order.id,
      afterJson: {
        code: order.code,
        targetScope: order.targetScope,
        maintenanceType: order.maintenanceType,
      },
    });
    return order;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
