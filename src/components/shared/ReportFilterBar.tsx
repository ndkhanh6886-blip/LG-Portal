"use client";

import React, { useEffect, useState } from "react";
import { Download } from "lucide-react";

export interface ReportFilters {
  fromDate: string;
  toDate: string;
  partnerId: string;
}

export const EMPTY_FILTERS: ReportFilters = { fromDate: "", toDate: "", partnerId: "" };

/** Query string for list / Excel endpoints (only non-empty filters; `extra` appended as-is). */
export function filterQuery(f: ReportFilters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (f.fromDate) p.set("fromDate", f.fromDate);
  if (f.toDate) p.set("toDate", f.toDate);
  if (f.partnerId) p.set("partnerId", f.partnerId);
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  return p.toString();
}

interface PartnerOption {
  id: string;
  code: string;
  name: string;
}

/**
 * Time filter (Từ ngày / Đến ngày), optional customer/supplier filter, and an Excel download
 * that exports exactly what the filters select.
 */
export function ReportFilterBar({
  value,
  onChange,
  excelHref,
  partnerType,
  partnerLabel,
}: {
  value: ReportFilters;
  onChange: (f: ReportFilters) => void;
  /** Endpoint with the current filters, without `format=xlsx`. */
  excelHref: string;
  partnerType?: "CUSTOMER" | "SUPPLIER";
  partnerLabel?: string;
}) {
  const [partners, setPartners] = useState<PartnerOption[]>([]);

  useEffect(() => {
    if (!partnerType) return;
    let alive = true;
    void fetch(`/api/catalog/partners?lookup=1&partnerType=${partnerType}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: PartnerOption[] }) => {
        if (alive) setPartners(d.items ?? []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [partnerType]);

  const inputCls = "rounded-md border border-[#dce3d5] bg-white px-2 py-1 text-xs";
  const sep = excelHref.endsWith("?") ? "" : excelHref.includes("?") ? "&" : "?";
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-[#526071]">
      <label className="inline-flex items-center gap-1">
        Từ ngày
        <input
          type="date"
          className={inputCls}
          value={value.fromDate}
          onChange={(e) => onChange({ ...value, fromDate: e.target.value })}
        />
      </label>
      <label className="inline-flex items-center gap-1">
        Đến ngày
        <input
          type="date"
          className={inputCls}
          value={value.toDate}
          onChange={(e) => onChange({ ...value, toDate: e.target.value })}
        />
      </label>
      {partnerType && (
        <select
          className={`${inputCls} max-w-[220px]`}
          value={value.partnerId}
          onChange={(e) => onChange({ ...value, partnerId: e.target.value })}
          aria-label={partnerLabel ?? "Đối tác"}
        >
          <option value="">{partnerLabel ?? "Tất cả đối tác"}</option>
          {partners.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
      )}
      {(value.fromDate || value.toDate || value.partnerId) && (
        <button
          type="button"
          onClick={() => onChange(EMPTY_FILTERS)}
          className="rounded-md border border-[#dce3d5] bg-white px-2 py-1 hover:bg-[#f4f7f1]"
        >
          Xóa lọc
        </button>
      )}
      <a
        href={`${excelHref}${sep}format=xlsx`}
        className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-2.5 py-1 font-semibold text-white hover:bg-[#2f431f]"
      >
        <Download className="h-3.5 w-3.5" />
        Xuất Excel
      </a>
    </div>
  );
}
