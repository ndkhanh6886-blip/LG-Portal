"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react";

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  itemGroup: string;
}

interface LocationRow {
  id: string;
  name: string;
}

interface LsxRow {
  id: string;
  code: string;
  sku: string;
  productName: string;
  locationName: string;
  orderKind: string;
  plannedQty: string;
  stockedQty: string;
  autoLotCode: string;
  stageStatus: string;
  version: number;
}

const STAGE_LABELS: Record<string, string> = {
  DRAFT: "Nháp (Chờ Quản lý duyệt)",
  APPROVED: "Đã duyệt LSX",
  MECHANICAL: "Lắp ráp cơ khí",
  ELECTRICAL: "Lắp ráp điện",
  ASSEMBLED: "Hoàn chỉnh",
  IN_QC: "Đang QC",
  PARTIAL_STOCKED: "Đã nhập 1 phần",
  COMPLETED: "Hoàn tất",
  CANCELED: "Đã hủy",
};

const NEXT_STAGE_ACTION: Record<string, { action: string; label: string }> = {
  DRAFT: { action: "approve", label: "Quản lý duyệt LSX" },
  APPROVED: { action: "start_mechanical", label: "→ Lắp ráp cơ khí" },
  MECHANICAL: { action: "start_electrical", label: "→ Lắp ráp điện" },
  ELECTRICAL: { action: "mark_assembled", label: "→ Hoàn chỉnh" },
  ASSEMBLED: { action: "handover_qc", label: "→ Bàn giao QC" },
};

export function AssemblyModule() {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [products, setProducts] = useState<ProductRow[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [orders, setOrders] = useState<LsxRow[]>([]);

  const [prodId, setProdId] = useState("");
  const [locId, setLocId] = useState("");
  const [orderKind, setOrderKind] = useState("COMMERCIAL");
  const [plannedQty, setPlannedQty] = useState("5");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, lRes, oRes] = await Promise.all([
        fetch("/api/catalog/products?pageSize=100"),
        fetch("/api/catalog/locations"),
        fetch("/api/production/orders?pageSize=30"),
      ]);
      const [pData, lData, oData] = await Promise.all([pRes.json(), lRes.json(), oRes.json()]);
      const prodItems = (pData.items ?? []) as ProductRow[];
      setProducts(prodItems);
      setLocations(lData.locations ?? []);
      setOrders(oData.items ?? []);
      if (prodItems[0]) setProdId((prev) => prev || prodItems[0]!.id);
      if (lData.locations?.[0]) setLocId((prev) => prev || lData.locations[0].id);
    } catch {
      setError("Không thể tải dữ liệu Lắp ráp.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function apiCall(url: string, method: string, payload: unknown, okMsg: string) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Thao tác thất bại (HTTP ${res.status}).`);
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
      <div className="flex items-center justify-between border-b border-[#dce3d5] pb-2">
        <div className="text-xs font-semibold text-[#3e5629]">
          Lệnh sản xuất (LSX) • Tự động sinh Số Lot • Quản lý duyệt • Cơ khí → Điện → Hoàn chỉnh → QC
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

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void apiCall(
            "/api/production/orders",
            "POST",
            { productId: prodId, locationId: locId, orderKind, plannedQty: Number(plannedQty) },
            "Đã lập Lệnh sản xuất mới và tự động cấp Số Lot."
          );
        }}
        className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
      >
        <select value={prodId} onChange={(e) => setProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.sku} — {p.name} ({p.itemGroup})</option>
          ))}
        </select>
        <select value={orderKind} onChange={(e) => setOrderKind(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
          <option value="COMMERCIAL">Thương mại</option>
          <option value="DEMO">Hàng Demo (mã riêng)</option>
        </select>
        <select value={locId} onChange={(e) => setLocId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>
        <input type="number" min="1" value={plannedQty} onChange={(e) => setPlannedQty(e.target.value)} placeholder="SL kế hoạch" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
        <button type="submit" disabled={submitting || !prodId || !locId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
          <Plus className="h-3.5 w-3.5" /> Lập LSX
        </button>
      </form>

      <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
            <tr>
              <th className="px-3 py-2">Mã LSX</th>
              <th className="px-3 py-2">Sản phẩm</th>
              <th className="px-3 py-2">Số Lot (tự động)</th>
              <th className="px-3 py-2">Loại</th>
              <th className="px-3 py-2 text-right">Kế hoạch</th>
              <th className="px-3 py-2">Trạng thái</th>
              <th className="px-3 py-2 text-right">Chuyển bước</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#eef2ea]">
            {orders.map((o) => {
              const next = NEXT_STAGE_ACTION[o.stageStatus];
              return (
                <tr key={o.id}>
                  <td className="px-3 py-2 font-mono font-semibold">{o.code}</td>
                  <td className="px-3 py-2">{o.sku} — {o.productName}</td>
                  <td className="px-3 py-2 font-mono text-[#3e5629] font-semibold">{o.autoLotCode}</td>
                  <td className="px-3 py-2">{o.orderKind}</td>
                  <td className="px-3 py-2 text-right font-mono">{Number(o.plannedQty)}</td>
                  <td className="px-3 py-2 font-medium">{STAGE_LABELS[o.stageStatus] ?? o.stageStatus}</td>
                  <td className="px-3 py-2 text-right">
                    {next && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          void apiCall(
                            `/api/production/orders/${o.id}`,
                            "PATCH",
                            { action: next.action, version: o.version },
                            `Đã cập nhật ${o.code}: ${next.label}`
                          )
                        }
                        className="rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                      >
                        {next.label}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
