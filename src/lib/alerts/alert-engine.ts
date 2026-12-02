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
  systemSettings,
  warehouseStockBalances,
} from "@/db/schema";
import { computeDebtState, getTodayVietnamDateStr } from "@/lib/accounting/debt-calc";
import { currentPeriodVn, periodBounds, previousPeriod } from "@/lib/warehouse/stocktake";
import {
  ALERT_THRESHOLDS_KEY,
  addDays,
  monthWindow,
  normalizeAlertThresholds,
  type AlertThresholds,
} from "@/lib/alerts/thresholds";

/** Arbitrary constant key for pg advisory lock of the alert sweep. */
const ALERT_SWEEP_LOCK_KEY = 7_302_026;

/** Alert codes owned by this sweep (only these are auto-resolved / escalated). */
export const SWEEP_ALERT_CODES = [
  "CB01",
  "CB02",
  "CB03",
  "CB04",
  "CB05",
  "CB06",
  "CB07",
  "CB08",
  "CB09",
  "CB10",
  "CB11",
  "CB12",
  "CB13",
  "CB14",
  "CB16",
  "CB17",
  "CB18",
  "CB19",
  "CB20",
  "CB21",
  "ACC_INVOICE_MISMATCH",
  "ACC_MISSING_DUE_DATE",
  "ACC_UNCONFIRMED_PAYMENT",
  "ACC_OVERDUE_AR",
  "ACC_OVERDUE_AP",
  "ACC_DUE_SOON_AR",
  "ACC_DUE_SOON_AP",
  "APP_DEMO_OVERDUE",
  "LEG_CONTRACT_EXPIRING",
  "LEG_REG_EXPIRING",
] as const;

export interface AlertCandidate {
  alertCode: string;
  dedupKey: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  /** Recipient department (phòng đề xuất / phòng giữ NVL). */
  departmentId?: string | null;
}

const fmtQty = (n: number) => Number(n.toFixed(4)).toLocaleString("vi-VN");

async function loadThresholds(): Promise<AlertThresholds> {
  const [row] = await db
    .select({ valueJson: systemSettings.valueJson })
    .from(systemSettings)
    .where(eq(systemSettings.key, ALERT_THRESHOLDS_KEY))
    .limit(1);
  return normalizeAlertThresholds(row?.valueJson);
}

/** CB02 / CB03 / CB05 — open purchase requests (phiếu đề xuất). */
async function collectPurchaseRequestAlerts(out: AlertCandidate[], todayStr: string, t: AlertThresholds) {
  const openStatuses = sql`('SUBMITTED', 'APPROVED', 'PARTIAL_ISSUED')`;

  // CB02: remaining requested qty exceeds available warehouse stock (on hand − reserved).
  const shortages = await db.execute<{
    pr_id: string;
    pr_code: string;
    department_id: string;
    sku: string;
    remaining: string;
    available: string;
  }>(sql`
    SELECT pr.id AS pr_id, pr.code AS pr_code, pr.department_id, p.sku,
      (pri.requested_qty - pri.issued_qty) AS remaining,
      COALESCE((SELECT SUM(b.qty_on_hand - b.qty_reserved) FROM warehouse_stock_balances b
                WHERE b.product_id = pri.product_id), 0) AS available
    FROM purchase_requests pr
    JOIN purchase_request_items pri ON pri.purchase_request_id = pr.id
    JOIN products p ON p.id = pri.product_id
    WHERE pr.status IN ${openStatuses} AND p.is_stock_tracked = true
      AND pri.requested_qty - pri.issued_qty > 0
      AND pri.requested_qty - pri.issued_qty > COALESCE((SELECT SUM(b.qty_on_hand - b.qty_reserved)
            FROM warehouse_stock_balances b WHERE b.product_id = pri.product_id), 0)
  `);
  const byPr = new Map<string, { code: string; dept: string; lines: string[] }>();
  for (const r of shortages.rows) {
    const e = byPr.get(r.pr_id) ?? { code: r.pr_code, dept: r.department_id, lines: [] };
    e.lines.push(`${r.sku}: cần ${fmtQty(Number(r.remaining))}, khả dụng ${fmtQty(Number(r.available))}`);
    byPr.set(r.pr_id, e);
  }
  for (const [prId, e] of byPr) {
    out.push({
      alertCode: "CB02",
      dedupKey: `CB02:PR:${prId}`,
      severity: "WARNING",
      title: `CB02: Thiếu NVL cho đề xuất ${e.code}`,
      message: `Đề xuất vượt tồn khả dụng — ${e.lines.slice(0, 5).join("; ")}${e.lines.length > 5 ? "; …" : ""}.`,
      entityType: "PURCHASE_REQUEST",
      entityId: prId,
      departmentId: e.dept,
    });
  }

  // CB03: not processed within its due date (or the configured processing time when no due date).
  const createdCutoff = new Date(Date.now() - t.prProcessingDays * 86_400_000);
  const overdue = await db.execute<{ id: string; code: string; department_id: string; due_date: string | null }>(sql`
    SELECT id, code, department_id, due_date FROM purchase_requests
    WHERE status IN ${openStatuses}
      AND ((due_date IS NOT NULL AND due_date < ${todayStr}) OR (due_date IS NULL AND created_at < ${createdCutoff}))
  `);
  for (const r of overdue.rows) {
    out.push({
      alertCode: "CB03",
      dedupKey: `CB03:PR:${r.id}`,
      severity: "WARNING",
      title: `CB03: Đề xuất quá hạn xử lý (${r.code})`,
      message: r.due_date
        ? `Phiếu đề xuất ${r.code} quá hạn xử lý từ ${r.due_date}.`
        : `Phiếu đề xuất ${r.code} chưa được xử lý sau ${t.prProcessingDays} ngày.`,
      entityType: "PURCHASE_REQUEST",
      entityId: r.id,
      departmentId: r.department_id,
    });
  }

  // CB05: the requesting department still holds the same NVL code.
  const duplicates = await db.execute<{ pr_id: string; pr_code: string; department_id: string; sku: string; held: string }>(sql`
    SELECT pr.id AS pr_id, pr.code AS pr_code, pr.department_id, p.sku, SUM(dmb.qty_on_hand) AS held
    FROM purchase_requests pr
    JOIN purchase_request_items pri ON pri.purchase_request_id = pr.id
    JOIN products p ON p.id = pri.product_id
    JOIN dept_material_balances dmb ON dmb.department_id = pr.department_id AND dmb.product_id = pri.product_id
    WHERE pr.status IN ('SUBMITTED', 'APPROVED') AND dmb.qty_on_hand > 0
    GROUP BY pr.id, pr.code, pr.department_id, p.sku
  `);
  const dupByPr = new Map<string, { code: string; dept: string; lines: string[] }>();
  for (const r of duplicates.rows) {
    const e = dupByPr.get(r.pr_id) ?? { code: r.pr_code, dept: r.department_id, lines: [] };
    e.lines.push(`${r.sku} còn ${fmtQty(Number(r.held))}`);
    dupByPr.set(r.pr_id, e);
  }
  for (const [prId, e] of dupByPr) {
    out.push({
      alertCode: "CB05",
      dedupKey: `CB05:PR:${prId}`,
      severity: "INFO",
      title: `CB05: Đề xuất bổ sung khi phòng còn NVL (${e.code})`,
      message: `Phòng đề xuất vẫn còn NVL cùng mã: ${e.lines.slice(0, 5).join("; ")}. Kiểm tra trước khi cấp thêm.`,
      entityType: "PURCHASE_REQUEST",
      entityId: prId,
      departmentId: e.dept,
    });
  }
}

/** CB06 / CB08 / CB09 / CB10 / CB11 / CB12 / CB14 — NVL held at departments & month-end cycle. */
async function collectDepartmentNvlAlerts(out: AlertCandidate[], todayStr: string, t: AlertThresholds) {
  const period = currentPeriodVn();
  const prev = previousPeriod(period);
  const { start } = periodBounds(period);
  const win = monthWindow(todayStr, t);

  // CB06: NVL held with no usage update (and no new receipt) for N days.
  const staleCutoff = new Date(Date.now() - t.usageUpdateOverdueDays * 86_400_000);
  const stale = await db.execute<{ department_id: string; dept_name: string; product_id: string; sku: string; held: string }>(sql`
    SELECT b.department_id, d.name AS dept_name, b.product_id, p.sku, SUM(b.qty_on_hand) AS held
    FROM dept_material_balances b
    JOIN departments d ON d.id = b.department_id
    JOIN products p ON p.id = b.product_id
    WHERE b.qty_on_hand > 0
    GROUP BY b.department_id, d.name, b.product_id, p.sku
    HAVING COALESCE((SELECT MAX(l.created_at) FROM dept_material_ledger l
                     WHERE l.department_id = b.department_id AND l.product_id = b.product_id
                       AND l.movement_type IN ('CONSUME_USAGE', 'USAGE_ADJUST', 'RECEIVE_FROM_PG')), 'epoch') < ${staleCutoff}
  `);
  for (const r of stale.rows) {
    out.push({
      alertCode: "CB06",
      dedupKey: `CB06:DEPT:${r.department_id}:${r.product_id}`,
      severity: "INFO",
      title: `CB06: Chưa cập nhật sử dụng NVL (${r.sku})`,
      message: `${r.dept_name} đang giữ ${fmtQty(Number(r.held))} ${r.sku} nhưng chưa cập nhật sử dụng quá ${t.usageUpdateOverdueDays} ngày.`,
      entityType: "DEPARTMENT",
      entityId: r.department_id,
      departmentId: r.department_id,
    });
  }

  // Departments that must count this period: holding NVL now or with movements this month.
  const countable = await db.execute<{
    department_id: string;
    dept_name: string;
    stocktake_id: string | null;
    stocktake_status: string | null;
    surplus: string;
  }>(sql`
    WITH depts AS (
      SELECT department_id FROM dept_material_balances WHERE qty_on_hand > 0
      UNION
      SELECT department_id FROM dept_material_ledger WHERE created_at >= ${start}
    )
    SELECT d.id AS department_id, d.name AS dept_name, st.id AS stocktake_id, st.status AS stocktake_status,
      COALESCE((SELECT SUM(b.qty_on_hand) FROM dept_material_balances b WHERE b.department_id = d.id), 0)
      - COALESCE((SELECT SUM(ri.quantity) FROM dept_return_requests rr
                  JOIN dept_return_request_items ri ON ri.return_request_id = rr.id
                  WHERE rr.department_id = d.id AND rr.status = 'PENDING_WAREHOUSE'), 0) AS surplus
    FROM depts x
    JOIN departments d ON d.id = x.department_id
    LEFT JOIN dept_monthly_stocktakes st ON st.department_id = d.id AND st.period_yyyymm = ${period}
  `);
  for (const r of countable.rows) {
    const notCounted = !r.stocktake_id || r.stocktake_status === "OPEN";
    if (notCounted && win.stocktakeUrgent) {
      out.push({
        alertCode: "CB09",
        dedupKey: `CB09:DEPT:${r.department_id}:${period}`,
        severity: "CRITICAL",
        title: `CB09: ${r.dept_name} chưa kiểm kê NVL kỳ ${period}`,
        message: `Sắp hết tháng nhưng ${r.dept_name} chưa hoàn tất kiểm kê NVL tại bộ phận. Trưởng phòng xử lý ngay.`,
        entityType: "DEPARTMENT",
        entityId: r.department_id,
        departmentId: r.department_id,
      });
    } else if (notCounted && win.stocktakeDue) {
      out.push({
        alertCode: "CB08",
        dedupKey: `CB08:DEPT:${r.department_id}:${period}`,
        severity: "INFO",
        title: `CB08: Đến kỳ kiểm kê NVL tháng ${period.slice(4)}/${period.slice(0, 4)}`,
        message: `${r.dept_name}: đối chiếu NVL đã nhận, đã dùng, còn lại với thực tế trước cuối tháng.`,
        entityType: "DEPARTMENT",
        entityId: r.department_id,
        departmentId: r.department_id,
      });
    }
    const surplus = Number(r.surplus);
    if (win.returnDue && surplus > 0.0001) {
      out.push({
        alertCode: "CB11",
        dedupKey: `CB11:DEPT:${r.department_id}:${period}`,
        severity: "WARNING",
        title: `CB11: ${r.dept_name} còn NVL dư chưa hoàn trả`,
        message: `Còn ${fmtQty(surplus)} đơn vị NVL tại bộ phận chưa lập phiếu hoàn trả về Kho (mặc định không giữ lại qua kỳ).`,
        entityType: "DEPARTMENT",
        entityId: r.department_id,
        departmentId: r.department_id,
      });
    }
  }

  // CB10: stocktake with a variance waiting for a manager decision.
  const discrepancies = await db.execute<{ id: string; period_yyyymm: string; department_id: string; dept_name: string }>(sql`
    SELECT st.id, st.period_yyyymm, st.department_id, d.name AS dept_name
    FROM dept_monthly_stocktakes st JOIN departments d ON d.id = st.department_id
    WHERE st.status = 'DISCREPANCY'
  `);
  for (const r of discrepancies.rows) {
    out.push({
      alertCode: "CB10",
      dedupKey: `CB10:STOCKTAKE:${r.id}`,
      severity: "WARNING",
      title: `CB10: Chênh lệch kiểm kê ${r.dept_name} kỳ ${r.period_yyyymm}`,
      message: `Tồn thực tế khác tồn sổ. Quản lý cần duyệt cách xử lý chênh lệch.`,
      entityType: "DEPT_STOCKTAKE",
      entityId: r.id,
      departmentId: r.department_id,
    });
  }

  // CB12: return slips not yet received back by the warehouse.
  const pendingReturns = await db.execute<{ id: string; code: string; department_id: string; period_yyyymm: string }>(sql`
    SELECT id, code, department_id, period_yyyymm FROM dept_return_requests WHERE status = 'PENDING_WAREHOUSE'
  `);
  for (const r of pendingReturns.rows) {
    out.push({
      alertCode: "CB12",
      dedupKey: `CB12:RET:${r.id}`,
      severity: "WARNING",
      title: `CB12: Phiếu hoàn trả ${r.code} chưa được Kho nhập lại`,
      message: `Kho chưa xác nhận nhập lại NVL hoàn trả theo ${r.code}.`,
      entityType: "DEPT_RETURN_REQUEST",
      entityId: r.id,
      departmentId: r.department_id,
    });
  }

  // CB14: after month end, last period still has unfinished work (stocktake or returns).
  const prevBounds = periodBounds(prev);
  const unfinished = await db.execute<{ department_id: string; dept_name: string; reason: string }>(sql`
    WITH active AS (
      SELECT DISTINCT department_id FROM dept_material_ledger WHERE created_at < ${prevBounds.end}
        AND department_id IN (
          SELECT department_id FROM dept_material_ledger WHERE created_at >= ${prevBounds.start} AND created_at < ${prevBounds.end}
          UNION
          SELECT department_id FROM dept_material_balances WHERE qty_on_hand > 0
        )
    )
    SELECT d.id AS department_id, d.name AS dept_name, 'STOCKTAKE' AS reason
    FROM active a JOIN departments d ON d.id = a.department_id
    LEFT JOIN dept_monthly_stocktakes st ON st.department_id = d.id AND st.period_yyyymm = ${prev}
    WHERE st.id IS NULL OR st.status <> 'COMPLETED'
    UNION ALL
    SELECT DISTINCT d.id, d.name, 'RETURN'
    FROM dept_return_requests rr JOIN departments d ON d.id = rr.department_id
    WHERE rr.status = 'PENDING_WAREHOUSE' AND rr.period_yyyymm <= ${prev}
  `);
  const byDept = new Map<string, { name: string; reasons: Set<string> }>();
  for (const r of unfinished.rows) {
    const e = byDept.get(r.department_id) ?? { name: r.dept_name, reasons: new Set<string>() };
    e.reasons.add(r.reason === "STOCKTAKE" ? "chưa hoàn tất kiểm kê" : "còn phiếu hoàn trả chưa nhập lại");
    byDept.set(r.department_id, e);
  }
  for (const [deptId, e] of byDept) {
    out.push({
      alertCode: "CB14",
      dedupKey: `CB14:DEPT:${deptId}:${prev}`,
      severity: "CRITICAL",
      title: `CB14: ${e.name} quá hạn cuối tháng ${prev.slice(4)}/${prev.slice(0, 4)}`,
      message: `Sau cuối tháng còn nghiệp vụ chưa hoàn tất: ${[...e.reasons].join(", ")}. Báo Trưởng phòng và BGĐ.`,
      entityType: "DEPARTMENT",
      entityId: deptId,
      departmentId: deptId,
    });
  }
}

/** CB17 / CB19 / CB20 — finished goods traceability between QC and Warehouse. */
async function collectProductionReceiptAlerts(out: AlertCandidate[]) {
  // CB17: QC passed but the passed quantity has not (fully) been handed over as a PN.
  const notHanded = await db.execute<{ id: string; code: string; passed: string; handed: string }>(sql`
    SELECT q.id, q.code, q.passed_qty AS passed,
      COALESCE((SELECT SUM(gi.quantity) FROM goods_receipts g
                JOIN goods_receipt_items gi ON gi.goods_receipt_id = g.id
                WHERE g.source_ref_type = 'QC_RECORD' AND g.source_ref_id = q.id AND g.status <> 'CANCELED'), 0) AS handed
    FROM qc_records q
    WHERE q.overall_result = 'PASSED' AND q.passed_qty > 0
  `);
  for (const r of notHanded.rows) {
    const passed = Number(r.passed);
    const handed = Number(r.handed);
    if (handed + 0.0001 < passed) {
      out.push({
        alertCode: "CB17",
        dedupKey: `CB17:QC:${r.id}`,
        severity: "WARNING",
        title: `CB17: QC đạt chưa lập PN sản xuất (${r.code})`,
        message: `Hồ sơ ${r.code} đạt ${fmtQty(passed)}, mới bàn giao nhập kho ${fmtQty(handed)}.`,
        entityType: "QC_RECORD",
        entityId: r.id,
      });
    } else if (handed > passed + 0.0001) {
      out.push({
        alertCode: "CB19",
        dedupKey: `CB19:QC:${r.id}`,
        severity: "CRITICAL",
        title: `CB19: Vượt số lượng đạt QC (${r.code})`,
        message: `Tổng PN (${fmtQty(handed)}) vượt số lượng đạt QC (${fmtQty(passed)}). Kho sẽ bị chặn xác nhận.`,
        entityType: "QC_RECORD",
        entityId: r.id,
      });
    }
  }

  // CB20: pending PN lines missing a mandatory Lot/Serial (confirmation is blocked).
  const missingTrace = await db.execute<{ id: string; code: string; skus: string }>(sql`
    SELECT g.id, g.code, STRING_AGG(DISTINCT p.sku, ', ') AS skus
    FROM goods_receipts g
    JOIN goods_receipt_items gi ON gi.goods_receipt_id = g.id
    JOIN products p ON p.id = gi.product_id
    WHERE g.status IN ('DRAFT', 'PENDING_CONFIRM') AND g.receipt_type <> 'DEPT_NVL_RETURN'
      AND p.requires_lot_serial = true
      AND TRIM(gi.lot_code_norm) = '' AND TRIM(gi.serial_no_norm) = ''
    GROUP BY g.id, g.code
  `);
  for (const r of missingTrace.rows) {
    out.push({
      alertCode: "CB20",
      dedupKey: `CB20:PN:${r.id}`,
      severity: "CRITICAL",
      title: `CB20: Thiếu truy xuất Lot/Serial (${r.code})`,
      message: `Phiếu nhập ${r.code} thiếu Lot/Serial bắt buộc cho: ${r.skus}. Đã chặn xác nhận nhập kho.`,
      entityType: "GOODS_RECEIPT",
      entityId: r.id,
    });
  }
}

/**
 * Evaluates live DB state and upserts deduplicated alerts (CB01–CB21 + Accounting + Legal + APP).
 * CB15: alerts NEVER mutate inventory balances; they link the source document, keep history
 * (rows are resolved, not deleted) and escalate when left unhandled.
 */
export async function runAlertEvaluationSweep(): Promise<{
  evaluatedAt: string;
  activeCount: number;
  createdCount: number;
  resolvedCount: number;
  escalatedCount: number;
  skipped: boolean;
}> {
  const todayStr = getTodayVietnamDateStr();
  const thresholds = await loadThresholds();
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

  // 2. CB02 / CB03 / CB05: purchase requests
  await collectPurchaseRequestAlerts(candidates, todayStr, thresholds);

  // 3. CB04: Issued PR_DEPT_ISSUE PG not yet confirmed received by dept
  const unreceivedSlips = await db
    .select({ id: deliverySlips.id, code: deliverySlips.code, targetDepartmentId: deliverySlips.targetDepartmentId })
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
      departmentId: s.targetDepartmentId,
    });
  }

  // 4. CB06 / CB08–CB12 / CB14: department NVL & month-end cycle
  await collectDepartmentNvlAlerts(candidates, todayStr, thresholds);

  // 5. CB07: warehouse lots expiring within the configured window (or already expired)
  const expiryLimit = addDays(todayStr, thresholds.expiryWarningDays);
  const expiring = await db
    .select({
      id: warehouseStockBalances.id,
      sku: products.sku,
      lot: warehouseStockBalances.lotCodeNorm,
      expiryDate: warehouseStockBalances.expiryDate,
      qty: warehouseStockBalances.qtyOnHand,
    })
    .from(warehouseStockBalances)
    .innerJoin(products, eq(products.id, warehouseStockBalances.productId))
    .where(
      and(
        sql`${warehouseStockBalances.qtyOnHand} > 0`,
        sql`${warehouseStockBalances.expiryDate} IS NOT NULL`,
        sql`${warehouseStockBalances.expiryDate} <= ${expiryLimit}`
      )
    );
  for (const r of expiring) {
    const expired = (r.expiryDate ?? "") < todayStr;
    candidates.push({
      alertCode: "CB07",
      dedupKey: `CB07:STOCK:${r.id}`,
      severity: expired ? "CRITICAL" : "WARNING",
      title: `CB07: ${expired ? "Đã hết hạn dùng" : "Sắp hết hạn dùng"} (${r.sku}${r.lot ? ` / Lot ${r.lot}` : ""})`,
      message: `${fmtQty(Number(r.qty))} ${r.sku} hết hạn ngày ${r.expiryDate}.`,
      entityType: "STOCK_BALANCE",
      entityId: r.id,
    });
  }

  // 6. CB13: PO past expectedDeliveryDate
  const latePos = await db
    .select({ id: purchaseOrders.id, code: purchaseOrders.code, expectedDeliveryDate: purchaseOrders.expectedDeliveryDate })
    .from(purchaseOrders)
    .where(
      and(
        inArray(purchaseOrders.status, ["ORDERED", "PARTIAL_RECEIVED"]),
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

  // 7. CB16: LSX ASSEMBLED not yet QC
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

  // 8. CB17 / CB19 / CB20
  await collectProductionReceiptAlerts(candidates);

  // 9. CB18: Pending PN not yet confirmed by Warehouse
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

  // 10. CB21: LSX past its due date with stocked qty below plan
  const lateLsx = await db
    .select({
      id: productionOrders.id,
      code: productionOrders.code,
      dueDate: productionOrders.dueDate,
      plannedQty: productionOrders.plannedQty,
      stockedQty: productionOrders.stockedQty,
    })
    .from(productionOrders)
    .where(
      and(
        notInArray(productionOrders.stageStatus, ["COMPLETED", "CANCELED"]),
        lt(productionOrders.dueDate, todayStr),
        sql`${productionOrders.stockedQty} < ${productionOrders.plannedQty}`
      )
    );
  for (const lsx of lateLsx) {
    candidates.push({
      alertCode: "CB21",
      dedupKey: `CB21:LSX:${lsx.id}`,
      severity: "CRITICAL",
      title: `CB21: Lệnh sản xuất chưa hoàn tất (${lsx.code})`,
      message: `Đến hạn ${lsx.dueDate} nhưng mới nhập ${fmtQty(Number(lsx.stockedQty))}/${fmtQty(Number(lsx.plannedQty))} theo kế hoạch.`,
      entityType: "PRODUCTION_ORDER",
      entityId: lsx.id,
    });
  }

  // 11. Accounting Alerts: Overdue / Due Soon / Missing Due Date / Invoice Mismatch / Unconfirmed Payments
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
      dueSoonDays: thresholds.debtDueSoonDays,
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

  // 12. Legal & Application Alerts: TBYT/ISO expiring, contracts expiring, demo overdue
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const regNoticeDays = Math.max(...thresholds.legalExpiryNoticeDays, 1);
  const legalRegs = await db.select().from(legalProductRegistrations);
  for (const reg of legalRegs) {
    if (!reg.expiryDate) continue;
    const daysLeft = Math.floor(
      (Date.parse(`${reg.expiryDate}T00:00:00Z`) - todayMs) / (24 * 60 * 60 * 1000)
    );
    if (daysLeft <= regNoticeDays) {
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
  // manual "Quét ngay" never interleave. Conditions that no longer hold are auto-resolved, and
  // alerts left unhandled past the configured window are escalated (chuyển cấp).
  const { createdCount, resolvedCount, escalatedCount, skipped } = await db.transaction(async (tx) => {
    const lockRes = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(${ALERT_SWEEP_LOCK_KEY}) AS locked`
    );
    if (!lockRes.rows[0]?.locked) return { createdCount: 0, resolvedCount: 0, escalatedCount: 0, skipped: true };

    const uniqueCandidates = [...new Map(candidates.map((c) => [c.dedupKey, c])).values()];
    let created = 0;
    for (let i = 0; i < uniqueCandidates.length; i += 500) {
      const chunk = uniqueCandidates.slice(i, i + 500);
      const inserted = await tx
        .insert(alerts)
        .values(chunk.map((c) => ({ ...c, departmentId: c.departmentId ?? null, status: "ACTIVE" })))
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

    const escalateBefore = new Date(Date.now() - thresholds.escalateAfterDays * 86_400_000);
    const escalated = await tx
      .update(alerts)
      .set({ status: "ESCALATED", escalatedAt: new Date() })
      .where(
        and(
          eq(alerts.status, "ACTIVE"),
          inArray(alerts.alertCode, [...SWEEP_ALERT_CODES]),
          lt(alerts.createdAt, escalateBefore)
        )
      )
      .returning({ id: alerts.id });
    return { createdCount: created, resolvedCount: resolved.length, escalatedCount: escalated.length, skipped: false };
  });

  return {
    evaluatedAt: new Date().toISOString(),
    activeCount: candidates.length,
    createdCount,
    resolvedCount,
    escalatedCount,
    skipped,
  };
}
