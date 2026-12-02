/**
 * Monthly department NVL stocktake (Kiểm kê tháng — mục 3 & 5 yêu cầu V3).
 *
 *   Đầu kỳ + nhận − sử dụng − hoàn trả (+ điều chỉnh) = tồn sổ; tồn thực tế − tồn sổ = chênh lệch.
 *
 * Pure helpers (no DB) so the rules are unit-testable.
 */

export const STOCKTAKE_STATUSES = ["OPEN", "DISCREPANCY", "COMPLETED"] as const;
export type StocktakeStatus = (typeof STOCKTAKE_STATUSES)[number];

export const STOCKTAKE_ITEM_RESOLUTIONS = ["PENDING", "MATCHED", "VARIANCE", "ADJUSTED"] as const;

const EPS = 0.0001;

export function round4(n: number): number {
  return Number(n.toFixed(4));
}

/** "202612" → true when it is a real month. */
export function isValidPeriod(period: string): boolean {
  if (!/^\d{6}$/.test(period)) return false;
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(4, 6));
  return y >= 2000 && y <= 2100 && m >= 1 && m <= 12;
}

/** Current Vietnam calendar period as YYYYMM. */
export function currentPeriodVn(now = new Date()): string {
  const s = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);
  return s.slice(0, 4) + s.slice(5, 7);
}

export function previousPeriod(period: string): string {
  let y = Number(period.slice(0, 4));
  let m = Number(period.slice(4, 6)) - 1;
  if (m === 0) {
    m = 12;
    y -= 1;
  }
  return `${y}${String(m).padStart(2, "0")}`;
}

/** [start, end) of a period in Vietnam time (UTC+7). */
export function periodBounds(period: string): { start: Date; end: Date } {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(4, 6));
  const start = new Date(`${y}-${String(m).padStart(2, "0")}-01T00:00:00.000+07:00`);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const end = new Date(`${ny}-${String(nm).padStart(2, "0")}-01T00:00:00.000+07:00`);
  return { start, end };
}

/** Days in the month of a YYYY-MM-DD date. */
export function daysInMonth(dayStr: string): number {
  const y = Number(dayStr.slice(0, 4));
  const m = Number(dayStr.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Days left until the last day of the month (0 on the last day). */
export function daysToMonthEnd(dayStr: string): number {
  return daysInMonth(dayStr) - Number(dayStr.slice(8, 10));
}

export interface StocktakeLineInput {
  opening: number;
  received: number;
  used: number;
  returned: number;
  adjusted: number;
}

/** Book quantity from the period identity. */
export function bookQty(l: StocktakeLineInput): number {
  return round4(l.opening + l.received - l.used - l.returned + l.adjusted);
}

export interface CountLine {
  itemId: string;
  bookQty: number;
  actualQty: number;
  explanation?: string | null;
}

export interface CountEvaluation {
  status: Extract<StocktakeStatus, "DISCREPANCY" | "COMPLETED">;
  lines: { itemId: string; varianceQty: number; resolution: "MATCHED" | "VARIANCE" }[];
  /** Items with a variance but no explanation (giải trình) — submission must be rejected. */
  missingExplanation: string[];
}

/** Evaluates a submitted count: any variance → DISCREPANCY (needs manager decision) and explanation. */
export function evaluateCount(lines: CountLine[]): CountEvaluation {
  const out: CountEvaluation["lines"] = [];
  const missingExplanation: string[] = [];
  for (const l of lines) {
    const variance = round4(l.actualQty - l.bookQty);
    const hasVariance = Math.abs(variance) > EPS;
    if (hasVariance && !(l.explanation ?? "").trim()) missingExplanation.push(l.itemId);
    out.push({ itemId: l.itemId, varianceQty: hasVariance ? variance : 0, resolution: hasVariance ? "VARIANCE" : "MATCHED" });
  }
  return {
    status: out.some((l) => l.resolution === "VARIANCE") ? "DISCREPANCY" : "COMPLETED",
    lines: out,
    missingExplanation,
  };
}

export interface LotBalance {
  lotCodeNorm: string;
  qtyOnHand: number;
}

/**
 * Splits a negative stocktake adjustment across lots (largest first) so no lot goes negative.
 * Returns null when the department no longer holds enough to absorb the loss.
 */
export function allocateShortage(lots: LotBalance[], shortage: number): { lotCodeNorm: string; qty: number }[] | null {
  let need = round4(shortage);
  const plan: { lotCodeNorm: string; qty: number }[] = [];
  for (const lot of [...lots].sort((a, b) => b.qtyOnHand - a.qtyOnHand)) {
    if (need <= EPS) break;
    const take = round4(Math.min(lot.qtyOnHand, need));
    if (take > EPS) {
      plan.push({ lotCodeNorm: lot.lotCodeNorm, qty: take });
      need = round4(need - take);
    }
  }
  return need > EPS ? null : plan;
}

/** Usage actually recorded for a CONSUME_USAGE entry after its later corrections. */
export function effectiveUsage(originalDelta: number, adjustmentDeltas: number[]): number {
  return round4(-originalDelta - adjustmentDeltas.reduce((s, d) => s + d, 0));
}
