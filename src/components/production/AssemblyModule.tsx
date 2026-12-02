"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, CheckCircle2, AlertTriangle, Calculator, Factory } from "lucide-react";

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

interface PartnerRow {
  id: string;
  code: string;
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

interface BomRow {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  bomVersion: string;
  items: Array<{
    sku: string;
    productName: string;
    qtyPerUnit: string;
    scrapRatePct: string;
    supplySource: string;
    unitProcessingFee: string;
  }>;
}

interface MrpRow {
  componentProductId: string;
  sku: string;
  productName: string;
  unit: string;
  supplySource: string;
  requiredQty: number;
  warehouseAtp: number;
  incomingPoQty: number;
  shortageQty: number;
  recommendedAction: string;
}

interface LgcRow {
  id: string;
  code: string;
  subcontractorName: string;
  outputSku: string;
  outputName: string;
  plannedOutputQty: string;
  receivedOutputQty: string;
  unitProcessingFee: string;
  status: string;
  version: number;
  materials: Array<{ materialProductId: string; sku: string; plannedQty: string; sentQty: string }>;
}

interface VendorBalRow {
  id: string;
  subcontractorName: string;
  sku: string;
  productName: string;
  unit: string;
  lotCode: string;
  qtyHeld: string;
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

const SUPPLY_LABELS: Record<string, string> = {
  PURCHASE: "Mua ngoài (PO)",
  IN_HOUSE: "Tự sản xuất",
  SUBCONTRACT: "Gia công ngoài (LGC)",
};

export function AssemblyModule() {
  const [subTab, setSubTab] = useState<"lsx" | "bom_mrp" | "subcontract">("lsx");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [products, setProducts] = useState<ProductRow[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [suppliers, setSuppliers] = useState<PartnerRow[]>([]);
  const [orders, setOrders] = useState<LsxRow[]>([]);
  const [boms, setBoms] = useState<BomRow[]>([]);
  const [lgcList, setLgcList] = useState<LgcRow[]>([]);
  const [vendorBalances, setVendorBalances] = useState<VendorBalRow[]>([]);

  // MRP state
  const [mrpLsxId, setMrpLsxId] = useState("");
  const [mrpRows, setMrpRows] = useState<MrpRow[]>([]);
  const [mrpTitle, setMrpTitle] = useState("");

  // Create LSX form
  const [prodId, setProdId] = useState("");
  const [locId, setLocId] = useState("");
  const [orderKind, setOrderKind] = useState("COMMERCIAL");
  const [plannedQty, setPlannedQty] = useState("5");

  // Quick BOM form
  const [bomParentId, setBomParentId] = useState("");
  const [bomCompId, setBomCompId] = useState("");
  const [bomQty, setBomQty] = useState("2");
  const [bomSource, setBomSource] = useState("PURCHASE");
  const [bomFee, setBomFee] = useState("0");

  // Quick LGC form
  const [lgcVendorId, setLgcVendorId] = useState("");
  const [lgcOutProdId, setLgcOutProdId] = useState("");
  const [lgcMatProdId, setLgcMatProdId] = useState("");
  const [lgcQty, setLgcQty] = useState("5");
  const [lgcFee, setLgcFee] = useState("500000");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, lRes, sRes, oRes, bRes, lgcRes] = await Promise.all([
        fetch("/api/catalog/products?pageSize=100"),
        fetch("/api/catalog/locations"),
        fetch("/api/catalog/partners?partnerType=SUPPLIER&pageSize=100"),
        fetch("/api/production/orders?pageSize=30"),
        fetch("/api/mrp/boms"),
        fetch("/api/subcontract/orders"),
      ]);
      const [pData, lData, sData, oData, bData, lgcData] = await Promise.all([
        pRes.json(),
        lRes.json(),
        sRes.json(),
        oRes.json(),
        bRes.json(),
        lgcRes.json(),
      ]);
      const prodItems = (pData.items ?? []) as ProductRow[];
      setProducts(prodItems);
      setLocations(lData.locations ?? []);
      setSuppliers(sData.items ?? []);
      setOrders(oData.items ?? []);
      setBoms(bData.items ?? []);
      setLgcList(lgcData.items ?? []);
      setVendorBalances(lgcData.vendorBalances ?? []);

      if (prodItems[0]) {
        setProdId((prev) => prev || prodItems[0]!.id);
        setBomParentId((prev) => prev || prodItems[0]!.id);
        setLgcOutProdId((prev) => prev || prodItems[0]!.id);
      }
      if (prodItems[1]) {
        setBomCompId((prev) => prev || prodItems[1]!.id);
        setLgcMatProdId((prev) => prev || prodItems[1]!.id);
      }
      if (lData.locations?.[0]) setLocId((prev) => prev || lData.locations[0].id);
      if (sData.items?.[0]) setLgcVendorId((prev) => prev || sData.items[0].id);
      if (oData.items?.[0]) setMrpLsxId((prev) => prev || oData.items[0].id);
    } catch {
      setError("Không thể tải dữ liệu Lắp ráp / MRP / Gia công.");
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

  async function runMrp(targetLsxId: string) {
    if (!targetLsxId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/mrp/analyze?lsxId=${encodeURIComponent(targetLsxId)}`);
      const data = (await res.json()) as {
        error?: string;
        lsx?: { code: string; sku: string; plannedQty: number };
        requirements?: MrpRow[];
      };
      if (!res.ok) {
        setError(data.error ?? "Không thể phân tích MRP.");
        return;
      }
      setMrpLsxId(targetLsxId);
      setMrpRows(data.requirements ?? []);
      setMrpTitle(data.lsx ? `${data.lsx.code} — ${data.lsx.sku} (SL: ${data.lsx.plannedQty})` : "");
      setSubTab("bom_mrp");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["lsx", "Lệnh sản xuất (LSX)"],
              ["bom_mrp", "Định mức BOM & Phân tích NVL (MRP)"],
              ["subcontract", "Gia công ngoài (LGC & Tồn phôi NCC)"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                subTab === k
                  ? "bg-[#3e5629] text-white"
                  : "border border-[#dce3d5] bg-white text-[#526071] hover:bg-[#f4f7f1]"
              }`}
            >
              {label}
            </button>
          ))}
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

      {/* SUB-TAB 1: LSX */}
      {subTab === "lsx" && (
        <div className="space-y-3">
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
                  <th className="px-3 py-2 text-right">Nhập / KH</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {orders.map((o) => {
                  const next = NEXT_STAGE_ACTION[o.stageStatus];
                  return (
                    <tr key={o.id}>
                      <td className="px-3 py-2 font-mono font-semibold">{o.code}</td>
                      <td className="px-3 py-2">{o.sku} — {o.productName}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-[#3e5629]">{o.autoLotCode}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {Number(o.stockedQty)} / {Number(o.plannedQty)}
                      </td>
                      <td className="px-3 py-2 font-medium">{STAGE_LABELS[o.stageStatus] ?? o.stageStatus}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void runMrp(o.id)}
                            className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-medium text-[#3e5629] hover:bg-[#f4f7f1]"
                          >
                            <Calculator className="h-3 w-3" /> MRP NVL
                          </button>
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
                              className="rounded bg-[#3e5629] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                            >
                              {next.label}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: BOM & MRP ANALYSIS */}
      {subTab === "bom_mrp" && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiCall(
                "/api/mrp/boms",
                "POST",
                {
                  productId: bomParentId,
                  items: [
                    {
                      componentProductId: bomCompId,
                      qtyPerUnit: Number(bomQty),
                      supplySource: bomSource,
                      unitProcessingFee: Number(bomFee) || 0,
                    },
                  ],
                },
                "Đã lưu định mức BOM (đã kiểm tra chống vòng lặp đệ quy)."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={bomParentId} onChange={(e) => setBomParentId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {products.map((p) => (
                <option key={p.id} value={p.id}>SP Cha: {p.sku}</option>
              ))}
            </select>
            <select value={bomCompId} onChange={(e) => setBomCompId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {products.map((p) => (
                <option key={p.id} value={p.id}>Linh kiện: {p.sku}</option>
              ))}
            </select>
            <input type="number" min="0.01" step="any" value={bomQty} onChange={(e) => setBomQty(e.target.value)} placeholder="Định mức/1 SP" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <select value={bomSource} onChange={(e) => setBomSource(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {Object.entries(SUPPLY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <input type="number" min="0" value={bomFee} onChange={(e) => setBomFee(e.target.value)} placeholder="Phí gia công (nếu có)" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              Lưu BOM
            </button>
          </form>

          {/* Live MRP Runner */}
          <div className="rounded-xl border border-[#dce3d5] bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <select value={mrpLsxId} onChange={(e) => setMrpLsxId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs">
                  <option value="">-- Chọn LSX để phân tích NVL --</option>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>{o.code} — {o.sku} (SL {Number(o.plannedQty)})</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!mrpLsxId}
                  onClick={() => void runMrp(mrpLsxId)}
                  className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Chạy phân tích MRP
                </button>
              </div>
              {mrpRows.some((r) => r.shortageQty > 0) && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    void apiCall(
                      "/api/mrp/analyze",
                      "POST",
                      { action: "generate_pr_from_mrp", lsxId: mrpLsxId, mode: "SHORTAGE_ONLY" },
                      "Đã tự động sinh Phiếu đề xuất PR mua bổ sung cho phần NVL thiếu!"
                    )
                  }
                  className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  Sinh PR mua bổ sung phần thiếu
                </button>
              )}
            </div>

            {mrpTitle && <div className="text-xs font-semibold text-[#3e5629]">Kết quả MRP: {mrpTitle}</div>}

            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-2.5 py-2">Linh kiện / NVL</th>
                  <th className="px-2.5 py-2">Nguồn cung</th>
                  <th className="px-2.5 py-2 text-right">Cần cho LSX</th>
                  <th className="px-2.5 py-2 text-right">Tồn Kho ATP</th>
                  <th className="px-2.5 py-2 text-right">Đang về (PO)</th>
                  <th className="px-2.5 py-2 text-right">Thiếu cần mua/GC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {mrpRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-[#526071]">
                      Chưa có kết quả MRP (hãy khai báo BOM cho sản phẩm rồi bấm &quot;Chạy phân tích MRP&quot;).
                    </td>
                  </tr>
                ) : (
                  mrpRows.map((r) => (
                    <tr key={r.componentProductId}>
                      <td className="px-2.5 py-2 font-medium">{r.sku} — {r.productName}</td>
                      <td className="px-2.5 py-2">{SUPPLY_LABELS[r.supplySource] ?? r.supplySource}</td>
                      <td className="px-2.5 py-2 text-right font-mono">{r.requiredQty} {r.unit}</td>
                      <td className="px-2.5 py-2 text-right font-mono text-emerald-700">{r.warehouseAtp}</td>
                      <td className="px-2.5 py-2 text-right font-mono text-blue-700">{r.incomingPoQty}</td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-red-700">
                        {r.shortageQty > 0 ? r.shortageQty : "Đủ"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Existing BOMs */}
          <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5 text-xs">
            <div className="font-bold text-[#3e5629]">Danh sách BOM đã khai báo ({boms.length})</div>
            <div className="mt-2 divide-y divide-[#eef2ea]">
              {boms.map((b) => (
                <div key={b.id} className="py-2">
                  <span className="font-mono font-semibold">{b.sku}</span> ({b.productName}) →{" "}
                  {b.items.map((i) => `${i.sku} × ${Number(i.qtyPerUnit)} [${i.supplySource}]`).join(", ")}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: SUBCONTRACTING (GIA CÔNG NGOÀI) */}
      {subTab === "subcontract" && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiCall(
                "/api/subcontract/orders",
                "POST",
                {
                  subcontractorId: lgcVendorId,
                  locationId: locId,
                  outputProductId: lgcOutProdId,
                  plannedOutputQty: Number(lgcQty),
                  unitProcessingFee: Number(lgcFee),
                  materials: lgcMatProdId ? [{ materialProductId: lgcMatProdId, plannedQty: Number(lgcQty) }] : [],
                },
                "Đã lập Lệnh Gia công ngoài (LGC) — chờ Quản lý duyệt."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={lgcVendorId} onChange={(e) => setLgcVendorId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Xưởng gia công (NCC) --</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
              ))}
            </select>
            <select value={lgcOutProdId} onChange={(e) => setLgcOutProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {products.map((p) => (
                <option key={p.id} value={p.id}>Nhận về: {p.sku}</option>
              ))}
            </select>
            <select value={lgcMatProdId} onChange={(e) => setLgcMatProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {products.map((p) => (
                <option key={p.id} value={p.id}>Phôi cấp: {p.sku}</option>
              ))}
            </select>
            <input type="number" min="1" value={lgcQty} onChange={(e) => setLgcQty(e.target.value)} placeholder="SL gia công" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input type="number" min="0" value={lgcFee} onChange={(e) => setLgcFee(e.target.value)} placeholder="Phí gia công/SP" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !lgcVendorId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Factory className="h-3.5 w-3.5" /> Lập LGC
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã LGC</th>
                  <th className="px-3 py-2">Xưởng gia công</th>
                  <th className="px-3 py-2">Bộ phận nhận về</th>
                  <th className="px-3 py-2 text-right">Phí GC / SP</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {lgcList.map((o) => (
                  <tr key={o.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{o.code}</td>
                    <td className="px-3 py-2">{o.subcontractorName}</td>
                    <td className="px-3 py-2">{o.outputSku} ({Number(o.receivedOutputQty)}/{Number(o.plannedOutputQty)})</td>
                    <td className="px-3 py-2 text-right font-mono">{Number(o.unitProcessingFee).toLocaleString("vi-VN")} đ</td>
                    <td className="px-3 py-2 font-semibold text-[#3e5629]">{o.status}</td>
                    <td className="px-3 py-2 text-right">
                      {o.status === "DRAFT" && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void apiCall(
                              `/api/subcontract/orders/${o.id}`,
                              "POST",
                              { action: "approve", version: o.version },
                              `Quản lý đã duyệt LGC ${o.code}.`
                            )
                          }
                          className="rounded bg-emerald-700 px-2.5 py-0.5 text-[11px] font-semibold text-white"
                        >
                          Duyệt LGC
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5 text-xs">
            <div className="font-bold text-[#3e5629]">Sổ tồn phôi / linh kiện đang gửi tại xưởng Gia công ngoài</div>
            {vendorBalances.length === 0 ? (
              <div className="mt-2 text-[#526071]">Chưa có phôi nào đang gửi gia công ngoài.</div>
            ) : (
              <div className="mt-2 divide-y divide-[#eef2ea]">
                {vendorBalances.map((v) => (
                  <div key={v.id} className="flex justify-between py-1.5">
                    <span><strong>{v.subcontractorName}</strong> — {v.sku} ({v.productName})</span>
                    <span className="font-mono font-semibold">{Number(v.qtyHeld)} {v.unit}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
