"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson } from "@/lib/client/api";
import { EMPTY_FILTERS, ReportFilterBar, filterQuery, type ReportFilters } from "@/components/shared/ReportFilterBar";
import {
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Calculator,
  Factory,
  Paperclip,
  Upload,
  RotateCcw,
} from "lucide-react";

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

interface LsxStageLog {
  id: string;
  stageCode: string;
  status: string;
  technicianName: string | null;
  componentLotTrace: string | null;
  checklistNotes: string | null;
  reworkReason: string | null;
  completedAt: string | null;
  files: Array<{ id: string; originalName: string; sizeBytes: number }>;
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
  serialNumbers: string[];
  rejectionReason: string | null;
  version: number;
  stageLogs: LsxStageLog[];
}

const DHR_STAGE_META: Record<string, { label: string; hint: string }> = {
  MECHANICAL: {
    label: "1. Lắp ráp cơ khí",
    hint: "Kiểm tra khung vỏ, độ kín khít, mô-men siết bulông, lắp đặt block nhiệt / rotor...",
  },
  ELECTRICAL: {
    label: "2. Lắp ráp điện & Firmware",
    hint: "Đấu nối nguồn, bo mạch chính, cảm biến nhiệt, nạp phiên bản Firmware khớp DMR...",
  },
  ASSEMBLED: {
    label: "3. Hoàn chỉnh & Chạy rà (Burn-in)",
    hint: "Chạy thử 4h không tải, kiểm tra an toàn điện sơ bộ, dán tem Serial thân máy...",
  },
  IN_QC: {
    label: "4. Bàn giao QC kiểm định",
    hint: "Bắt buộc kê khai đầy đủ danh sách Số Serial thiết bị bàn giao sang phòng QC...",
  },
};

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
  const [rptFilters, setRptFilters] = useState<ReportFilters>(EMPTY_FILTERS);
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
  // LSX only for own-made goods: finished goods (commercial) or the separate DEMO codes.
  const lsxProducts = products.filter((p) =>
    orderKind === "DEMO" ? p.itemGroup === "DEMO" : p.itemGroup === "FINISHED_GOOD"
  );
  const [plannedQty, setPlannedQty] = useState("5");

  // DHR Workbench state
  const [selectedLsxId, setSelectedLsxId] = useState("");
  const [activeDhrStage, setActiveDhrStage] = useState<"MECHANICAL" | "ELECTRICAL" | "ASSEMBLED" | "IN_QC">("MECHANICAL");
  const [dhrTech, setDhrTech] = useState("");
  const [dhrLotTrace, setDhrLotTrace] = useState("");
  const [dhrNotes, setDhrNotes] = useState("");
  const [dhrSerialsText, setDhrSerialsText] = useState("");
  const [dhrReworkReason, setDhrReworkReason] = useState("");
  const [uploadingDhrFile, setUploadingDhrFile] = useState(false);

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
  const [lgcFee, setLgcFee] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, lRes, sRes, oRes, bRes, lgcRes] = await Promise.all([
        fetch("/api/catalog/products?lookup=1"),
        fetch("/api/catalog/locations"),
        fetch("/api/catalog/partners?partnerType=SUPPLIER&lookup=1"),
        fetch(`/api/production/orders?${filterQuery(rptFilters, { pageSize: "30" })}`),
        fetch("/api/mrp/boms"),
        fetch("/api/subcontract/orders"),
      ]);
      const httpWarning = firstHttpError(pRes, lRes, sRes, oRes, bRes, lgcRes);
      const [pData, lData, sData, oData, bData, lgcData] = await Promise.all([
        safeJson(pRes),
        safeJson(lRes),
        safeJson(sRes),
        safeJson(oRes),
        safeJson(bRes),
        safeJson(lgcRes),
      ]);
      if (httpWarning) setError(httpWarning);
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
      if (oData.items?.[0]) {
        const firstLsxId = oData.items[0].id as string;
        setMrpLsxId((prev) => prev || firstLsxId);
        setSelectedLsxId((prev) =>
          prev && (oData.items as LsxRow[]).some((x) => x.id === prev) ? prev : firstLsxId
        );
      }
    } catch {
      setError("Không thể tải dữ liệu Lắp ráp / MRP / Gia công.");
    } finally {
      setLoading(false);
    }
  }, [rptFilters]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedLsx = orders.find((o) => o.id === selectedLsxId) ?? orders[0] ?? null;

  useEffect(() => {
    if (!selectedLsx) return;
    const stageMap: Record<string, "MECHANICAL" | "ELECTRICAL" | "ASSEMBLED" | "IN_QC"> = {
      DRAFT: "MECHANICAL",
      APPROVED: "MECHANICAL",
      MECHANICAL: "ELECTRICAL",
      ELECTRICAL: "ASSEMBLED",
      ASSEMBLED: "IN_QC",
      IN_QC: "IN_QC",
      PARTIAL_STOCKED: "IN_QC",
      COMPLETED: "IN_QC",
    };
    setActiveDhrStage(stageMap[selectedLsx.stageStatus] ?? "MECHANICAL");
    setDhrSerialsText((selectedLsx.serialNumbers ?? []).join(", "));
  }, [selectedLsx?.id, selectedLsx?.stageStatus]);

  useEffect(() => {
    if (!selectedLsx) return;
    const log = (selectedLsx.stageLogs ?? []).find((s) => s.stageCode === activeDhrStage);
    setDhrTech(log?.technicianName ?? "");
    setDhrLotTrace(log?.componentLotTrace ?? "");
    setDhrNotes(log?.checklistNotes ?? "");
    setDhrReworkReason("");
  }, [selectedLsx?.id, activeDhrStage, selectedLsx?.version]);

  async function uploadDhrFile(stageLogId: string, file: File) {
    setUploadingDhrFile(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", "LSX_STAGE");
      fd.append("entityId", stageLogId);
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Tải tệp hồ sơ DHR thất bại.");
        return;
      }
      setNotice(`Đã đính kèm hồ sơ "${file.name}" vào công đoạn ${activeDhrStage}.`);
      await loadAll();
    } catch {
      setError("Lỗi kết nối khi tải tệp hồ sơ DHR.");
    } finally {
      setUploadingDhrFile(false);
    }
  }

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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#dce3d5] bg-white px-3 py-2">
        <span className="text-xs font-semibold text-[#3e5629]">Lệnh sản xuất (lọc theo ngày lập)</span>
        <ReportFilterBar
          value={rptFilters}
          onChange={setRptFilters}
          excelHref={`/api/production/orders?${filterQuery(rptFilters)}`}
        />
      </div>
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
              if (!lsxProducts.some((p) => p.id === prodId)) {
                setError("Vui lòng chọn thành phẩm cần sản xuất.");
                return;
              }
              void apiCall(
                "/api/production/orders",
                "POST",
                { productId: prodId, locationId: locId, orderKind, plannedQty: Number(plannedQty) },
                "Đã lập Lệnh sản xuất mới và tự động cấp Số Lot."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={lsxProducts.some((p) => p.id === prodId) ? prodId : ""} onChange={(e) => setProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              <option value="">-- Chọn thành phẩm cần sản xuất --</option>
              {lsxProducts.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name} ({p.itemGroup})</option>
              ))}
            </select>
            <select value={orderKind} onChange={(e) => { setOrderKind(e.target.value); setProdId(""); }} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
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

          {/* 2-Column DHR (Device History Record) Workbench */}
          {orders.length === 0 ? (
            <div className="rounded-xl border border-[#dce3d5] bg-white p-6 text-center text-xs text-[#526071]">
              Chưa có Lệnh sản xuất (LSX) nào.
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-12">
              {/* LEFT: LSX List */}
              <div className="space-y-2 lg:col-span-4">
                {orders.map((o) => {
                  const isSel = selectedLsx?.id === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setSelectedLsxId(o.id)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        isSel
                          ? "border-[#3e5629] bg-[#f4f7f1] shadow-xs"
                          : "border-[#dce3d5] bg-white hover:border-[#9eb18c]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-xs font-bold text-[#3e5629]">{o.code}</span>
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#526071] border border-[#dce3d5]">
                          {STAGE_LABELS[o.stageStatus] ?? o.stageStatus}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-[#121826]">
                        {o.sku} — {o.productName}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-[#526071]">
                        <span className="font-mono text-[#3e5629]">Lot: {o.autoLotCode}</span>
                        <span className="font-mono">
                          Nhập {Number(o.stockedQty)}/{Number(o.plannedQty)}
                        </span>
                      </div>
                      {o.serialNumbers && o.serialNumbers.length > 0 && (
                        <div className="mt-1 truncate text-[10px] font-mono text-[#526071]">
                          Serial ({o.serialNumbers.length}): {o.serialNumbers.join(", ")}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* RIGHT: DHR Dossier */}
              {selectedLsx && (() => {
                const next = NEXT_STAGE_ACTION[selectedLsx.stageStatus];
                const currentStageLog = (selectedLsx.stageLogs ?? []).find(
                  (s) => s.stageCode === activeDhrStage
                );
                const stageMeta = DHR_STAGE_META[activeDhrStage] ?? {
                  label: activeDhrStage,
                  hint: "",
                };
                const parsedSerials = dhrSerialsText
                  .split(/[\n,;]+/)
                  .map((s) => s.trim().toUpperCase())
                  .filter(Boolean);
                const canRework = ["ELECTRICAL", "ASSEMBLED", "IN_QC"].includes(
                  selectedLsx.stageStatus
                );

                return (
                  <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4 lg:col-span-8">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#eef2ea] pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#3e5629]">
                            {selectedLsx.code}
                          </span>
                          <span className="rounded bg-[#f4f7f1] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#3e5629]">
                            Lot: {selectedLsx.autoLotCode}
                          </span>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#121826]">
                            {STAGE_LABELS[selectedLsx.stageStatus] ?? selectedLsx.stageStatus}
                          </span>
                        </div>
                        <div className="mt-1 text-sm font-bold text-[#121826]">
                          {selectedLsx.sku} — {selectedLsx.productName} (SL kế hoạch:{" "}
                          {Number(selectedLsx.plannedQty)})
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => void runMrp(selectedLsx.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                        >
                          <Calculator className="h-3.5 w-3.5" /> Phân tích NVL (MRP)
                        </button>
                        {selectedLsx.stageStatus === "DRAFT" && (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiCall(
                                  `/api/production/orders/${selectedLsx.id}`,
                                  "PATCH",
                                  { action: "approve", version: selectedLsx.version },
                                  `Quản lý đã duyệt ${selectedLsx.code}.`
                                )
                              }
                              className="rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                            >
                              Quản lý duyệt LSX
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => {
                                const reason = window.prompt(
                                  "Nhập lý do hủy / từ chối Lệnh sản xuất:"
                                );
                                if (!reason || reason.trim().length < 3) return;
                                void apiCall(
                                  `/api/production/orders/${selectedLsx.id}`,
                                  "PATCH",
                                  {
                                    action: "cancel",
                                    version: selectedLsx.version,
                                    notes: reason.trim(),
                                    enforceDhr: true,
                                  },
                                  `Đã từ chối / hủy ${selectedLsx.code}.`
                                );
                              }}
                              className="rounded border border-red-300 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              Hủy / Từ chối
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 4 DHR Stages Stepper */}
                    <div className="grid grid-cols-2 gap-1.5 md:grid-cols-4">
                      {(["MECHANICAL", "ELECTRICAL", "ASSEMBLED", "IN_QC"] as const).map((sc) => {
                        const log = (selectedLsx.stageLogs ?? []).find((x) => x.stageCode === sc);
                        const done = log?.status === "DONE";
                        const rework = log?.status === "REWORK";
                        const active = activeDhrStage === sc;
                        return (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => setActiveDhrStage(sc)}
                            className={`rounded-md px-2 py-1.5 text-left text-[11px] font-semibold transition ${
                              active ? "ring-2 ring-[#3e5629] ring-offset-1 " : ""
                            }${
                              rework
                                ? "bg-red-50 text-red-700 border border-red-200"
                                : done
                                  ? "bg-[#3e5629] text-white"
                                  : "bg-[#f4f7f1] text-[#526071]"
                            }`}
                          >
                            <div>{DHR_STAGE_META[sc]?.label}</div>
                            <div className="text-[10px] opacity-80">
                              {rework ? "Cần lắp lại (Rework)" : done ? "Hoàn tất" : "Chưa xong"}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* DHR Stage Form */}
                    <div className="space-y-2.5 rounded-lg border border-[#dce3d5] p-3.5">
                      <div className="text-xs font-bold text-[#3e5629]">
                        Hồ sơ Lô sản xuất (DHR) — {stageMeta.label}
                      </div>
                      {currentStageLog?.reworkReason && (
                        <div className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                          <strong>Yêu cầu sửa lại (Rework):</strong> {currentStageLog.reworkReason}
                        </div>
                      )}

                      <div className="grid gap-2 md:grid-cols-2">
                        <div>
                          <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                            Kỹ thuật viên thực hiện
                          </label>
                          <input
                            value={dhrTech}
                            onChange={(e) => setDhrTech(e.target.value)}
                            placeholder="Họ tên KTV lắp ráp..."
                            className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                            Truy xuất Số Lô linh kiện chính đã lắp (Traceability)
                          </label>
                          <input
                            value={dhrLotTrace}
                            onChange={(e) => setDhrLotTrace(e.target.value)}
                            placeholder="VD: Bo mạch LOT-PCB-2601, Block nhiệt LOT-BLK-09..."
                            className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                          Nhật ký lắp ráp & Checklist kiểm tra nội bộ công đoạn
                        </label>
                        <textarea
                          rows={2}
                          value={dhrNotes}
                          onChange={(e) => setDhrNotes(e.target.value)}
                          placeholder={stageMeta.hint}
                          className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                        />
                      </div>

                      <div>
                        <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                          Danh sách Số Serial thiết bị trong lô (cách nhau dấu phẩy — BẮT BUỘC trước
                          khi bàn giao QC)
                        </label>
                        <input
                          value={dhrSerialsText}
                          onChange={(e) => setDhrSerialsText(e.target.value)}
                          placeholder="VD: SN-PCR96-2601, SN-PCR96-2602, SN-PCR96-2603"
                          className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 font-mono text-xs uppercase"
                        />
                      </div>

                      {/* DHR Stage Attachments */}
                      {currentStageLog && (
                        <div className="rounded-md border border-dashed border-[#dce3d5] bg-[#fafcf8] p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#3e5629]">
                              <Paperclip className="h-3.5 w-3.5" /> Ảnh lắp ráp / Biên bản DHR công
                              đoạn ({currentStageLog.files.length})
                            </span>
                            <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] bg-white px-2 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                              <Upload className="h-3 w-3" />
                              {uploadingDhrFile ? "Đang tải..." : "Đính kèm tệp"}
                              <input
                                type="file"
                                className="hidden"
                                disabled={uploadingDhrFile}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void uploadDhrFile(currentStageLog.id, f);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                          </div>
                          {currentStageLog.files.length > 0 && (
                            <ul className="mt-1.5 space-y-1">
                              {currentStageLog.files.map((f) => (
                                <li key={f.id} className="text-[11px]">
                                  <a
                                    href={`/api/files/${f.id}/download`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-medium text-[#3e5629] underline"
                                  >
                                    {f.originalName}
                                  </a>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {/* Rework + Save + Advance Controls */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        {canRework ? (
                          <div className="flex flex-1 items-center gap-1.5">
                            <input
                              value={dhrReworkReason}
                              onChange={(e) => setDhrReworkReason(e.target.value)}
                              placeholder="Lý do lỗi cần trả về công đoạn trước..."
                              className="w-full max-w-xs rounded-md border border-red-200 px-2 py-1 text-[11px]"
                            />
                            <button
                              type="button"
                              disabled={submitting || dhrReworkReason.trim().length < 5}
                              onClick={() =>
                                void apiCall(
                                  `/api/production/orders/${selectedLsx.id}`,
                                  "PATCH",
                                  {
                                    action: "return_rework",
                                    version: selectedLsx.version,
                                    reworkReason: dhrReworkReason.trim(),
                                  },
                                  `Đã trả ${selectedLsx.code} về công đoạn trước để sửa lại.`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-red-300 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40"
                            >
                              <RotateCcw className="h-3 w-3" /> Trả sửa (Rework)
                            </button>
                          </div>
                        ) : (
                          <div />
                        )}

                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              void apiCall(
                                `/api/production/orders/${selectedLsx.id}`,
                                "PATCH",
                                {
                                  action: "save_stage",
                                  stageCode: activeDhrStage,
                                  version: selectedLsx.version,
                                  technicianName: dhrTech,
                                  componentLotTrace: dhrLotTrace,
                                  checklistNotes: dhrNotes,
                                  serialNumbers: parsedSerials,
                                },
                                `Đã lưu hồ sơ DHR công đoạn ${stageMeta.label}.`
                              )
                            }
                            className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs font-semibold text-[#121826] hover:bg-[#f4f7f1]"
                          >
                            Lưu DHR
                          </button>

                          {next && selectedLsx.stageStatus !== "DRAFT" && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiCall(
                                  `/api/production/orders/${selectedLsx.id}`,
                                  "PATCH",
                                  {
                                    action: next.action,
                                    version: selectedLsx.version,
                                    technicianName: dhrTech,
                                    componentLotTrace: dhrLotTrace,
                                    checklistNotes: dhrNotes,
                                    serialNumbers: parsedSerials,
                                    enforceDhr: true,
                                  },
                                  `Đã hoàn tất DHR và chuyển ${selectedLsx.code}: ${next.label}`
                                )
                              }
                              className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                            >
                              {next.label}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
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
