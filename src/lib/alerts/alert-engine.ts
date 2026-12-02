import { and, eq, inArray, lt, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  alerts,
  appTickets,
  debtLedgers,
  deliverySlips,
  goodsReceipts,
  invoices,
  legalContracts,
  legalProductRegistrations,
  payments,
  productionOrders,
  products,
  purchaseOrders,
  warehouseStockBalances,
} from "@/db/schema";
import { computeDebtState, getTodayVietnamDateStr } from "@/lib/accounting/debt-calc";

/** Arbitrary constant key for pg advisory lock of the alert sweep. */
const ALERT_SWEEP_LOCK_KEY = 7_302_026;

/** Alert codes owned by this sweep (only these are auto-resolved). */
const SWEEP_ALERT_CODES = [
  "CB01",
  "CB04",
  "CB13",
  "CB16",
  "CB18",
  "ACC_INVOICE_MISMATCH",
  "ACC_MISSING_DUE_DATE",
  "ACC_UNCONFIRMED_PAYMENT",
  "APP_DEMO_OVERDUE",
  "LEG_CONTRACT_EXPIRING",
  "LEG_REG_EXPIRING",
] as const;

interface AlertCandidate {
  alertCode: string;
  dedupKey: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  message: string;
  entityType: string;
  entityId: string;
}

/**
 * Evaluates live DB state and upserts deduplicated alerts (CB01-CB21 + Accounting).
 * Strictly enforces CB15: Alerts NEVER mutate inventory balances.
 */
export async function runAlertEvaluationSweep(): Promise<{
  evaluatedAt: string;
  activeCount: number;
  createdCount: number;
  resolvedCount: number;
  skipped: boolean;
}> {
  const todayStr = getTodayVietnamDateStr();
  const candidates: AlertCandidate[] = [];

  // 1. CB01: Low stock below minStockQty
  const lowStockRows = await db
    .select({
      productId: products.id,
      sku: products.sku,
      name: products.name,
      minStockQty: products.minStockQty,
      totalOnHand: sql<string>`COALESCE(SUM(${warehouseStockBalances.qtyOnHand}), 0)`,
    })
    .from(products)
    .leftJoin(warehouseStockBalances, eq(warehouseStockBalances.productId, products.id))
    .where(and(eq(products.isActive, true), eq(products.isStockTracked, true), sql`${products.minStockQty} > 0`))
    .groupBy(products.id);

  for (const r of lowStockRows) {
    if (Number(r.totalOnHand) < Number(r.minStockQty)) {
      candidates.push({
        alertCode: "CB01",
        dedupKey: `CB01:PRODUCT:${r.productId}`,
        severity: "WARNING",
        title: `CB01: Tồn kho dưới định mức (${r.sku})`,
        message: `${r.sku} — ${r.name}: tồn hiện tại ${Number(r.totalOnHand)} < định mức ${Number(r.minStockQty)}.`,
        entityType: "PRODUCT",
        entityId: r.productId,
      });
    }
  }

  // 2. CB04: Issued PR_DEPT_ISSUE PG not yet confirmed received by dept
  const unreceivedSlips = await db
    .select({ id: deliverySlips.id, code: deliverySlips.code })
    .from(deliverySlips)
    .where(and(eq(deliverySlips.slipType, "PR_DEPT_ISSUE"), eq(deliverySlips.status, "ISSUED")));

  for (const s of unreceivedSlips) {
    candidates.push({
      alertCode: "CB04",
      dedupKey: `CB04:PG:${s.id}`,
      severity: "WARNING",
      title: `CB04: Bộ phận chưa xác nhận nhận NVL (${s.code})`,
      message: `Phiếu xuất ${s.code} đã xuất kho nhưng phòng nhận chưa xác nhận tiếp nhận.`,
      entityType: "DELIVERY_SLIP",
      entityId: s.id,
    });
  }

  // 3. CB13: PO past expectedDeliveryDate
  const latePos = await db
    .select({ id: purchaseOrders.id, code: purchaseOrders.code, expectedDeliveryDate: purchaseOrders.expectedDeliveryDate })
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.status, "ORDERED"),
        lt(purchaseOrders.expectedDeliveryDate, todayStr)
      )
    );

  for (const po of latePos) {
    candidates.push({
      alertCode: "CB13",
      dedupKey: `CB13:PO:${po.id}`,
      severity: "WARNING",
      title: `CB13: Đơn mua hàng quá hạn giao (${po.code})`,
      message: `PO ${po.code} quá hạn giao dự kiến (${po.expectedDeliveryDate}).`,
      entityType: "PURCHASE_ORDER",
      entityId: po.id,
    });
  }

  // 4. CB16: LSX ASSEMBLED not yet QC
  const unQcLsx = await db
    .select({ id: productionOrders.id, code: productionOrders.code })
    .from(productionOrders)
    .where(eq(productionOrders.stageStatus, "ASSEMBLED"));

  for (const lsx of unQcLsx) {
    candidates.push({
      alertCode: "CB16",
      dedupKey: `CB16:LSX:${lsx.id}`,
      severity: "WARNING",
      title: `CB16: Lắp ráp hoàn chỉnh chưa QC (${lsx.code})`,
      message: `Lệnh sản xuất ${lsx.code} đã hoàn chỉnh lắp ráp nhưng chưa được kiểm tra QC.`,
      entityType: "PRODUCTION_ORDER",
      entityId: lsx.id,
    });
  }

  // 5. CB18: Pending PN not yet confirmed by Warehouse
  const pendingPns = await db
    .select({ id: goodsReceipts.id, code: goodsReceipts.code, receiptType: goodsReceipts.receiptType })
    .from(goodsReceipts)
    .where(eq(goodsReceipts.status, "PENDING_CONFIRM"));

  for (const pn of pendingPns) {
    candidates.push({
      alertCode: "CB18",
      dedupKey: `CB18:PN:${pn.id}`,
      severity: "INFO",
      title: `CB18: Phiếu nhập chờ Kho xác nhận (${pn.code})`,
      message: `Phiếu nhập ${pn.code} (${pn.receiptType}) đang chờ Kho xác nhận thực nhập.`,
      entityType: "GOODS_RECEIPT",
      entityId: pn.id,
    });
  }

  // 6. Accounting Alerts: Overdue / Due Soon / Missing Due Date / Invoice Mismatch / Unconfirmed Payments
  const openDebts = await db
    .select()
    .from(debtLedgers)
    .where(eq(debtLedgers.isFinanciallyClosed, false));

  for (const d of openDebts) {
    if (!d.dueDate) {
      candidates.push({
        alertCode: "ACC_MISSING_DUE_DATE",
        dedupKey: `ACC_MISSING_DUE:DEBT:${d.id}`,
        severity: "WARNING",
        title: `Kế toán: Công nợ thiếu hạn thanh toán (${d.debtType})`,
        message: `Chứng từ công nợ ${d.sourceType} chưa có hạn thanh toán.`,
        entityType: "DEBT_LEDGER",
        entityId: d.id,
      });
      continue;
    }

    const st = computeDebtState({
      totalObligation: Number(d.totalObligation),
      paidAmount: Number(d.paidAmount),
      dueDate: d.dueDate,
      todayStr,
    });

    if (st.overdueStatus === "OVERDUE") {
      candidates.push({
        alertCode: d.debtType === "AR" ? "ACC_OVERDUE_AR" : "ACC_OVERDUE_AP",
        dedupKey: `ACC_OVERDUE:DEBT:${d.id}`,
        severity: "CRITICAL",
        title: `${d.debtType === "AR" ? "KH" : "NCC"} quá hạn ${st.overdueDays} ngày`,
        message: `Còn ${st.overdueAmount.toLocaleString("vi-VN")} đ quá hạn từ ${d.dueDate} (${st.paymentStatus}).`,
        entityType: "DEBT_LEDGER",
        entityId: d.id,
      });
    } else if (st.overdueStatus === "DUE_SOON" || st.overdueStatus === "DUE_TODAY") {
      candidates.push({
        alertCode: d.debtType === "AR" ? "ACC_DUE_SOON_AR" : "ACC_DUE_SOON_AP",
        dedupKey: `ACC_DUE_SOON:DEBT:${d.id}`,
        severity: "WARNING",
        title: `${d.debtType === "AR" ? "KH" : "NCC"} sắp đến hạn thanh toán`,
        message: `Còn ${st.remainingAmount.toLocaleString("vi-VN")} đ đến hạn ngày ${d.dueDate}.`,
        entityType: "DEBT_LEDGER",
        entityId: d.id,
      });
    }
  }

  const mismatchInvs = await db
    .select({ id: invoices.id, code: invoices.code })
    .from(invoices)
    .where(eq(invoices.isAmountMismatch, true));
  for (const inv of mismatchInvs) {
    candidates.push({
      alertCode: "ACC_INVOICE_MISMATCH",
      dedupKey: `ACC_INV_MISMATCH:${inv.id}`,
      severity: "CRITICAL",
      title: `Kế toán: Sai lệch giá trị hóa đơn (${inv.code})`,
      message: `Hóa đơn ${inv.code} có giá trị không khớp với chứng từ PGH/PO gốc.`,
      entityType: "INVOICE",
      entityId: inv.id,
    });
  }

  const unconfirmedPays = await db
    .select({ id: payments.id, code: payments.code, amount: payments.amount })
    .from(payments)
    .where(eq(payments.status, "RECORDED"));
  for (const pay of unconfirmedPays) {
    candidates.push({
      alertCode: "ACC_UNCONFIRMED_PAYMENT",
      dedupKey: `ACC_PAY_UNCONFIRMED:${pay.id}`,
      severity: "INFO",
      title: `Kế toán: Thanh toán chờ xác nhận (${pay.code})`,
      message: `Chứng từ thanh toán ${pay.code} (${Number(pay.amount).toLocaleString("vi-VN")} đ) chưa được Kế toán xác nhận.`,
      entityType: "PAYMENT",
      entityId: pay.id,
    });
  }

  // 7. Legal & Application Alerts: TBYT/ISO expiring <= 90 days, Contracts expiring <= 60 days, Demo overdue
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const legalRegs = await db.select().from(legalProductRegistrations);
  for (const reg of legalRegs) {
    if (!reg.expiryDate) continue;
    const daysLeft = Math.floor(
      (Date.parse(`${reg.expiryDate}T00:00:00Z`) - todayMs) / (24 * 60 * 60 * 1000)
    );
    if (daysLeft <= 90) {
      candidates.push({
        alertCode: "LEG_REG_EXPIRING",
        dedupKey: `LEG_REG_EXP:${reg.id}`,
        severity: daysLeft < 0 ? "CRITICAL" : "WARNING",
        title: `Pháp chế: Hồ sơ ${reg.regType} (${reg.licenseNumber}) ${daysLeft < 0 ? "ĐÃ HẾT HẠN" : `còn ${daysLeft} ngày`}`,
        message: `Hồ sơ pháp lý ${reg.code} hết hạn ngày ${reg.expiryDate}.`,
        entityType: "LEGAL_PRODUCT_REGISTRATION",
        entityId: reg.id,
      });
    }
  }

  const legalCts = await db.select().from(legalContracts);
  for (const ct of legalCts) {
    if (!ct.expiryDate || ct.reviewStatus === "TERMINATED") continue;
    const daysLeft = Math.floor(
      (Date.parse(`${ct.expiryDate}T00:00:00Z`) - todayMs) / (24 * 60 * 60 * 1000)
    );
    if (daysLeft <= 60) {
      candidates.push({
        alertCode: "LEG_CONTRACT_EXPIRING",
        dedupKey: `LEG_CT_EXP:${ct.id}`,
        severity: daysLeft < 0 ? "CRITICAL" : "WARNING",
        title: `Pháp chế: Hợp đồng ${ct.code} ${daysLeft < 0 ? "ĐÃ HẾT HẠN" : `sắp hết hạn (${daysLeft} ngày)`}`,
        message: `${ct.title} — ngày hết hạn ${ct.expiryDate}.`,
        entityType: "LEGAL_CONTRACT",
        entityId: ct.id,
      });
    }
  }

  const demoTickets = await db
    .select()
    .from(appTickets)
    .where(and(eq(appTickets.ticketType, "DEMO_6_STEPS"), lt(appTickets.demoReturnDueDate, todayStr)));
  for (const t of demoTickets) {
    if (t.currentStep >= 6) continue;
    candidates.push({
      alertCode: "APP_DEMO_OVERDUE",
      dedupKey: `APP_DEMO_OVERDUE:${t.id}`,
      severity: "WARNING",
      title: `APP: Thiết bị Demo quá hạn thu hồi (${t.code})`,
      message: `Phiếu Demo ${t.code} (Serial: ${t.deviceSerialNo || "—"}) quá hạn thu hồi ${t.demoReturnDueDate}.`,
      entityType: "APP_TICKET",
      entityId: t.id,
    });
  }

  // Persist inside one transaction guarded by an advisory lock so that a scheduled sweep and a
  // manual "Quét ngay" never interleave. Conditions that no longer hold are auto-resolved.
  const { createdCount, resolvedCount, skipped } = await db.transaction(async (tx) => {
    const lockRes = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(${ALERT_SWEEP_LOCK_KEY}) AS locked`
    );
    if (!lockRes.rows[0]?.locked) return { createdCount: 0, resolvedCount: 0, skipped: true };

    const uniqueCandidates = [...new Map(candidates.map((c) => [c.dedupKey, c])).values()];
    let created = 0;
    for (let i = 0; i < uniqueCandidates.length; i += 500) {
      const chunk = uniqueCandidates.slice(i, i + 500);
      const inserted = await tx
        .insert(alerts)
        .values(chunk.map((c) => ({ ...c, status: "ACTIVE" })))
        .onConflictDoNothing()
        .returning({ id: alerts.id });
      created += inserted.length;
    }

    const activeKeys = uniqueCandidates.map((c) => c.dedupKey);
    const resolved = await tx
      .update(alerts)
      .set({ status: "RESOLVED", resolvedAt: new Date() })
      .where(
        and(
          inArray(alerts.status, ["ACTIVE", "ESCALATED"]),
          inArray(alerts.alertCode, [...SWEEP_ALERT_CODES]),
          activeKeys.length > 0 ? notInArray(alerts.dedupKey, activeKeys) : undefined
        )
      )
      .returning({ id: alerts.id });
    return { createdCount: created, resolvedCount: resolved.length, skipped: false };
  });

  return {
    evaluatedAt: new Date().toISOString(),
    activeCount: candidates.length,
    createdCount,
    resolvedCount,
    skipped,
  };
}
