import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  alerts,
  debtLedgers,
  deliverySlips,
  goodsReceipts,
  invoices,
  payments,
  productionOrders,
  products,
  purchaseOrders,
  warehouseStockBalances,
} from "@/db/schema";
import { computeDebtState, getTodayVietnamDateStr } from "@/lib/accounting/debt-calc";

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

  // Upsert candidates (deduplicated via partial unique index alerts_active_dedup_uq)
  let createdCount = 0;
  for (const c of candidates) {
    const inserted = await db
      .insert(alerts)
      .values({
        alertCode: c.alertCode,
        dedupKey: c.dedupKey,
        severity: c.severity,
        title: c.title,
        message: c.message,
        entityType: c.entityType,
        entityId: c.entityId,
        status: "ACTIVE",
      })
      .onConflictDoNothing()
      .returning({ id: alerts.id });
    if (inserted.length > 0) createdCount += 1;
  }

  return {
    evaluatedAt: new Date().toISOString(),
    activeCount: candidates.length,
    createdCount,
  };
}
