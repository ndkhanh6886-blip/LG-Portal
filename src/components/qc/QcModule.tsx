"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson } from "@/lib/client/api";
import { EMPTY_FILTERS, ReportFilterBar, filterQuery, type ReportFilters } from "@/components/shared/ReportFilterBar";
import { RefreshCw, CheckCircle2, AlertTriangle, ShieldCheck, Printer, Award, Tag, Plus, Trash2, Pencil } from "lucide-react";
import { Iso13485QmsPanel, type Iso13485Mode } from "./Iso13485QmsPanel";

interface LsxOption {
  id: string;
  code: string;
  productId: string;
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
  handedOverQty?: number;
  handoverPnCodes?: string[];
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

interface MeasurementRow {
  id?: string;
  stageGroup: string;
  parameterName: string;
  specDisplay: string;
  measuredValue: string;
  result: string;
}

interface CertRow {
  id: string;
  code: string;
  certType: "CQ" | "CO" | "COA";
  qcCode: string;
  hwStatus: string;
  swStatus: string;
  perfStatus: string;
  sku: string;
  productName: string;
  lotCode: string;
  serialNo: string;
  manufactureDate: string;
  originCountry: string;
  standardApplied: string;
  issuedByName: string;
  issuedAt: string;
  measurements?: MeasurementRow[];
}

interface ProtocolParam {
  id: string;
  seqNo: number;
  stageGroup: string;
  parameterName: string;
  testMethod: string;
  evalType: string;
  minValue: string | null;
  maxValue: string | null;
  unit: string | null;
  isCritical: boolean;
}

interface ProtocolRow {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  protocolCode: string;
  protocolVersion: string;
  title: string;
  standardRef: string;
  parameters: ProtocolParam[];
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
  const [subTab, setSubTab] = useState<
    "fg" | "protocols" | "rma" | "certs" | Iso13485Mode
  >("fg");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rptFilters, setRptFilters] = useState<ReportFilters>(EMPTY_FILTERS);
  const [notice, setNotice] = useState<string | null>(null);

  const [lsxList, setLsxList] = useState<LsxOption[]>([]);
  const [qcList, setQcList] = useState<QcRow[]>([]);
  const [rmaList, setRmaList] = useState<RmaRow[]>([]);
  const [rmaOrders, setRmaOrders] = useState<SoOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [certs, setCerts] = useState<CertRow[]>([]);
  const [protocols, setProtocols] = useState<ProtocolRow[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; sku: string; name: string }>>([]);
  const [measInputs, setMeasInputs] = useState<Record<string, string>>({});

  // Protocol Create / Edit editor state
  const [showProtoForm, setShowProtoForm] = useState(false);
  const [pProdId, setPProdId] = useState("");
  const [pCode, setPCode] = useState("");
  const [pVer, setPVer] = useState("v1.0");
  const [pTitle, setPTitle] = useState("");
  const [pStd, setPStd] = useState("ISO 13485:2016 / IEC 61010-1");
  const [pParams, setPParams] = useState<
    Array<{
      stageGroup: "HARDWARE" | "SOFTWARE" | "PERFORMANCE";
      parameterName: string;
      testMethod: string;
      evalType: "NUMERIC_RANGE" | "PASS_FAIL";
      minValue: string;
      maxValue: string;
      unit: string;
      isCritical: boolean;
    }>
  >([
    {
      stageGroup: "HARDWARE",
      parameterName: "",
      testMethod: "",
      evalType: "NUMERIC_RANGE",
      minValue: "",
      maxValue: "",
      unit: "",
      isCritical: true,
    },
  ]);

  const [selLsxId, setSelLsxId] = useState("");
  const [inspQty, setInspQty] = useState("5");
  const [passQty, setPassQty] = useState("5");
  const [failQty, setFailQty] = useState("0");

  const [selRmaSoId, setSelRmaSoId] = useState("");
  const [rmaLocId, setRmaLocId] = useState("");
  const [rmaRetQty, setRmaRetQty] = useState("1");
  const [rmaPassQty, setRmaPassQty] = useState("1");
  const [rmaDecision, setRmaDecision] = useState("RESTOCK_APPROVED");

  // CO / CQ form
  const [certType, setCertType] = useState<"CQ" | "CO" | "COA">("CQ");
  const [certQcId, setCertQcId] = useState("");
  const [certSerial, setCertSerial] = useState("");
  const [certStd, setCertStd] = useState("ISO 13485:2016 / TCCS Loc Giang Science");
  const [printPreview, setPrintPreview] = useState<{ mode: "CERT" | "LABEL"; cert: CertRow } | null>(
    null
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lsxRes, qcRes, rmaRes, soRes, locRes, certRes, protoRes, prodRes] = await Promise.all([
        fetch("/api/production/orders?pageSize=50"),
        fetch(`/api/qc/inspections?${filterQuery(rptFilters, { pageSize: "30" })}`),
        fetch("/api/qc/rma"),
        fetch("/api/sales/orders?orderType=RETURN_RMA&pageSize=50"),
        fetch("/api/catalog/locations"),
        fetch("/api/qc/certificates"),
        fetch("/api/qc/protocols"),
        fetch("/api/catalog/products?pageSize=100"),
      ]);
      const httpWarning = firstHttpError(lsxRes, qcRes, rmaRes, soRes, locRes, certRes, protoRes, prodRes);
      const [lsxData, qcData, rmaData, soData, locData, certData, protoData, prodData] = await Promise.all([
        safeJson(lsxRes),
        safeJson(qcRes),
        safeJson(rmaRes),
        safeJson(soRes),
        safeJson(locRes),
        safeJson(certRes),
        safeJson(protoRes),
        safeJson(prodRes),
      ]);
      if (httpWarning) setError(httpWarning);
      const eligibleLsx = ((lsxData.items ?? []) as LsxOption[]).filter((x) =>
        ["ASSEMBLED", "IN_QC", "PARTIAL_STOCKED"].includes(x.stageStatus)
      );
      const passedQc = ((qcData.items ?? []) as QcRow[]).filter((q) => q.overallResult === "PASSED");
      setLsxList(eligibleLsx);
      setQcList(qcData.items ?? []);
      setRmaList(rmaData.items ?? []);
      setRmaOrders(soData.items ?? []);
      setLocations(locData.locations ?? []);
      setCerts(certData.items ?? []);
      setProtocols(protoData.items ?? []);
      setProducts(prodData.items ?? []);
      if (prodData.items?.[0]) setPProdId((prev) => prev || prodData.items[0].id);

      if (eligibleLsx[0]) setSelLsxId((prev) => prev || eligibleLsx[0]!.id);
      if (passedQc[0]) setCertQcId((prev) => prev || passedQc[0]!.id);
      if (soData.items?.[0]) setSelRmaSoId((prev) => prev || soData.items[0].id);
      if (locData.locations?.[0]) setRmaLocId((prev) => prev || locData.locations[0].id);
    } catch {
      setError("Không thể tải dữ liệu QC.");
    } finally {
      setLoading(false);
    }
  }, [rptFilters]);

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

  async function triggerSafePrint() {
    // Wait for brand logo decode before printing (lesson from ABT commit 3d4a1439)
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(".print-only img"));
    await Promise.all(imgs.map((img) => img.decode().catch(() => undefined)));
    window.print();
  }

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#dce3d5] bg-white px-3 py-2">
        <span className="text-xs font-semibold text-[#3e5629]">Hồ sơ QC thành phẩm (lọc theo ngày lập)</span>
        <ReportFilterBar
          value={rptFilters}
          onChange={setRptFilters}
          excelHref={`/api/qc/inspections?${filterQuery(rptFilters)}`}
        />
      </div>
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["fg", "QC Thành phẩm (FQC)"],
              ["iqc", "IQC Đầu vào (7.4.3)"],
              ["protocols", "Tiêu chuẩn Kiểm định"],
              ["calibration", "Hiệu chuẩn Đo lường (7.6)"],
              ["ncr_capa", "NCR / CAPA (8.3 & 8.5)"],
              ["rma", "QC Hàng trả (RMA)"],
              ["certs", "Tem nhãn & CO/CQ/COA"],
              ["qms_docs", "Tài liệu QMS (4.2.4)"],
              ["traceability", "Truy xuất Lot/Serial (7.5.9)"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                subTab === k
                  ? "bg-[#3e5629] text-white"
                  : "border border-[#dce3d5] bg-white text-[#526071]"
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
        <div role="alert" className="no-print flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="no-print flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* SUB-TAB 1: QC FINISHED GOODS WITH AUTO-LOADED DEVICE PROTOCOL */}
      {subTab === "fg" && (() => {
        const activeLsx = lsxList.find((l) => l.id === selLsxId);
        const matchedProtocol = activeLsx
          ? protocols.find((p) => p.productId === activeLsx.productId)
          : undefined;
        return (
        <div className="no-print space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const measurements = (matchedProtocol?.parameters ?? [])
                .filter((p) => (measInputs[p.id] ?? "").trim() !== "")
                .map((p) => ({ parameterId: p.id, measuredValue: measInputs[p.id]!.trim() }));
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
                  measurements,
                },
                "Đã ghi nhận hồ sơ QC & Server tự động chấm Đạt/Lỗi theo tiêu chuẩn thiết bị."
              );
              setMeasInputs({});
            }}
            className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className="grid items-end gap-2 md:grid-cols-6">
              <div className="md:col-span-2">
                <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                  Lệnh sản xuất (LSX) cần kiểm định
                </label>
                <select value={selLsxId} onChange={(e) => setSelLsxId(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                  <option value="">-- Chọn LSX đã hoàn chỉnh --</option>
                  {lsxList.map((l) => (
                    <option key={l.id} value={l.id}>{l.code} — {l.sku} (Lot {l.autoLotCode})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                  SL kiểm tra
                </label>
                <input type="number" min="1" value={inspQty} onChange={(e) => setInspQty(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="mb-0.5 block text-[11px] font-medium text-emerald-700">
                  SL Đạt (PASS)
                </label>
                <input type="number" min="0" value={passQty} onChange={(e) => setPassQty(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="mb-0.5 block text-[11px] font-medium text-red-700">
                  SL Không đạt (FAIL)
                </label>
                <input type="number" min="0" value={failQty} onChange={(e) => setFailQty(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
              </div>
              <button type="submit" disabled={submitting || !selLsxId} className="inline-flex h-[30px] items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
                <ShieldCheck className="h-3.5 w-3.5" /> Chấm &amp; Lưu QC
              </button>
            </div>

            {matchedProtocol && (
              <div className="rounded-lg border border-[#dce3d5] bg-[#f8faf6] p-3">
                <div className="text-xs font-bold text-[#3e5629]">
                  Tiêu chuẩn áp dụng: {matchedProtocol.protocolCode} ({matchedProtocol.protocolVersion}) — {matchedProtocol.title}
                </div>
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  {matchedProtocol.parameters.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5 text-xs border border-[#eef2ea]">
                      <div>
                        <div className="font-semibold">
                          [{p.stageGroup}] {p.parameterName}
                          {p.isCritical && <span className="ml-1 text-[10px] text-red-600">*Critical</span>}
                        </div>
                        <div className="text-[10px] text-[#526071]">
                          {p.evalType === "PASS_FAIL"
                            ? "Chuẩn: Đạt (PASS)"
                            : `Chuẩn: ${p.minValue !== null ? Number(p.minValue) : ""} – ${p.maxValue !== null ? Number(p.maxValue) : ""} ${p.unit ?? ""}`}{" "}
                          • {p.testMethod}
                        </div>
                      </div>
                      {p.evalType === "PASS_FAIL" ? (
                        <select
                          value={measInputs[p.id] ?? ""}
                          onChange={(e) => setMeasInputs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          className="w-32 rounded border border-[#dce3d5] bg-white px-2 py-1 text-xs font-semibold"
                        >
                          <option value="">-- Chọn KQ --</option>
                          <option value="PASS">Đạt (PASS)</option>
                          <option value="FAIL">Không đạt (FAIL)</option>
                        </select>
                      ) : (
                        <input
                          type="number"
                          step="any"
                          value={measInputs[p.id] ?? ""}
                          onChange={(e) => setMeasInputs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          placeholder={`Nhập (${p.unit || "số"})`}
                          className="w-28 rounded border border-[#dce3d5] px-2 py-1 text-xs font-mono"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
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
                      {q.overallResult === "PASSED" &&
                        (() => {
                          const passed = Number(q.passedQty);
                          const handed = Number(q.handedOverQty ?? 0);
                          const remaining = Math.max(0, passed - handed);
                          if (remaining <= 0) {
                            return (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                ✓ Đã lập PN ({handed}/{passed})
                                {q.handoverPnCodes?.length ? ` • ${q.handoverPnCodes.join(", ")}` : ""}
                              </span>
                            );
                          }
                          return (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiPost(
                                  `/api/qc/inspections/${q.id}/handover`,
                                  { handoverQty: remaining },
                                  `Đã bàn giao ${remaining} SP đạt QC sang Phiếu nhập Kho (chờ Kho xác nhận).`
                                )
                              }
                              className="rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                            >
                              {handed > 0
                                ? `Lập PN bàn giao tiếp (${remaining})`
                                : "Lập PN bàn giao Kho"}
                            </button>
                          );
                        })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        );
      })()}

      {/* SUB-TAB 1B: DEVICE-SPECIFIC QC PROTOCOLS */}
      {subTab === "protocols" && (
        <div className="no-print space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5">
            <div>
              <div className="text-xs font-bold text-[#3e5629]">
                Bộ Tiêu chuẩn &amp; Chỉ tiêu Kiểm định riêng theo từng Model Thiết bị
              </div>
              <div className="text-[11px] text-[#526071]">
                Thêm bộ tiêu chuẩn mới cho thiết bị hoặc bấm &quot;Chỉnh sửa / Bổ sung chỉ tiêu&quot;
                trên bất kỳ bộ tiêu chuẩn nào bên dưới.
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowProtoForm((v) => !v);
                if (!showProtoForm) {
                  setPProdId(products[0]?.id ?? "");
                  setPCode("QCP-NEW-01");
                  setPVer("v1.0");
                  setPTitle("");
                  setPStd("ISO 13485:2016 / IEC 61010-1");
                  setPParams([
                    {
                      stageGroup: "HARDWARE",
                      parameterName: "",
                      testMethod: "",
                      evalType: "NUMERIC_RANGE",
                      minValue: "",
                      maxValue: "",
                      unit: "",
                      isCritical: true,
                    },
                  ]);
                }
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
            >
              <Plus className="h-3.5 w-3.5" />
              {showProtoForm ? "Đóng biểu mẫu" : "Tạo Bộ tiêu chuẩn mới"}
            </button>
          </div>

          {showProtoForm && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const validParams = pParams
                  .filter((p) => p.parameterName.trim() && p.testMethod.trim())
                  .map((p) => ({
                    stageGroup: p.stageGroup,
                    parameterName: p.parameterName.trim(),
                    testMethod: p.testMethod.trim(),
                    evalType: p.evalType,
                    minValue:
                      p.evalType === "NUMERIC_RANGE" && p.minValue.trim() !== ""
                        ? Number(p.minValue)
                        : null,
                    maxValue:
                      p.evalType === "NUMERIC_RANGE" && p.maxValue.trim() !== ""
                        ? Number(p.maxValue)
                        : null,
                    unit: p.evalType === "NUMERIC_RANGE" ? p.unit.trim() : "",
                    isCritical: p.isCritical,
                  }));
                if (validParams.length === 0) {
                  setError("Cần ít nhất 1 chỉ tiêu kiểm định có đầy đủ tên và phương pháp đo.");
                  return;
                }
                await apiPost(
                  "/api/qc/protocols",
                  {
                    productId: pProdId,
                    protocolCode: pCode,
                    protocolVersion: pVer,
                    title: pTitle,
                    standardRef: pStd,
                    parameters: validParams,
                  },
                  `Đã lưu Bộ tiêu chuẩn ${pCode} (${pVer}) gồm ${validParams.length} chỉ tiêu kiểm định.`
                );
                setShowProtoForm(false);
              }}
              className="space-y-3 rounded-xl border-2 border-[#3e5629] bg-white p-4"
            >
              <div className="text-xs font-bold text-[#3e5629]">
                Biểu mẫu Tạo mới / Chỉnh sửa Bộ Tiêu chuẩn Kiểm định (Protocol)
              </div>
              <div className="grid gap-2 md:grid-cols-6">
                <select
                  value={pProdId}
                  onChange={(e) => setPProdId(e.target.value)}
                  required
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2"
                >
                  <option value="">-- Chọn Model Thiết bị --</option>
                  {products.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.sku} — {pr.name}
                    </option>
                  ))}
                </select>
                <input
                  required
                  value={pCode}
                  onChange={(e) => setPCode(e.target.value)}
                  placeholder="Mã Protocol (VD: QCP-PCR96-01)*"
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 font-mono text-xs uppercase"
                />
                <input
                  required
                  value={pVer}
                  onChange={(e) => setPVer(e.target.value)}
                  placeholder="Phiên bản (v1.0)*"
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                />
                <input
                  required
                  value={pStd}
                  onChange={(e) => setPStd(e.target.value)}
                  placeholder="Tiêu chuẩn tham chiếu (ISO / IEC...)"
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2"
                />
                <input
                  required
                  value={pTitle}
                  onChange={(e) => setPTitle(e.target.value)}
                  placeholder="Tên Quy trình kiểm định (VD: Quy trình kiểm định xuất xưởng Máy PCR 96 giếng)*"
                  className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-6"
                />
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold text-[#3e5629]">
                  Danh sách Chỉ tiêu &amp; Ngưỡng đo kiểm ({pParams.length})
                </div>
                {pParams.map((param, idx) => (
                  <div
                    key={idx}
                    className="grid gap-1.5 rounded-lg border border-[#eef2ea] bg-[#fafcf8] p-2 md:grid-cols-12"
                  >
                    <select
                      value={param.stageGroup}
                      onChange={(e) =>
                        setPParams((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? {
                                  ...x,
                                  stageGroup: e.target.value as "HARDWARE" | "SOFTWARE" | "PERFORMANCE",
                                }
                              : x
                          )
                        )
                      }
                      className="rounded border border-[#dce3d5] bg-white px-1.5 py-1 text-[11px] md:col-span-2"
                    >
                      <option value="HARDWARE">HARDWARE</option>
                      <option value="SOFTWARE">SOFTWARE</option>
                      <option value="PERFORMANCE">PERFORMANCE</option>
                    </select>
                    <input
                      required
                      value={param.parameterName}
                      onChange={(e) =>
                        setPParams((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, parameterName: e.target.value } : x
                          )
                        )
                      }
                      placeholder="Tên chỉ tiêu kiểm định*"
                      className="rounded border border-[#dce3d5] bg-white px-2 py-1 text-[11px] md:col-span-3"
                    />
                    <input
                      required
                      value={param.testMethod}
                      onChange={(e) =>
                        setPParams((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, testMethod: e.target.value } : x))
                        )
                      }
                      placeholder="Phương pháp / Thiết bị đo*"
                      className="rounded border border-[#dce3d5] bg-white px-2 py-1 text-[11px] md:col-span-3"
                    />
                    <select
                      value={param.evalType}
                      onChange={(e) =>
                        setPParams((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? { ...x, evalType: e.target.value as "NUMERIC_RANGE" | "PASS_FAIL" }
                              : x
                          )
                        )
                      }
                      className="rounded border border-[#dce3d5] bg-white px-1.5 py-1 text-[11px] md:col-span-2"
                    >
                      <option value="NUMERIC_RANGE">Ngưỡng số (Min–Max)</option>
                      <option value="PASS_FAIL">Đạt / Không đạt</option>
                    </select>
                    <label className="flex items-center justify-center gap-1 text-[10px] font-semibold text-red-700">
                      <input
                        type="checkbox"
                        checked={param.isCritical}
                        onChange={(e) =>
                          setPParams((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, isCritical: e.target.checked } : x
                            )
                          )
                        }
                      />
                      Critical
                    </label>
                    <button
                      type="button"
                      disabled={pParams.length <= 1}
                      onClick={() => setPParams((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex items-center justify-center rounded border border-[#dce3d5] bg-white text-[#526071] hover:bg-red-50 hover:text-red-700 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>

                    {param.evalType === "NUMERIC_RANGE" && (
                      <div className="col-span-full grid gap-1.5 md:grid-cols-3">
                        <input
                          type="number"
                          step="any"
                          value={param.minValue}
                          onChange={(e) =>
                            setPParams((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, minValue: e.target.value } : x))
                            )
                          }
                          placeholder="Giá trị Min (bỏ trống nếu không giới hạn dưới)"
                          className="rounded border border-[#dce3d5] bg-white px-2 py-1 text-[11px]"
                        />
                        <input
                          type="number"
                          step="any"
                          value={param.maxValue}
                          onChange={(e) =>
                            setPParams((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, maxValue: e.target.value } : x))
                            )
                          }
                          placeholder="Giá trị Max (bỏ trống nếu không giới hạn trên)"
                          className="rounded border border-[#dce3d5] bg-white px-2 py-1 text-[11px]"
                        />
                        <input
                          value={param.unit}
                          onChange={(e) =>
                            setPParams((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, unit: e.target.value } : x))
                            )
                          }
                          placeholder="Đơn vị đo (VD: °C, dB, rpm, mA...)"
                          className="rounded border border-[#dce3d5] bg-white px-2 py-1 text-[11px]"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setPParams((prev) => [
                      ...prev,
                      {
                        stageGroup: "PERFORMANCE",
                        parameterName: "",
                        testMethod: "",
                        evalType: "NUMERIC_RANGE",
                        minValue: "",
                        maxValue: "",
                        unit: "",
                        isCritical: true,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2.5 py-1 text-xs font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                >
                  <Plus className="h-3.5 w-3.5" /> Thêm chỉ tiêu kiểm định
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowProtoForm(false)}
                    className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !pProdId}
                    className="rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                  >
                    Lưu Bộ tiêu chuẩn
                  </button>
                </div>
              </div>
            </form>
          )}

          {protocols.length === 0 ? (
            <div className="rounded-xl border border-[#dce3d5] bg-white p-6 text-center text-xs text-[#526071]">
              Chưa có Bộ tiêu chuẩn kiểm định nào.
            </div>
          ) : (
            protocols.map((proto) => (
              <div key={proto.id} className="rounded-xl border border-[#dce3d5] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ea] pb-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-[#3e5629]">
                      {proto.protocolCode} ({proto.protocolVersion})
                    </span>{" "}
                    — <span className="text-sm font-semibold">{proto.title}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[#f4f7f1] px-2 py-0.5 text-[11px] font-medium text-[#3e5629]">
                      Model: {proto.sku} • {proto.standardRef}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPProdId(proto.productId);
                        setPCode(proto.protocolCode);
                        setPVer(proto.protocolVersion);
                        setPTitle(proto.title);
                        setPStd(proto.standardRef);
                        setPParams(
                          proto.parameters.map((p) => ({
                            stageGroup: p.stageGroup as "HARDWARE" | "SOFTWARE" | "PERFORMANCE",
                            parameterName: p.parameterName,
                            testMethod: p.testMethod,
                            evalType: p.evalType as "NUMERIC_RANGE" | "PASS_FAIL",
                            minValue: p.minValue !== null ? String(Number(p.minValue)) : "",
                            maxValue: p.maxValue !== null ? String(Number(p.maxValue)) : "",
                            unit: p.unit ?? "",
                            isCritical: p.isCritical,
                          }))
                        );
                        setShowProtoForm(true);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                    >
                      <Pencil className="h-3 w-3" /> Chỉnh sửa / Bổ sung chỉ tiêu
                    </button>
                  </div>
                </div>
                <table className="mt-2 w-full text-left text-xs">
                  <thead className="bg-[#f8faf6] text-[#526071]">
                    <tr>
                      <th className="px-2 py-1.5">Bước</th>
                      <th className="px-2 py-1.5">Chỉ tiêu kiểm định</th>
                      <th className="px-2 py-1.5">Phương pháp / Thiết bị đo</th>
                      <th className="px-2 py-1.5">Ngưỡng đạt chuẩn</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef2ea]">
                    {proto.parameters.map((p) => (
                      <tr key={p.id}>
                        <td className="px-2 py-1.5 font-semibold text-[#3e5629]">{p.stageGroup}</td>
                        <td className="px-2 py-1.5 font-medium">
                          {p.parameterName}
                          {p.isCritical && <span className="ml-1 text-[10px] text-red-600">*Critical</span>}
                        </td>
                        <td className="px-2 py-1.5 text-[#526071]">{p.testMethod}</td>
                        <td className="px-2 py-1.5 font-mono">
                          {p.evalType === "PASS_FAIL"
                            ? "PASS"
                            : `${p.minValue ?? ""} – ${p.maxValue ?? ""} ${p.unit ?? ""}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUB-TAB 2: RMA PRE-STOCK QC */}
      {subTab === "rma" && (
        <div className="no-print space-y-3">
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

      {/* SUB-TAB 3: DEVICE LABELS & OFFICIAL CO / CQ */}
      {subTab === "certs" && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
                new Date()
              );
              void apiPost(
                "/api/qc/certificates",
                {
                  certType,
                  qcRecordId: certQcId,
                  serialNo: certSerial,
                  manufactureDate: today,
                  standardApplied: certStd,
                },
                `Đã cấp chứng chỉ ${certType} chính thức gắn hồ sơ QC đạt.`
              );
              setCertSerial("");
            }}
            className="no-print grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={certType} onChange={(e) => setCertType(e.target.value as "CQ" | "CO" | "COA")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="CQ">CQ — Chứng nhận Chất lượng</option>
              <option value="CO">CO — Chứng nhận Xuất xứ</option>
              <option value="COA">COA — Chứng nhận Phân tích (Analysis)</option>
            </select>
            <select value={certQcId} onChange={(e) => setCertQcId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              <option value="">-- Chọn Hồ sơ QC Đạt (PASSED) --</option>
              {qcList
                .filter((q) => q.overallResult === "PASSED")
                .map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.code} — {q.sku} (Lot {q.lotCode})
                  </option>
                ))}
            </select>
            <input value={certSerial} onChange={(e) => setCertSerial(e.target.value)} placeholder="Số Serial thiết bị (VD: SN-26-001)" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            <input value={certStd} onChange={(e) => setCertStd(e.target.value)} placeholder="Tiêu chuẩn áp dụng" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !certQcId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Award className="h-3.5 w-3.5" /> Cấp {certType}
            </button>
          </form>

          <div className="no-print overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã CO/CQ</th>
                  <th className="px-3 py-2">Thiết bị (SKU)</th>
                  <th className="px-3 py-2">Lot / Serial</th>
                  <th className="px-3 py-2">Hồ sơ QC</th>
                  <th className="px-3 py-2">Ngày SX</th>
                  <th className="px-3 py-2 text-right">In Tem nhãn / CO-CQ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {certs.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-mono font-bold text-[#3e5629]">{c.code}</td>
                    <td className="px-3 py-2">{c.sku} — {c.productName}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">
                      {c.lotCode}{c.serialNo ? ` / ${c.serialNo}` : ""}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]">{c.qcCode}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{c.manufactureDate}</td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintPreview({ mode: "LABEL", cert: c })}
                          className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-medium text-[#3e5629] hover:bg-[#f4f7f1]"
                        >
                          <Tag className="h-3 w-3" /> Tem nhãn
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrintPreview({ mode: "CERT", cert: c })}
                          className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                        >
                          <Printer className="h-3 w-3" /> In {c.certType}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Isolated Print Preview Area (CSP-safe & logo decode-safe) */}
          {printPreview && (
            <div className="rounded-xl border-2 border-[#3e5629] bg-white p-6">
              <div className="no-print mb-4 flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Bản xem trước in ({printPreview.mode === "LABEL" ? "Tem nhãn thiết bị" : `Chứng chỉ ${printPreview.cert.certType} A4 Song ngữ`})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void triggerSafePrint()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white"
                  >
                    <Printer className="h-3.5 w-3.5" /> In / Xuất PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintPreview(null)}
                    className="rounded-md border border-[#dce3d5] px-3 py-1 text-xs"
                  >
                    Đóng
                  </button>
                </div>
              </div>

              {printPreview.mode === "LABEL" ? (
                <div className="print-only mx-auto max-w-sm rounded-lg border-2 border-[#121826] p-4 text-xs">
                  <div className="flex items-center justify-between border-b border-[#121826] pb-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/brand/logo-green-whitebg.png"
                      alt="Loc Giang Science"
                      className="h-8 w-auto object-contain"
                    />
                    <span className="font-mono text-[10px] font-bold">MADE IN VIETNAM</span>
                  </div>
                  <div className="mt-2 font-bold text-[#121826]">{printPreview.cert.productName}</div>
                  <div className="mt-1 grid grid-cols-2 gap-1 font-mono text-[11px]">
                    <div>MODEL: {printPreview.cert.sku}</div>
                    <div>MFG: {printPreview.cert.manufactureDate}</div>
                    <div>LOT: {printPreview.cert.lotCode}</div>
                    <div>S/N: {printPreview.cert.serialNo || "N/A"}</div>
                  </div>
                  <div className="mt-2 border-t border-dashed border-[#526071] pt-1.5 text-[10px] text-[#526071]">
                    Cert: {printPreview.cert.code} • QC: {printPreview.cert.qcCode} • Hotline: (+84) 963 160 771
                  </div>
                </div>
              ) : (
                <div className="print-only mx-auto max-w-2xl space-y-4 text-xs text-[#121826]">
                  <div className="flex items-center justify-between border-b-2 border-[#3e5629] pb-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/brand/logo-green-whitebg.png"
                      alt="Loc Giang Science Co., Ltd."
                      className="h-12 w-auto object-contain"
                    />
                    <div className="text-right text-[11px] text-[#526071]">
                      <div className="font-bold text-[#121826]">LOC GIANG SCIENCE CO., LTD.</div>
                      <div>HO: 53 Street 26, An Lac Ward, Ho Chi Minh City</div>
                      <div>Factory: Loc Giang Industrial Park, Tay Ninh Province</div>
                      <div>Hotline: (+84) 963 160 771 • info@locgiangscience.com</div>
                    </div>
                  </div>

                  <div className="text-center">
                    <h2 className="text-lg font-bold text-[#3e5629]">
                      {printPreview.cert.certType === "CQ"
                        ? "CERTIFICATE OF QUALITY / CHỨNG NHẬN CHẤT LƯỢNG (CQ)"
                        : printPreview.cert.certType === "COA"
                          ? "CERTIFICATE OF ANALYSIS / CHỨNG NHẬN PHÂN TÍCH LÔ (COA)"
                          : "CERTIFICATE OF ORIGIN / CHỨNG NHẬN XUẤT XỨ (CO)"}
                    </h2>
                    <div className="font-mono text-xs font-semibold">
                      No. / Số: {printPreview.cert.code}
                    </div>
                  </div>

                  <table className="w-full border border-[#dce3d5] text-xs">
                    <tbody className="divide-y divide-[#dce3d5]">
                      <tr>
                        <td className="w-44 bg-[#f4f7f1] px-3 py-1.5 font-semibold">Product / Thiết bị</td>
                        <td className="px-3 py-1.5 font-semibold">{printPreview.cert.productName} ({printPreview.cert.sku})</td>
                      </tr>
                      <tr>
                        <td className="bg-[#f4f7f1] px-3 py-1.5 font-semibold">Lot / Serial No.</td>
                        <td className="px-3 py-1.5 font-mono">{printPreview.cert.lotCode} / {printPreview.cert.serialNo || "N/A"}</td>
                      </tr>
                      <tr>
                        <td className="bg-[#f4f7f1] px-3 py-1.5 font-semibold">Mfg Date / Origin</td>
                        <td className="px-3 py-1.5">{printPreview.cert.manufactureDate} • {printPreview.cert.originCountry}</td>
                      </tr>
                      <tr>
                        <td className="bg-[#f4f7f1] px-3 py-1.5 font-semibold">Standard / Tiêu chuẩn</td>
                        <td className="px-3 py-1.5">{printPreview.cert.standardApplied}</td>
                      </tr>
                      <tr>
                        <td className="bg-[#f4f7f1] px-3 py-1.5 font-semibold">QC Verification ({printPreview.cert.qcCode})</td>
                        <td className="px-3 py-1.5 font-semibold text-emerald-700">
                          Hardware: {printPreview.cert.hwStatus} • Software: {printPreview.cert.swStatus} • Performance: {printPreview.cert.perfStatus}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  {printPreview.cert.measurements && printPreview.cert.measurements.length > 0 && (
                    <div>
                      <div className="mb-1 font-bold text-[#3e5629]">
                        Detailed Inspection Measurements / Bảng kết quả đo kiểm chi tiết
                      </div>
                      <table className="w-full border border-[#dce3d5] text-[11px]">
                        <thead className="bg-[#f4f7f1]">
                          <tr>
                            <th className="border-r border-[#dce3d5] px-2 py-1 text-left">Stage</th>
                            <th className="border-r border-[#dce3d5] px-2 py-1 text-left">Parameter / Chỉ tiêu</th>
                            <th className="border-r border-[#dce3d5] px-2 py-1 text-left">Specification / Tiêu chuẩn</th>
                            <th className="border-r border-[#dce3d5] px-2 py-1 text-right">Measured / Kết quả</th>
                            <th className="px-2 py-1 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#dce3d5]">
                          {printPreview.cert.measurements.map((m, idx) => (
                            <tr key={idx}>
                              <td className="border-r border-[#dce3d5] px-2 py-1">{m.stageGroup}</td>
                              <td className="border-r border-[#dce3d5] px-2 py-1 font-medium">{m.parameterName}</td>
                              <td className="border-r border-[#dce3d5] px-2 py-1 font-mono">{m.specDisplay}</td>
                              <td className="border-r border-[#dce3d5] px-2 py-1 text-right font-mono">{m.measuredValue}</td>
                              <td className="px-2 py-1 text-center font-bold text-emerald-700">{m.result}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="grid grid-cols-2 pt-8 text-center text-xs">
                    <div>
                      <div className="font-semibold">Quality Control Engineer / Kỹ sư QC</div>
                      <div className="mt-12 font-semibold">{printPreview.cert.issuedByName}</div>
                    </div>
                    <div>
                      <div className="font-semibold">Quality Assurance Representative / Đại diện Chất lượng</div>
                      <div className="mt-12 text-[#526071]">Loc Giang Science Co., Ltd.</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {/* ISO 13485 QMS SUB-TABS (IQC, CALIBRATION, NCR/CAPA, QMS DOCS, TRACEABILITY) */}
      {(subTab === "iqc" ||
        subTab === "calibration" ||
        subTab === "ncr_capa" ||
        subTab === "qms_docs" ||
        subTab === "traceability") && <Iso13485QmsPanel mode={subTab} />}
    </div>
  );
}
