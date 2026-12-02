export type PaymentStatus = "UNPAID" | "PARTIAL" | "PAID";
export type OverdueStatus = "NOT_DUE" | "DUE_SOON" | "DUE_TODAY" | "OVERDUE";

export interface DebtComputationResult {
  remainingAmount: number;
  paymentStatus: PaymentStatus;
  overdueStatus: OverdueStatus;
  overdueDays: number;
  overdueAmount: number;
  agingBucket: "NOT_DUE" | "1_30" | "31_60" | "61_90" | "OVER_90";
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Returns YYYY-MM-DD in Asia/Ho_Chi_Minh (UTC+7).
 */
export function getTodayVietnamDateStr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);
}

/**
 * Computes independent paymentStatus and overdueStatus per Loc Giang V3 Section 2.7:
 * - Partial payment NEVER shifts dueDate.
 * - Example: 70% paid (PARTIAL) with 30% remaining past due -> overdueStatus = OVERDUE on the remaining 30%.
 */
export function computeDebtState(params: {
  totalObligation: number;
  paidAmount: number;
  dueDate: string | null;
  todayStr?: string;
  dueSoonDays?: number;
}): DebtComputationResult {
  const total = Math.max(0, round2(params.totalObligation));
  const paid = Math.max(0, round2(params.paidAmount));
  const remaining = Math.max(0, round2(total - paid));

  let paymentStatus: PaymentStatus;
  if (remaining === 0 && total > 0) {
    paymentStatus = "PAID";
  } else if (paid > 0 && remaining > 0) {
    paymentStatus = "PARTIAL";
  } else {
    paymentStatus = total === 0 ? "PAID" : "UNPAID";
  }

  if (remaining === 0 || !params.dueDate) {
    return {
      remainingAmount: remaining,
      paymentStatus,
      overdueStatus: "NOT_DUE",
      overdueDays: 0,
      overdueAmount: 0,
      agingBucket: "NOT_DUE",
    };
  }

  const today = params.todayStr ?? getTodayVietnamDateStr();
  const dueSoonThreshold = params.dueSoonDays ?? 7;

  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const dueMs = Date.parse(`${params.dueDate}T00:00:00Z`);
  const diffDays = Math.floor((todayMs - dueMs) / (24 * 60 * 60 * 1000));

  let overdueStatus: OverdueStatus = "NOT_DUE";
  let overdueDays = 0;
  let overdueAmount = 0;
  let agingBucket: DebtComputationResult["agingBucket"] = "NOT_DUE";

  if (diffDays > 0) {
    overdueStatus = "OVERDUE";
    overdueDays = diffDays;
    overdueAmount = remaining;
    if (diffDays <= 30) agingBucket = "1_30";
    else if (diffDays <= 60) agingBucket = "31_60";
    else if (diffDays <= 90) agingBucket = "61_90";
    else agingBucket = "OVER_90";
  } else if (diffDays === 0) {
    overdueStatus = "DUE_TODAY";
  } else if (Math.abs(diffDays) <= dueSoonThreshold) {
    overdueStatus = "DUE_SOON";
  }

  return {
    remainingAmount: remaining,
    paymentStatus,
    overdueStatus,
    overdueDays,
    overdueAmount,
    agingBucket,
  };
}
