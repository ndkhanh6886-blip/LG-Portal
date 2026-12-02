import { NextRequest, NextResponse } from "next/server";
import { desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  appTickets,
  deliverySlipItems,
  deliverySlips,
  deviceCertificates,
  iqcInspections,
  maintenanceOrders,
  ncrCapaRecords,
  partners,
  productionOrders,
  productionOrderStageLogs,
  products,
  qcRecordMeasurements,
  qcRecords,
  salesOrders,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";

/**
 * ISO 13485 Clause 7.5.9 & NĐ 98 — 1-Click End-to-End Traceability by Lot Code or Serial Number.
 * Traces: IQC -> LSX & DHR Stages -> FQC & Measurements -> CO/CQ/COA -> Delivery Slip / Customer SO -> APP Incidents -> NCR/CAPA.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim().toUpperCase();
  if (q.length < 2) {
    return NextResponse.json(
      { error: "Vui lòng nhập Số Lot hoặc Số Serial (tối thiểu 2 ký tự) để truy xuất." },
      { status: 400 }
    );
  }

  const pattern = `%${q}%`;

  const [lsxRows, qcRows, certRows, iqcRows, ncrRows, ticketRows, deliveryRows] = await Promise.all([
    db
      .select({
        id: productionOrders.id,
        code: productionOrders.code,
        sku: products.sku,
        productName: products.name,
        autoLotCode: productionOrders.autoLotCode,
        serialNumbers: productionOrders.serialNumbers,
        plannedQty: productionOrders.plannedQty,
        stockedQty: productionOrders.stockedQty,
        stageStatus: productionOrders.stageStatus,
        createdAt: productionOrders.createdAt,
      })
      .from(productionOrders)
      .innerJoin(products, eq(productionOrders.productId, products.id))
      .where(
        or(
          ilike(productionOrders.autoLotCode, pattern),
          ilike(productionOrders.code, pattern),
          sql`${productionOrders.serialNumbers}::text ILIKE ${pattern}`
        )
      )
      .orderBy(desc(productionOrders.createdAt))
      .limit(10),

    db
      .select({
        id: qcRecords.id,
        code: qcRecords.code,
        sku: products.sku,
        productName: products.name,
        lotCode: qcRecords.lotCode,
        serialList: qcRecords.serialList,
        hwStatus: qcRecords.hwStatus,
        swStatus: qcRecords.swStatus,
        perfStatus: qcRecords.perfStatus,
        overallResult: qcRecords.overallResult,
        inspectedAt: qcRecords.inspectedAt,
      })
      .from(qcRecords)
      .innerJoin(products, eq(qcRecords.productId, products.id))
      .where(
        or(
          ilike(qcRecords.lotCode, pattern),
          ilike(qcRecords.code, pattern),
          sql`${qcRecords.serialList}::text ILIKE ${pattern}`
        )
      )
      .orderBy(desc(qcRecords.createdAt))
      .limit(10),

    db
      .select({
        id: deviceCertificates.id,
        code: deviceCertificates.code,
        certType: deviceCertificates.certType,
        sku: products.sku,
        productName: products.name,
        lotCode: deviceCertificates.lotCode,
        serialNo: deviceCertificates.serialNo,
        manufactureDate: deviceCertificates.manufactureDate,
        standardApplied: deviceCertificates.standardApplied,
      })
      .from(deviceCertificates)
      .innerJoin(products, eq(deviceCertificates.productId, products.id))
      .where(
        or(
          ilike(deviceCertificates.lotCode, pattern),
          ilike(deviceCertificates.serialNo, pattern),
          ilike(deviceCertificates.code, pattern)
        )
      )
      .orderBy(desc(deviceCertificates.issuedAt))
      .limit(10),

    db
      .select({
        id: iqcInspections.id,
        code: iqcInspections.code,
        sku: products.sku,
        productName: products.name,
        lotCode: iqcInspections.lotCode,
        decision: iqcInspections.decision,
        supplierCoaVerified: iqcInspections.supplierCoaVerified,
        inspectedAt: iqcInspections.inspectedAt,
      })
      .from(iqcInspections)
      .innerJoin(products, eq(iqcInspections.productId, products.id))
      .where(or(ilike(iqcInspections.lotCode, pattern), ilike(iqcInspections.code, pattern)))
      .orderBy(desc(iqcInspections.inspectedAt))
      .limit(10),

    db
      .select({
        id: ncrCapaRecords.id,
        code: ncrCapaRecords.code,
        sourceType: ncrCapaRecords.sourceType,
        lotCode: ncrCapaRecords.lotCode,
        serialNo: ncrCapaRecords.serialNo,
        severity: ncrCapaRecords.severity,
        defectDescription: ncrCapaRecords.defectDescription,
        disposition: ncrCapaRecords.disposition,
        status: ncrCapaRecords.status,
      })
      .from(ncrCapaRecords)
      .where(
        or(
          ilike(ncrCapaRecords.lotCode, pattern),
          ilike(ncrCapaRecords.serialNo, pattern),
          ilike(ncrCapaRecords.code, pattern)
        )
      )
      .orderBy(desc(ncrCapaRecords.createdAt))
      .limit(10),

    db
      .select({
        id: appTickets.id,
        code: appTickets.code,
        ticketType: appTickets.ticketType,
        partnerName: partners.name,
        deviceSerialNo: appTickets.deviceSerialNo,
        currentStep: appTickets.currentStep,
        status: appTickets.status,
      })
      .from(appTickets)
      .innerJoin(partners, eq(appTickets.partnerId, partners.id))
      .where(or(ilike(appTickets.deviceSerialNo, pattern), ilike(appTickets.code, pattern)))
      .orderBy(desc(appTickets.createdAt))
      .limit(10),

    db
      .select({
        pgCode: deliverySlips.code,
        deliveryDate: deliverySlips.deliveryDate,
        soCode: salesOrders.code,
        customerName: partners.name,
        sku: products.sku,
        lotCode: deliverySlipItems.lotCodeNorm,
        serialNo: deliverySlipItems.serialNoNorm,
        quantity: deliverySlipItems.quantity,
      })
      .from(deliverySlipItems)
      .innerJoin(deliverySlips, eq(deliverySlipItems.deliverySlipId, deliverySlips.id))
      .innerJoin(products, eq(deliverySlipItems.productId, products.id))
      .leftJoin(salesOrders, eq(deliverySlips.salesOrderId, salesOrders.id))
      .leftJoin(partners, eq(salesOrders.partnerId, partners.id))
      .where(
        or(
          ilike(deliverySlipItems.lotCodeNorm, pattern),
          ilike(deliverySlipItems.serialNoNorm, pattern)
        )
      )
      .orderBy(desc(deliverySlips.createdAt))
      .limit(10),
  ]);

  const lsxIds = lsxRows.map((l) => l.id);
  const dhrStages =
    lsxIds.length === 0
      ? []
      : await db
          .select()
          .from(productionOrderStageLogs)
          .where(inArray(productionOrderStageLogs.productionOrderId, lsxIds));

  const qcIds = qcRows.map((x) => x.id);
  const qcMeasurements =
    qcIds.length === 0
      ? []
      : await db
          .select()
          .from(qcRecordMeasurements)
          .where(inArray(qcRecordMeasurements.qcRecordId, qcIds));

  return NextResponse.json({
    query: q,
    productionOrders: lsxRows.map((l) => ({
      ...l,
      dhrStages: dhrStages.filter((s) => s.productionOrderId === l.id),
    })),
    qcRecords: qcRows.map((x) => ({
      ...x,
      measurements: qcMeasurements.filter((m) => m.qcRecordId === x.id),
    })),
    certificates: certRows,
    iqcInspections: iqcRows,
    deliveries: deliveryRows,
    appTickets: ticketRows,
    ncrCapa: ncrRows,
    maintenanceOrders: await db
      .select({
        id: maintenanceOrders.id,
        code: maintenanceOrders.code,
        targetScope: maintenanceOrders.targetScope,
        maintenanceType: maintenanceOrders.maintenanceType,
        deviceSerialNo: maintenanceOrders.deviceSerialNo,
        title: maintenanceOrders.title,
        partsReplaced: maintenanceOrders.partsReplaced,
        scheduledDate: maintenanceOrders.scheduledDate,
        completedDate: maintenanceOrders.completedDate,
        status: maintenanceOrders.status,
      })
      .from(maintenanceOrders)
      .where(
        or(
          ilike(maintenanceOrders.deviceSerialNo, pattern),
          ilike(maintenanceOrders.code, pattern)
        )
      )
      .orderBy(desc(maintenanceOrders.createdAt))
      .limit(10),
  });
}
