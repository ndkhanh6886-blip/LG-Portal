import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  goodsReceiptItems,
  goodsReceipts,
  productionOrders,
  products,
  qcProtocolParameters,
  qcRecordMeasurements,
  qcRecords,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { gradeMeasurement } from "@/lib/qc/grading";

const measurementInputSchema = z.object({
  parameterId: z.string().uuid(),
  measuredValue: z.string().trim().min(1),
  notes: z.string().optional().nullable(),
});

const createQcSchema = z.object({
  productionOrderId: z.string().uuid(),
  hwStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PASS"),
  swStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PASS"),
  perfStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PASS"),
  inspectedQty: z.coerce.number().positive(),
  passedQty: z.coerce.number().min(0),
  failedQty: z.coerce.number().min(0),
  serialList: z.array(z.string().trim().min(1)).default([]),
  measurements: z.array(measurementInputSchema).default([]),
  notes: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const [countRes] = await db.select({ total: sql<number>`count(*)::int` }).from(qcRecords);
  const rows = await db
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

  const ids = rows.map((r) => r.id);
  const meas =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(qcRecordMeasurements)
          .where(inArray(qcRecordMeasurements.qcRecordId, ids));

  const measByQc = new Map<string, typeof meas>();
  for (const m of meas) {
    const arr = measByQc.get(m.qcRecordId) ?? [];
    arr.push(m);
    measByQc.set(m.qcRecordId, arr);
  }

  // Aggregate already handed-over PN quantities & PN codes per QC record
  const handoverRows =
    ids.length === 0
      ? []
      : await db
          .select({
            qcId: goodsReceipts.sourceRefId,
            pnCode: goodsReceipts.code,
            pnStatus: goodsReceipts.status,
            qty: goodsReceiptItems.quantity,
          })
          .from(goodsReceiptItems)
          .innerJoin(goodsReceipts, eq(goodsReceiptItems.goodsReceiptId, goodsReceipts.id))
          .where(
            and(
              eq(goodsReceipts.sourceRefType, "QC_RECORD"),
              inArray(goodsReceipts.sourceRefId, ids),
              sql`${goodsReceipts.status} <> 'CANCELED'`
            )
          );

  const handoverByQc = new Map<string, { qty: number; pnCodes: string[] }>();
  for (const h of handoverRows) {
    if (!h.qcId) continue;
    const cur = handoverByQc.get(h.qcId) ?? { qty: 0, pnCodes: [] };
    cur.qty += Number(h.qty ?? 0);
    if (!cur.pnCodes.includes(h.pnCode)) cur.pnCodes.push(h.pnCode);
    handoverByQc.set(h.qcId, cur);
  }

  return NextResponse.json({
    items: rows.map((r) => {
      const ho = handoverByQc.get(r.id);
      return {
        ...r,
        measurements: measByQc.get(r.id) ?? [],
        handedOverQty: ho?.qty ?? 0,
        handoverPnCodes: ho?.pnCodes ?? [],
      };
    }),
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

  // Server-side auto-grading against device-specific QC protocol parameters
  let hwStatus = data.hwStatus;
  let swStatus = data.swStatus;
  let perfStatus = data.perfStatus;
  let criticalFailed = false;

  const gradedMeasurements: Array<{
    parameterId: string;
    stageGroup: string;
    parameterName: string;
    specDisplay: string;
    measuredValue: string;
    result: "PASS" | "FAIL";
    isCritical: boolean;
    notes: string | null;
  }> = [];

  if (data.measurements.length > 0) {
    const paramIds = data.measurements.map((m) => m.parameterId);
    const paramRows = await db
      .select()
      .from(qcProtocolParameters)
      .where(inArray(qcProtocolParameters.id, paramIds));
    const paramMap = new Map(paramRows.map((p) => [p.id, p]));

    for (const m of data.measurements) {
      const p = paramMap.get(m.parameterId);
      if (!p) continue;
      const g = gradeMeasurement(p, m.measuredValue);
      gradedMeasurements.push({
        parameterId: p.id,
        stageGroup: p.stageGroup,
        parameterName: p.parameterName,
        specDisplay: g.specDisplay,
        measuredValue: m.measuredValue,
        result: g.result,
        isCritical: p.isCritical,
        notes: m.notes ?? null,
      });
      if (g.result === "FAIL") {
        if (p.stageGroup === "HARDWARE") hwStatus = "FAIL";
        if (p.stageGroup === "SOFTWARE") swStatus = "FAIL";
        if (p.stageGroup === "PERFORMANCE") perfStatus = "FAIL";
        if (p.isCritical) criticalFailed = true;
      }
    }
  }

  const effectivePassed = criticalFailed ? 0 : data.passedQty;
  const effectiveFailed = criticalFailed ? data.inspectedQty : data.failedQty;
  const allPass =
    !criticalFailed &&
    hwStatus === "PASS" &&
    swStatus === "PASS" &&
    perfStatus === "PASS" &&
    effectivePassed > 0;
  const overallResult = allPass ? "PASSED" : effectiveFailed > 0 || criticalFailed ? "FAILED" : "PENDING";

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
        hwStatus,
        swStatus,
        perfStatus,
        inspectedQty: data.inspectedQty.toFixed(4),
        passedQty: effectivePassed.toFixed(4),
        failedQty: effectiveFailed.toFixed(4),
        overallResult,
        inspectedBy: auth.user.id,
        inspectedAt: new Date(),
        notes: data.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (!qc) throw new Error("Failed to create QC record");

    if (gradedMeasurements.length > 0) {
      await tx.insert(qcRecordMeasurements).values(
        gradedMeasurements.map((gm) => ({
          qcRecordId: qc.id,
          ...gm,
        }))
      );
    }

    await tx
      .update(productionOrders)
      .set({ stageStatus: "IN_QC", updatedAt: new Date(), updatedBy: auth.user.id })
      .where(eq(productionOrders.id, lsx.id));

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "QC_RECORD_CREATE",
      entityType: "QC_RECORD",
      entityId: qc.id,
      afterJson: {
        code: qc.code,
        overallResult,
        criticalFailed,
        measurementCount: gradedMeasurements.length,
      },
    });
    return qc;
  });

  return NextResponse.json({ item: created, measurements: gradedMeasurements }, { status: 201 });
}
