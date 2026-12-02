import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { isXlsxRequest, num, parseDateRange, xlsxResponse } from "@/lib/report";
import { db } from "@/db";
import {
  goodsReceiptItems,
  goodsReceipts,
  productionOrders,
  products,
  qcProtocolParameters,
  qcTestProtocols,
  qcRecordMeasurements,
  qcRecords,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { gradeMeasurement } from "@/lib/qc/grading";
import { DomainError, parseOrThrow, readJson, withApi } from "@/lib/http";

const measurementInputSchema = z.object({
  parameterId: z.string().uuid(),
  measuredValue: z.string().trim().min(1),
  notes: z.string().optional().nullable(),
});

const createQcSchema = z.object({
  productionOrderId: z.string().uuid(),
  hwStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PENDING"),
  swStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PENDING"),
  perfStatus: z.enum(["PENDING", "PASS", "FAIL"]).default("PENDING"),
  inspectedQty: z.coerce.number().positive().max(1e6),
  passedQty: z.coerce.number().min(0),
  failedQty: z.coerce.number().min(0),
  serialList: z.array(z.string().trim().min(1)).default([]),
  measurements: z.array(measurementInputSchema).default([]),
  notes: z.string().optional().nullable(),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const { from, to } = parseDateRange(searchParams);
  const overallResult = (searchParams.get("overallResult") ?? "").trim();
  const conds = [];
  if (from) conds.push(gte(qcRecords.createdAt, from));
  if (to) conds.push(lte(qcRecords.createdAt, to));
  if (overallResult) conds.push(eq(qcRecords.overallResult, overallResult));
  const whereClause = conds.length ? and(...conds) : undefined;

  if (isXlsxRequest(searchParams)) {
    const all = await db
      .select({
        code: qcRecords.code,
        lsxCode: productionOrders.code,
        orderKind: productionOrders.orderKind,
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
        inspectedAt: qcRecords.inspectedAt,
        createdAt: qcRecords.createdAt,
      })
      .from(qcRecords)
      .innerJoin(productionOrders, eq(qcRecords.productionOrderId, productionOrders.id))
      .innerJoin(products, eq(qcRecords.productId, products.id))
      .where(whereClause)
      .orderBy(desc(qcRecords.createdAt))
      .limit(5000);
    return xlsxResponse(
      "HoSoQC",
      ["Mã QC", "LSX", "Loại", "Mã SP", "Tên SP", "Lot", "Serial", "QC phần cứng", "QC phần mềm", "QC hiệu năng", "SL kiểm", "Đạt", "Không đạt", "Kết quả", "Ngày kiểm", "Ngày lập"],
      all.map((r) => [
        r.code,
        r.lsxCode,
        r.orderKind === "DEMO" ? "Demo" : "Thương mại",
        r.sku,
        r.productName,
        r.lotCode,
        (r.serialList ?? []).join(", "),
        r.hwStatus,
        r.swStatus,
        r.perfStatus,
        num(r.inspectedQty),
        num(r.passedQty),
        num(r.failedQty),
        r.overallResult,
        r.inspectedAt,
        r.createdAt,
      ]),
      "HoSoQC"
    );
  }

  const [countRes] = await db.select({ total: sql<number>`count(*)::int` }).from(qcRecords).where(whereClause);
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
    .where(whereClause)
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

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(createQcSchema, await readJson(req), "Dữ liệu hồ sơ QC không hợp lệ.");
  if (data.passedQty + data.failedQty > data.inspectedQty) {
    throw new DomainError("Tổng số lượng Đạt + Không đạt không được vượt số lượng kiểm tra.", "QTY_MISMATCH", 400);
  }

  const [lsx] = await db
    .select()
    .from(productionOrders)
    .where(eq(productionOrders.id, data.productionOrderId))
    .limit(1);
  if (!lsx) throw new DomainError("Không tìm thấy Lệnh sản xuất.", "NOT_FOUND", 404);
  if (!["ASSEMBLED", "IN_QC", "PARTIAL_STOCKED"].includes(lsx.stageStatus)) {
    throw new DomainError(
      `LSX ${lsx.code} chưa hoàn chỉnh lắp ráp (trạng thái hiện tại: ${lsx.stageStatus}).`,
      "LSX_NOT_READY_FOR_QC",
      400
    );
  }

  // Device-specific protocol: when an active protocol exists, every parameter must be measured
  // and no foreign parameter may be submitted (no partial / fabricated inspection records).
  const [protocol] = await db
    .select({ id: qcTestProtocols.id, code: qcTestProtocols.protocolCode })
    .from(qcTestProtocols)
    .where(and(eq(qcTestProtocols.productId, lsx.productId), eq(qcTestProtocols.isActive, true)))
    .limit(1);
  if (protocol) {
    const protoParams = await db
      .select({ id: qcProtocolParameters.id, name: qcProtocolParameters.parameterName })
      .from(qcProtocolParameters)
      .where(eq(qcProtocolParameters.protocolId, protocol.id));
    const allowed = new Set(protoParams.map((p) => p.id));
    const submitted = new Set(data.measurements.map((m) => m.parameterId));
    if (submitted.size !== data.measurements.length) {
      throw new DomainError("Mỗi thông số chỉ được nhập 1 kết quả đo.", "DUPLICATE_MEASUREMENT", 400);
    }
    const foreign = data.measurements.find((m) => !allowed.has(m.parameterId));
    if (foreign) {
      throw new DomainError(
        `Thông số đo không thuộc protocol ${protocol.code} của sản phẩm.`,
        "PARAMETER_NOT_IN_PROTOCOL",
        400
      );
    }
    const missing = protoParams.filter((p) => !submitted.has(p.id));
    if (missing.length > 0) {
      throw new DomainError(
        `Chưa đo đủ thông số theo protocol ${protocol.code}: thiếu ${missing.map((m) => m.name).slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}.`,
        "MEASUREMENTS_INCOMPLETE",
        400
      );
    }
  } else if (data.measurements.length > 0) {
    throw new DomainError("Sản phẩm chưa có protocol QC hiệu lực, không thể nhập kết quả đo theo thông số.", "NO_ACTIVE_PROTOCOL", 400);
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
      if (!p) throw new DomainError("Thông số đo không tồn tại.", "PARAMETER_NOT_FOUND", 400);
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
    await tx.execute(sql`SELECT id FROM production_orders WHERE id = ${lsx.id} FOR UPDATE`);
    const [prevPassed] = await tx
      .select({ total: sql<string>`COALESCE(SUM(${qcRecords.passedQty}), 0)` })
      .from(qcRecords)
      .where(eq(qcRecords.productionOrderId, lsx.id));
    const cumulativePassed = Number(prevPassed?.total ?? 0) + effectivePassed;
    if (cumulativePassed > Number(lsx.plannedQty) + 0.0001) {
      throw new DomainError(
        `Tổng số lượng Đạt lũy kế (${cumulativePassed}) vượt số lượng kế hoạch LSX ${lsx.code} (${Number(lsx.plannedQty)}).`,
        "QC_PASSED_EXCEEDS_PLANNED",
        400
      );
    }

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
      .set({
        stageStatus: lsx.stageStatus === "PARTIAL_STOCKED" ? "PARTIAL_STOCKED" : "IN_QC",
        updatedAt: new Date(),
        updatedBy: auth.user.id,
        version: sql`${productionOrders.version} + 1`,
      })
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

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
