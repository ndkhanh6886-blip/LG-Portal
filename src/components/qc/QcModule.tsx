"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, CheckCircle2, AlertTriangle, ShieldCheck } from "lucide-react";

interface LsxOption {
  id: string;
  code: string;
  sku: string;
  productName: string;
  autoLotCode: string;
  plannedQty: string;
  stageStatus: string;
}

interface QcRow {
  id: string;
  code: string;
  lsxCode: string;
  orderKind: string;
  sku: string;
  productName: string;
  lotCode: string;
  hwStatus: string;
  swStatus: string;
  perfStatus: string;
  inspectedQty: string;
  passedQty: string;
  failedQty: string;
  overallResult: string;
}

interface RmaRow {
  id: string;
  code: string;
  soCode: string;
  sku: string;
  productName: string;
  returnedQty: string;
  passedForRestockQty: string;
  repairQty: string;
  scrapQty: string;
  decision: string;
}

interface SoOption {
  id: string;
  code: string;
  orderType: string;
  items: Array<{ productId: string; sku: string; productName: string; quantity: string }>;
}

interface LocationOption {
  id: string;
  name: string;
}

export function QcModule() {
  const [subTab, setSubTab] = useState<"fg" | "rma">("fg");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [lsxList, setLsxList] = useState<LsxOption[]>([]);
  const [qcList, setQcList] = useState<QcRow[]>([]);
  const [rmaList, setRmaList] = useState<RmaRow[]>([]);
  const [rmaOrders, setRmaOrders] = useState<SoOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);

  const [selLsxId, setSelLsxId] = useState("");
  const [inspQty, setInspQty] = useState("5");
  const [passQty, setPassQty] = useState("5");
  const [failQty, setFailQty] = useState("0");

  const [selRmaSoId, setSelRmaSoId] = useState("");
  const [rmaLocId, setRmaLocId] = useState("");
  const [rmaRetQty, setRmaRetQty] = useState("1");
  const [rmaPassQty, setRmaPassQty] = useState("1");
  const [rmaDecision, setRmaDecision] = useState("RESTOCK_APPROVED");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lsxRes, qcRes, rmaRes, soRes, locRes] = await Promise.all([
        fetch("/api/production/orders?pageSize=50"),
        fetch("/api/qc/inspections?pageSize=30"),
        fetch("/api/qc/rma"),
        fetch("/api/sales/orders?orderType=RETURN_RMA&pageSize=50"),
        fetch("/api/catalog/locations"),
      ]);
      const [lsxData, qcData, rmaData, soData, locData] = await Promise.all([
        lsxRes.json(),
        qcRes.json(),
        rmaRes.json(),
        soRes.json(),
        locRes.json(),
      ]);
      const eligibleLsx = ((lsxData.items ?? []) as LsxOption[]).filter((x) =>
        ["ASSEMBLED", "IN_QC", "PARTIAL_STOCKED"].includes(x.stageStatus)
      );
      setLsxList(eligibleLsx);
      setQcList(qcData.items ?? []);
      setRmaList(rmaData.items ?? []);
      setRmaOrders(soData.items ?? []);
      setLocations(locData.locations ?? []);
      if (eligibleLsx[0]) setSelLsxId((prev) => prev || eligibleLsx[0]!.id);
      if (soData.items?.[0]) setSelRmaSoId((prev) => prev || soData.items[0].id);
      if (locData.locations?.[0]) setRmaLocId((prev) => prev || locData.locations[0].id);
    } catch {
      setError("Không thể tải dữ liệu QC.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function apiPost(url: string, payload: unknown, okMsg: string) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Thao tác QC thất bại (HTTP ${res.status}).`);
        return;
      }
      setNotice(okMsg);
      await loadAll();
    } catch {
      setError("Mất kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab("fg")}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
              subTab === "fg"
                ? "bg-[#3e5629] text-white"
                : "border border-[#dce3d5] bg-white text-[#526071]"
            }`}
          >
            QC Thành phẩm &amp; Bàn giao PN (CB19/CB20)
          </button>
          <button
            type="button"
            onClick={() => setSubTab("rma")}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
              subTab === "rma"
                ? "bg-[#3e5629] text-white"
                : "border border-[#dce3d5] bg-white text-[#526071]"
            }`}
          >
            QC Hàng khách trả TRƯỚC khi nhập kho (RMA)
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-[#f4f7f1]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Làm mới
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {subTab === "fg" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiPost(
                "/api/qc/inspections",
                {
                  productionOrderId: selLsxId,
                  hwStatus: "PASS",
                  swStatus: "PASS",
                  perfStatus: "PASS",
                  inspectedQty: Number(inspQty),
                  passedQty: Number(passQty),
                  failedQty: Number(failQty),
                },
                "Đã ghi nhận hồ sơ QC (Phần cứng + Phần mềm + Hiệu năng)."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={selLsxId} onChange={(e) => setSelLsxId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              <option value="">-- Chọn LSX đã hoàn chỉnh --</option>
              {lsxList.map((l) => (
                <option key={l.id} value={l.id}>{l.code} — {l.sku} (Lot {l.autoLotCode})</option>
              ))}
            </select>
            <input type="number" min="1" value={inspQty} onChange={(e) => setInspQty(e.target.value)} placeholder="SL kiểm" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input type="number" min="0" value={passQty} onChange={(e) => setPassQty(e.target.value)} placeholder="SL Đạt QC" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input type="number" min="0" value={failQty} onChange={(e) => setFailQty(e.target.value)} placeholder="SL Lỗi" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !selLsxId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <ShieldCheck className="h-3.5 w-3.5" /> Lưu QC
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã QC</th>
                  <th className="px-3 py-2">LSX / Sản phẩm</th>
                  <th className="px-3 py-2">Lot</th>
                  <th className="px-3 py-2">HW / SW / Perf</th>
                  <th className="px-3 py-2 text-right">Đạt / Kiểm</th>
                  <th className="px-3 py-2 text-right">Bàn giao Kho</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {qcList.map((q) => (
                  <tr key={q.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{q.code}</td>
                    <td className="px-3 py-2">{q.lsxCode} • {q.sku} ({q.orderKind})</td>
                    <td className="px-3 py-2 font-mono">{q.lotCode}</td>
                    <td className="px-3 py-2 text-[11px]">{q.hwStatus} / {q.swStatus} / {q.perfStatus}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                      {Number(q.passedQty)} / {Number(q.inspectedQty)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {q.overallResult === "PASSED" && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void apiPost(
                              `/api/qc/inspections/${q.id}/handover`,
                              { handoverQty: Number(q.passedQty) },
                              `Đã bàn giao ${Number(q.passedQty)} SP đạt QC sang Phiếu nhập Kho (chờ Kho xác nhận).`
                            )
                          }
                          className="rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Lập PN bàn giao Kho
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === "rma" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>Quy trình bắt buộc Lộc Giang:</strong> Hàng khách trả (SO loại Hàng trả) phải
            qua QC đánh giá chất lượng <strong>TRƯỚC khi nhập kho</strong>. Chỉ số lượng Đạt mới
            tạo PN Khách trả để Kho xác nhận cộng dồn vào tồn khả dụng.
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const so = rmaOrders.find((o) => o.id === selRmaSoId);
              const firstItem = so?.items?.[0];
              if (!firstItem) {
                setError("Đơn hàng trả không có dòng sản phẩm.");
                return;
              }
              void apiPost(
                "/api/qc/rma",
                {
                  salesOrderId: selRmaSoId,
                  productId: firstItem.productId,
                  locationId: rmaLocId,
                  returnedQty: Number(rmaRetQty),
                  passedForRestockQty: rmaDecision === "RESTOCK_APPROVED" ? Number(rmaPassQty) : 0,
                  repairQty: rmaDecision === "SEND_TO_REPAIR" ? Number(rmaRetQty) : 0,
                  scrapQty: rmaDecision === "SCRAP_QUARANTINE" ? Number(rmaRetQty) : 0,
                  decision: rmaDecision,
                  createPendingPn: rmaDecision === "RESTOCK_APPROVED",
                },
                "Đã lưu đánh giá QC hàng khách trả trước khi nhập kho."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={selRmaSoId} onChange={(e) => setSelRmaSoId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              <option value="">-- Chọn SO Hàng trả (RMA) --</option>
              {rmaOrders.map((o) => (
                <option key={o.id} value={o.id}>{o.code}</option>
              ))}
            </select>
            <select value={rmaLocId} onChange={(e) => setRmaLocId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
            <select value={rmaDecision} onChange={(e) => setRmaDecision(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="RESTOCK_APPROVED">Đạt — Nhập cộng dồn kho</option>
              <option value="SEND_TO_REPAIR">Cần sửa chữa</option>
              <option value="SCRAP_QUARANTINE">Không đạt — Cách ly/Hủy</option>
            </select>
            <input type="number" min="1" value={rmaRetQty} onChange={(e) => { setRmaRetQty(e.target.value); setRmaPassQty(e.target.value); }} placeholder="SL trả" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !selRmaSoId} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              Đánh giá QC
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã QC RMA</th>
                  <th className="px-3 py-2">Đơn trả (SO)</th>
                  <th className="px-3 py-2">Sản phẩm</th>
                  <th className="px-3 py-2 text-right">Trả / Đạt nhập lại</th>
                  <th className="px-3 py-2">Kết luận QC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {rmaList.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{r.code}</td>
                    <td className="px-3 py-2 font-mono">{r.soCode}</td>
                    <td className="px-3 py-2">{r.sku} — {r.productName}</td>
                    <td className="px-3 py-2 text-right font-mono">
                      {Number(r.returnedQty)} / <strong className="text-emerald-700">{Number(r.passedForRestockQty)}</strong>
                    </td>
                    <td className="px-3 py-2 font-semibold text-[#3e5629]">{r.decision}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
