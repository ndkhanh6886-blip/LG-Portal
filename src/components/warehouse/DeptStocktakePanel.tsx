"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Download, History } from "lucide-react";
import { apiJson } from "@/lib/client/api";

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
}

interface StocktakeLine {
  id: string;
  sku: string;
  productName: string;
  unit: string;
  openingQty: string;
  receivedQty: string;
  usedQty: string;
  returnedQty: string;
  bookQty: string;
  actualQty: string;
  varianceQty: string;
  explanation: string | null;
  resolutionStatus: string;
}

interface Stocktake {
  id: string;
  periodYyyymm: string;
  departmentId: string;
  departmentName: string;
  status: "OPEN" | "DISCREPANCY" | "COMPLETED";
  createdByName: string;
  submittedAt: string | null;
  approvedAt: string | null;
  resolutionDecision: string | null;
  resolutionNote: string | null;
  version: number;
  lines: StocktakeLine[];
}

interface LedgerRow {
  id: string;
  createdAt: string;
  departmentId: string;
  departmentName: string;
  sku: string;
  productName: string;
  unit: string;
  lotCode: string;
  movementType: string;
  movementLabel: string;
  qtyDelta: string;
  balanceAfter: string;
  purpose: string;
  projectRef: string | null;
  notes: string | null;
  createdByName: string;
  effectiveUsedQty: number | null;
}

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  OPEN: { label: "Chưa kiểm kê / đang kiểm", cls: "bg-amber-50 text-amber-800" },
  DISCREPANCY: { label: "Chênh lệch — chờ Quản lý duyệt", cls: "bg-red-50 text-red-700" },
  COMPLETED: { label: "Hoàn tất", cls: "bg-emerald-50 text-emerald-700" },
};

const inputCls = "rounded-md border border-[#dce3d5] bg-white px-2 py-1 text-xs";
const fmt = (v: string | number) => Number(v).toLocaleString("vi-VN", { maximumFractionDigits: 4 });

function prevPeriod(p: string): string {
  let y = Number(p.slice(0, 4));
  let m = Number(p.slice(4, 6)) - 1;
  if (m === 0) {
    m = 12;
    y -= 1;
  }
  return `${y}${String(m).padStart(2, "0")}`;
}

/**
 * Monthly department stocktake (kiểm kê tháng) + NVL movement history with usage corrections.
 * Đầu kỳ + nhận − sử dụng − hoàn trả = tồn sổ; thực tế − tồn sổ = chênh lệch (bắt buộc giải trình).
 */
export function DeptStocktakePanel({
  departments,
  onChanged,
}: {
  departments: DepartmentRow[];
  onChanged: () => void | Promise<void>;
}) {
  const [stocktakes, setStocktakes] = useState<Stocktake[]>([]);
  const [currentPeriod, setCurrentPeriod] = useState("");
  const [deptId, setDeptId] = useState("");
  const [period, setPeriod] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, { actualQty: string; explanation: string }>>({});
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [ledgerFrom, setLedgerFrom] = useState("");
  const [ledgerTo, setLedgerTo] = useState("");
  const [ledgerDept, setLedgerDept] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const nvlDepartments = useMemo(
    () => departments.filter((d) => ["ASSEMBLY", "RD", "QC"].includes(d.code)),
    [departments]
  );

  const ledgerQuery = useMemo(() => {
    const p = new URLSearchParams({ view: "ledger" });
    if (ledgerFrom) p.set("fromDate", ledgerFrom);
    if (ledgerTo) p.set("toDate", ledgerTo);
    if (ledgerDept) p.set("departmentId", ledgerDept);
    return p.toString();
  }, [ledgerFrom, ledgerTo, ledgerDept]);

  const load = useCallback(async () => {
    try {
      const [st, lg] = await Promise.all([
        apiJson<{ items: Stocktake[]; currentPeriod: string }>("/api/warehouse/stocktakes"),
        apiJson<{ items: LedgerRow[] }>(`/api/warehouse/dept-materials?${ledgerQuery}`),
      ]);
      setStocktakes(st.items);
      setCurrentPeriod(st.currentPeriod);
      setPeriod((p) => p || st.currentPeriod);
      setLedger(lg.items);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [ledgerQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!deptId && nvlDepartments[0]) setDeptId(nvlDepartments[0].id);
  }, [deptId, nvlDepartments]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(ok);
      await load();
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function startCount(st: Stocktake) {
    setOpenId(openId === st.id ? null : st.id);
    setDraft(
      Object.fromEntries(
        st.lines.map((l) => [l.id, { actualQty: String(Number(l.actualQty)), explanation: l.explanation ?? "" }])
      )
    );
  }

  function submitCount(st: Stocktake) {
    return run(
      () =>
        apiJson("/api/warehouse/stocktakes", {
          method: "POST",
          json: {
            action: "submit",
            stocktakeId: st.id,
            version: st.version,
            items: st.lines.map((l) => ({
              itemId: l.id,
              actualQty: Number((draft[l.id]?.actualQty ?? "0").replace(",", ".")),
              explanation: draft[l.id]?.explanation || null,
            })),
          },
        }),
      "Đã ghi nhận kết quả kiểm kê."
    );
  }

  function resolve(st: Stocktake, decision: "ADJUST" | "RECOUNT") {
    const note = window.prompt(
      decision === "ADJUST"
        ? "Duyệt ghi điều chỉnh tồn sổ theo thực tế. Ghi rõ cách xử lý chênh lệch:"
        : "Yêu cầu bộ phận kiểm lại. Ghi lý do:"
    );
    if (!note) return;
    void run(
      () =>
        apiJson("/api/warehouse/stocktakes", {
          method: "POST",
          json: { action: "resolve", stocktakeId: st.id, version: st.version, decision, note },
        }),
      decision === "ADJUST" ? "Đã duyệt và điều chỉnh tồn sổ NVL bộ phận." : "Đã chuyển phiếu về trạng thái kiểm lại."
    );
  }

  function adjustUsage(row: LedgerRow) {
    const raw = window.prompt(
      `Số lượng ${row.sku} sử dụng đúng (đang ghi nhận ${fmt(row.effectiveUsedQty ?? 0)} ${row.unit}):`,
      String(row.effectiveUsedQty ?? 0)
    );
    if (raw === null) return;
    const corrected = Number(raw.replace(",", "."));
    if (!Number.isFinite(corrected) || corrected < 0) {
      setError("Số lượng điều chỉnh không hợp lệ.");
      return;
    }
    const reason = window.prompt("Lý do điều chỉnh (bắt buộc, được lưu lịch sử):");
    if (!reason) return;
    void run(
      () =>
        apiJson("/api/warehouse/dept-materials", {
          method: "POST",
          json: {
            action: "adjust_usage",
            departmentId: row.departmentId,
            ledgerEntryId: row.id,
            correctedQuantity: corrected,
            reason,
          },
        }),
      "Đã điều chỉnh ghi nhận sử dụng (giữ nguyên lịch sử)."
    );
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      {notice && <div className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</div>}

      {/* Monthly stocktake */}
      <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-[#3e5629]">
            <ClipboardCheck className="h-4 w-4" /> Kiểm kê NVL tại bộ phận cuối tháng
          </h3>
          <a
            href="/api/warehouse/stocktakes?format=xlsx"
            className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2.5 py-1 text-xs font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
          >
            <Download className="h-3.5 w-3.5" /> Xuất Excel kiểm kê
          </a>
        </div>
        <p className="text-[11px] text-[#526071]">
          Đầu kỳ + nhận − sử dụng − hoàn trả = tồn sổ. Dòng có chênh lệch bắt buộc ghi giải trình; Quản lý
          (không phải người kiểm) duyệt ghi điều chỉnh hoặc yêu cầu kiểm lại.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select className={inputCls} value={deptId} onChange={(e) => setDeptId(e.target.value)}>
            {nvlDepartments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)}>
            {currentPeriod && (
              <>
                <option value={currentPeriod}>
                  Kỳ {currentPeriod.slice(4)}/{currentPeriod.slice(0, 4)} (hiện tại)
                </option>
                <option value={prevPeriod(currentPeriod)}>
                  Kỳ {prevPeriod(currentPeriod).slice(4)}/{prevPeriod(currentPeriod).slice(0, 4)} (kỳ trước)
                </option>
              </>
            )}
          </select>
          <button
            type="button"
            disabled={busy || !deptId || !period}
            onClick={() =>
              void run(
                () =>
                  apiJson("/api/warehouse/stocktakes", {
                    method: "POST",
                    json: { action: "open", departmentId: deptId, periodYyyymm: period },
                  }),
                "Đã lập phiếu kiểm kê. Nhập tồn thực tế cho từng dòng."
              )
            }
            className="rounded-md bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
          >
            Lập phiếu kiểm kê
          </button>
        </div>

        <div className="space-y-2">
          {stocktakes.length === 0 && (
            <div className="py-3 text-center text-xs text-[#526071]">Chưa có phiếu kiểm kê nào.</div>
          )}
          {stocktakes.map((st) => {
            const style = STATUS_STYLE[st.status] ?? { label: st.status, cls: "bg-gray-100" };
            const editable = st.status !== "COMPLETED";
            const expanded = openId === st.id;
            return (
              <div key={st.id} className="rounded-lg border border-[#eef2ea]">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div>
                    <span className="font-semibold">
                      {st.departmentName} — kỳ {st.periodYyyymm.slice(4)}/{st.periodYyyymm.slice(0, 4)}
                    </span>
                    <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold ${style.cls}`}>{style.label}</span>
                    <span className="ml-2 text-[11px] text-[#526071]">
                      {st.lines.length} mã • lập bởi {st.createdByName}
                      {st.resolutionNote ? ` • Xử lý: ${st.resolutionNote}` : ""}
                    </span>
                  </div>
                  <div className="inline-flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => startCount(st)}
                      className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]"
                    >
                      {expanded ? "Thu gọn" : editable ? "Nhập kiểm kê" : "Xem chi tiết"}
                    </button>
                    {st.status === "DISCREPANCY" && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => resolve(st, "ADJUST")}
                          className="rounded bg-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-white disabled:opacity-50"
                        >
                          Duyệt điều chỉnh
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => resolve(st, "RECOUNT")}
                          className="rounded border border-amber-600 px-2 py-0.5 text-[11px] font-semibold text-amber-700 disabled:opacity-50"
                        >
                          Yêu cầu kiểm lại
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {expanded && (
                  <div className="overflow-x-auto border-t border-[#eef2ea]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#f8faf6] text-[#526071]">
                        <tr>
                          <th className="px-2 py-1.5">Mã hàng</th>
                          <th className="px-2 py-1.5 text-right">Đầu kỳ</th>
                          <th className="px-2 py-1.5 text-right">Nhận</th>
                          <th className="px-2 py-1.5 text-right">Sử dụng</th>
                          <th className="px-2 py-1.5 text-right">Hoàn trả</th>
                          <th className="px-2 py-1.5 text-right">Tồn sổ</th>
                          <th className="px-2 py-1.5 text-right">Thực tế</th>
                          <th className="px-2 py-1.5 text-right">Chênh lệch</th>
                          <th className="px-2 py-1.5">Giải trình</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#eef2ea]">
                        {st.lines.map((l) => {
                          const d = draft[l.id] ?? { actualQty: String(Number(l.actualQty)), explanation: l.explanation ?? "" };
                          const variance = editable
                            ? Number(d.actualQty.replace(",", ".")) - Number(l.bookQty)
                            : Number(l.varianceQty);
                          const hasVar = Number.isFinite(variance) && Math.abs(variance) > 0.0001;
                          return (
                            <tr key={l.id}>
                              <td className="px-2 py-1.5">
                                <span className="font-mono">{l.sku}</span> — {l.productName}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">{fmt(l.openingQty)}</td>
                              <td className="px-2 py-1.5 text-right font-mono">{fmt(l.receivedQty)}</td>
                              <td className="px-2 py-1.5 text-right font-mono">{fmt(l.usedQty)}</td>
                              <td className="px-2 py-1.5 text-right font-mono">{fmt(l.returnedQty)}</td>
                              <td className="px-2 py-1.5 text-right font-mono font-semibold">{fmt(l.bookQty)}</td>
                              <td className="px-2 py-1.5 text-right">
                                {editable ? (
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    className={`${inputCls} w-24 text-right`}
                                    value={d.actualQty}
                                    onChange={(e) => setDraft({ ...draft, [l.id]: { ...d, actualQty: e.target.value } })}
                                  />
                                ) : (
                                  <span className="font-mono">{fmt(l.actualQty)}</span>
                                )}
                              </td>
                              <td className={`px-2 py-1.5 text-right font-mono ${hasVar ? "font-semibold text-red-700" : ""}`}>
                                {Number.isFinite(variance) ? fmt(variance) : "—"}
                              </td>
                              <td className="px-2 py-1.5">
                                {editable ? (
                                  <input
                                    className={`${inputCls} w-full ${hasVar && !d.explanation.trim() ? "border-red-400" : ""}`}
                                    placeholder={hasVar ? "Bắt buộc khi có chênh lệch" : ""}
                                    value={d.explanation}
                                    onChange={(e) => setDraft({ ...draft, [l.id]: { ...d, explanation: e.target.value } })}
                                  />
                                ) : (
                                  l.explanation ?? ""
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {editable && (
                      <div className="flex justify-end px-3 py-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void submitCount(st)}
                          className="rounded-md bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          Ghi nhận kết quả kiểm kê
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Movement history + usage corrections */}
      <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-[#3e5629]">
            <History className="h-4 w-4" /> Lịch sử nhận / sử dụng / hoàn trả NVL tại bộ phận
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#526071]">
            <select className={inputCls} value={ledgerDept} onChange={(e) => setLedgerDept(e.target.value)}>
              <option value="">Tất cả bộ phận</option>
              {nvlDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1">
              Từ ngày
              <input type="date" className={inputCls} value={ledgerFrom} onChange={(e) => setLedgerFrom(e.target.value)} />
            </label>
            <label className="inline-flex items-center gap-1">
              Đến ngày
              <input type="date" className={inputCls} value={ledgerTo} onChange={(e) => setLedgerTo(e.target.value)} />
            </label>
            <a
              href={`/api/warehouse/dept-materials?${ledgerQuery}&format=xlsx`}
              className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-2.5 py-1 font-semibold text-white"
            >
              <Download className="h-3.5 w-3.5" /> Xuất Excel
            </a>
          </div>
        </div>
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#f8faf6] text-[#526071]">
              <tr>
                <th className="px-2 py-1.5">Thời gian</th>
                <th className="px-2 py-1.5">Bộ phận</th>
                <th className="px-2 py-1.5">Mã hàng</th>
                <th className="px-2 py-1.5">Nghiệp vụ</th>
                <th className="px-2 py-1.5 text-right">SL (+/−)</th>
                <th className="px-2 py-1.5 text-right">Tồn sau</th>
                <th className="px-2 py-1.5">Mục đích / Dự án</th>
                <th className="px-2 py-1.5">Người thực hiện</th>
                <th className="px-2 py-1.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2ea]">
              {ledger.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-2 py-4 text-center text-[#526071]">
                    Không có phát sinh trong khoảng thời gian đã chọn.
                  </td>
                </tr>
              )}
              {ledger.map((r) => (
                <tr key={r.id}>
                  <td className="px-2 py-1.5 whitespace-nowrap">{new Date(r.createdAt).toLocaleString("vi-VN")}</td>
                  <td className="px-2 py-1.5">{r.departmentName}</td>
                  <td className="px-2 py-1.5">
                    <span className="font-mono">{r.sku}</span>
                    {r.lotCode ? <span className="text-[10px] text-[#526071]"> / {r.lotCode}</span> : null}
                  </td>
                  <td className="px-2 py-1.5">
                    {r.movementLabel}
                    {r.notes ? <div className="text-[10px] text-[#526071]">{r.notes}</div> : null}
                  </td>
                  <td className={`px-2 py-1.5 text-right font-mono ${Number(r.qtyDelta) < 0 ? "text-red-700" : "text-emerald-700"}`}>
                    {Number(r.qtyDelta) > 0 ? "+" : ""}
                    {fmt(r.qtyDelta)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono">{fmt(r.balanceAfter)}</td>
                  <td className="px-2 py-1.5">
                    {r.purpose}
                    {r.projectRef ? ` / ${r.projectRef}` : ""}
                  </td>
                  <td className="px-2 py-1.5">{r.createdByName}</td>
                  <td className="px-2 py-1.5 text-right">
                    {r.movementType === "CONSUME_USAGE" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => adjustUsage(r)}
                        className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]"
                        title={`Đang ghi nhận ${fmt(r.effectiveUsedQty ?? 0)} ${r.unit}`}
                      >
                        Điều chỉnh
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
