"use client";

import React, { useEffect, useState } from "react";
import { ApiError, apiJson } from "@/lib/client/api";

interface Thresholds {
  monthlyInventoryAlertDay: number;
  stocktakeRemindBeforeMonthEndDays: number;
  stocktakeWarningBeforeMonthEndDays: number;
  prProcessingDays: number;
  usageUpdateOverdueDays: number;
  expiryWarningDays: number;
  escalateAfterDays: number;
  debtDueSoonDays: number;
  legalExpiryNoticeDays: number[];
}

const FIELDS: { key: Exclude<keyof Thresholds, "legalExpiryNoticeDays">; label: string; min: number; max: number }[] = [
  { key: "monthlyInventoryAlertDay", label: "Ngày cảnh báo kiểm kê / hoàn trả NVL hằng tháng (CB08, CB11)", min: 1, max: 28 },
  { key: "stocktakeRemindBeforeMonthEndDays", label: "Nhắc kiểm kê khi còn ≤ N ngày đến cuối tháng (CB08)", min: 0, max: 15 },
  { key: "stocktakeWarningBeforeMonthEndDays", label: "Cảnh báo chưa kiểm kê khi còn ≤ N ngày (CB09)", min: 0, max: 15 },
  { key: "prProcessingDays", label: "Thời hạn xử lý phiếu đề xuất không ghi hạn, ngày (CB03)", min: 1, max: 90 },
  { key: "usageUpdateOverdueDays", label: "Quá hạn cập nhật sử dụng NVL, ngày (CB06)", min: 1, max: 90 },
  { key: "expiryWarningDays", label: "Cảnh báo trước hạn dùng, ngày (CB07)", min: 1, max: 365 },
  { key: "escalateAfterDays", label: "Chuyển cấp cảnh báo chưa xử lý sau, ngày", min: 1, max: 60 },
  { key: "debtDueSoonDays", label: "Kế toán: cảnh báo trước hạn thanh toán, ngày", min: 0, max: 90 },
];

/** Admin form for alert thresholds (ngưỡng, thời hạn cảnh báo cần duyệt cấu hình). Hidden without permission. */
export function AlertThresholdsPanel() {
  const [values, setValues] = useState<Thresholds | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    apiJson<{ alertThresholds: Thresholds }>("/api/admin/settings")
      .then((d) => setValues(d.alertThresholds))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 403) setHidden(true);
        else setMsg({ ok: false, text: (err as Error).message });
      });
  }, []);

  if (hidden) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!values || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const d = await apiJson<{ alertThresholds: Thresholds }>("/api/admin/settings", {
        method: "PUT",
        json: { alertThresholds: values },
      });
      setValues(d.alertThresholds);
      setMsg({ ok: true, text: "Đã lưu ngưỡng cảnh báo. Áp dụng từ lần quét cảnh báo tiếp theo." });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="rounded-xl border border-[#dce3d5] bg-white p-4">
      <h2 className="mb-1 text-sm font-semibold text-[#3e5629]">Cấu hình ngưỡng cảnh báo tự động</h2>
      <p className="mb-3 text-[11px] text-[#526071]">
        Cảnh báo không tự thay đổi tồn kho; duy trì đến khi xử lý xong và tự chuyển cấp khi quá hạn.
      </p>
      {msg && (
        <div className={`mb-2 rounded-md px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}
      {values && (
        <div className="grid gap-2 md:grid-cols-2">
          {FIELDS.map((f) => (
            <label key={f.key} className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>{f.label}</span>
              <input
                type="number"
                min={f.min}
                max={f.max}
                required
                value={values[f.key]}
                onChange={(e) => setValues({ ...values, [f.key]: Number(e.target.value) })}
                className="w-20 rounded-md border border-[#dce3d5] px-2 py-1 text-right text-xs"
              />
            </label>
          ))}
          <label className="flex items-center justify-between gap-2 text-xs text-[#526071]">
            <span>Pháp chế: mốc báo trước hết hạn hồ sơ (ngày, cách nhau dấu phẩy)</span>
            <input
              value={values.legalExpiryNoticeDays.join(", ")}
              onChange={(e) =>
                setValues({
                  ...values,
                  legalExpiryNoticeDays: e.target.value
                    .split(",")
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isFinite(n) && n > 0),
                })
              }
              className="w-32 rounded-md border border-[#dce3d5] px-2 py-1 text-right text-xs"
            />
          </label>
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <button
          type="submit"
          disabled={busy || !values}
          className="rounded-md bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
        >
          Lưu cấu hình
        </button>
      </div>
    </form>
  );
}
