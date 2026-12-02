import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { productionOrders, products, qcRecords } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";

const createQcSchema = z.object({
  productionOrderId: z.string().uuid(),
  hwStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PASS"),
  swStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PASS"),
  perfStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PASS"),
  inspectedQty: z.coerce.number().positive(),
  passedQty: z.coerce.number().min(0),
  failedQty: z.coerce.number().min(0),
  serialList: z.array(z.string().trim().min(1)).default([]),
  notes: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const [countRes] = await db.select({ total: sql<number>`count(*)::int` }).from(qcRecords);
  const items = await db
    .select({
      id: qcRecords.id,
      code: qcRecords.code,
      productionOrderId: qcRecords.productionOrderId,
      lsxCode: productionOrders.code,
      orderKind: productionOrders.orderKind,
      locationId: productionOrders.locationId,
      productId: qcRecords.productId,
      sku: products.sku,
      productName: products.name,
      lotCode: qcRecords.lotCode,
      serialList: qcRecords.serialList,
      hwStatus: qcRecords.hwStatus,
      swStatus: qcRecords.swStatus,
      perfStatus: qcRecords.perfStatus,
      inspectedQty: qcRecords.inspectedQty,
      passedQty: qcRecords.passedQty,
      failedQty: qcRecords.failedQty,
      overallResult: qcRecords.overallResult,
      version: qcRecords.version,
      createdAt: qcRecords.createdAt,
    })
    .from(qcRecords)
    .innerJoin(productionOrders, eq(qcRecords.productionOrderId, productionOrders.id))
    .innerJoin(products, eq(qcRecords.productId, products.id))
    .orderBy(desc(qcRecords.createdAt))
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
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createQcSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu hồ sơ QC không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.passedQty + data.failedQty > data.inspectedQty) {
    return NextResponse.json(
      { error: "Tổng số lượng Đạt + Không đạt không được vượt số lượng kiểm tra." },
      { status: 400 }
    );
  }

  const [lsx] = await db
    .select()
    .from(productionOrders)
    .where(eq(productionOrders.id, data.productionOrderId))
    .limit(1);

  if (!lsx) {
    return NextResponse.json({ error: "Không tìm thấy Lệnh sản xuất." }, { status: 404 });
  }
  if (!["ASSEMBLED", "IN_QC", "PARTIAL_STOCKED"].includes(lsx.stageStatus)) {
    return NextResponse.json(
      { error: `LSX ${lsx.code} chưa hoàn chỉnh lắp ráp (trạng thái hiện tại: ${lsx.stageStatus}).` },
      { status: 400 }
    );
  }

  const allPass =
    data.hwStatus === "PASS" &&
    data.swStatus === "PASS" &&
    data.perfStatus === "PASS" &&
    data.passedQty > 0;
  const overallResult = allPass ? "PASSED" : data.failedQty > 0 ? "FAILED" : "PENDING";

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "QC");
    const [qc] = await tx
      .insert(qcRecords)
      .values({
        code,
        productionOrderId: lsx.id,
        productId: lsx.productId,
        lotCode: lsx.autoLotCode,
        serialList: data.serialList,
        hwStatus: data.hwStatus,
        swStatus: data.swStatus,
        perfStatus: data.perfStatus,
        inspectedQty: data.inspectedQty.toFixed(4),
        passedQty: data.passedQty.toFixed(4),
        failedQty: data.failedQty.toFixed(4),
        overallResult,
        inspectedBy: auth.user.id,
        inspectedAt: new Date(),
        notes: data.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (!qc) throw new Error("Failed to create QC record");

    await tx
      .update(productionOrders)
      .set({ stageStatus: "IN_QC", updatedAt: new Date(), updatedBy: auth.user.id })
      .where(eq(productionOrders.id, lsx.id));

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "QC_RECORD_CREATE",
      entityType: "QC_RECORD",
      entityId: qc.id,
      afterJson: { code: qc.code, overallResult, passedQty: qc.passedQty },
    });
    return qc;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
