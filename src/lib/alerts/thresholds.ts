import { z } from "zod";

/**
 * Configurable alert thresholds (system_settings key `alert_thresholds`).
 * Yêu cầu V3 mục 6: "Ngưỡng, thời hạn và người nhận cần duyệt cấu hình"; mục 8: ngày 25 hằng tháng.
 */
export const ALERT_THRESHOLDS_KEY = "alert_thresholds";

export const alertThresholdsSchema = z.object({
  /** Ngày trong tháng bắt đầu cảnh báo kiểm kê / hoàn trả NVL (CB08, CB11). */
  monthlyInventoryAlertDay: z.coerce.number().int().min(1).max(28).default(25),
  /** CB08 cũng bật khi còn ≤ N ngày đến cuối tháng. */
  stocktakeRemindBeforeMonthEndDays: z.coerce.number().int().min(0).max(15).default(5),
  /** CB09: còn ≤ N ngày đến cuối tháng mà bộ phận chưa kiểm kê. */
  stocktakeWarningBeforeMonthEndDays: z.coerce.number().int().min(0).max(15).default(2),
  /** CB03: PR không có hạn xử lý → quá hạn sau N ngày kể từ khi lập. */
  prProcessingDays: z.coerce.number().int().min(1).max(90).default(3),
  /** CB06: NVL tại bộ phận không được cập nhật sử dụng sau N ngày. */
  usageUpdateOverdueDays: z.coerce.number().int().min(1).max(90).default(7),
  /** CB07: lô hàng còn ≤ N ngày đến hạn dùng. */
  expiryWarningDays: z.coerce.number().int().min(1).max(365).default(30),
  /** Cảnh báo chưa xử lý sau N ngày được chuyển cấp (ESCALATED). */
  escalateAfterDays: z.coerce.number().int().min(1).max(60).default(3),
  /** Kế toán: số ngày trước hạn bắt đầu cảnh báo sắp đến hạn. */
  debtDueSoonDays: z.coerce.number().int().min(0).max(90).default(7),
  legalExpiryNoticeDays: z.array(z.coerce.number().int().min(1).max(365)).default([90, 60, 30]),
});

export type AlertThresholds = z.infer<typeof alertThresholdsSchema>;

export const DEFAULT_ALERT_THRESHOLDS: AlertThresholds = alertThresholdsSchema.parse({});

/** Merges a stored JSON value with defaults; invalid fields fall back to the default. */
export function normalizeAlertThresholds(raw: unknown): AlertThresholds {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...DEFAULT_ALERT_THRESHOLDS };
  const shape = alertThresholdsSchema.shape;
  for (const key of Object.keys(shape) as (keyof typeof shape)[]) {
    if (obj[key] === undefined) continue;
    const parsed = shape[key].safeParse(obj[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as AlertThresholds;
}

export interface MonthWindow {
  /** CB08 window: from the configured day, or within N days of month end. */
  stocktakeDue: boolean;
  /** CB09: last N days of the month. */
  stocktakeUrgent: boolean;
  /** CB11: surplus NVL should be returned from the configured day on. */
  returnDue: boolean;
}

export function monthWindow(todayStr: string, t: AlertThresholds): MonthWindow {
  const y = Number(todayStr.slice(0, 4));
  const m = Number(todayStr.slice(5, 7));
  const day = Number(todayStr.slice(8, 10));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const left = last - day;
  return {
    stocktakeDue: day >= t.monthlyInventoryAlertDay || left <= t.stocktakeRemindBeforeMonthEndDays,
    stocktakeUrgent: left <= t.stocktakeWarningBeforeMonthEndDays,
    returnDue: day >= t.monthlyInventoryAlertDay,
  };
}

/** YYYY-MM-DD shifted by `days` (calendar arithmetic in UTC, no DST issues). */
export function addDays(dayStr: string, days: number): string {
  const d = new Date(`${dayStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
