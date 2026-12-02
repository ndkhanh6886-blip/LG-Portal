"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Plus,
  Search,
  Upload,
} from "lucide-react";

interface AttachedFile {
  id: string;
  originalName: string;
  sizeBytes: number;
}

interface ProductOpt {
  id: string;
  sku: string;
  name: string;
  itemGroup?: string;
}

interface IqcRow {
  id: string;
  code: string;
  sku: string;
  productName: string;
  lotCode: string;
  receivedQty: string;
  sampledQty: string;
  passedQty: string;
  failedQty: string;
  supplierCoaVerified: boolean;
  decision: string;
  notes: string | null;
  inspectorName: string;
  files: AttachedFile[];
}

interface CalRow {
  id: string;
  code: string;
  name: string;
  model: string | null;
  serialNo: string;
  measurementRange: string | null;
  calibrationCertNo: string | null;
  calibrationLab: string | null;
  lastCalibratedDate: string | null;
  nextCalibrationDate: string;
  locationName: string | null;
  computedStatus: string;
  version: number;
  files: AttachedFile[];
}

interface NcrRow {
  id: string;
  code: string;
  sourceType: string;
  sourceRefCode: string | null;
  sku: string | null;
  productName: string | null;
  lotCode: string | null;
  serialNo: string | null;
  severity: string;
  defectDescription: string;
  disposition: string;
  rootCause: string | null;
  correctiveAction: string | null;
  preventiveAction: string | null;
  effectivenessCheck: string | null;
  status: string;
  ownerName: string;
  version: number;
  files: AttachedFile[];
}

interface QmsDocRow {
  id: string;
  docCode: string;
  docType: string;
  title: string;
  revision: string;
  sku: string | null;
  effectiveDate: string | null;
  nextReviewDate: string | null;
  status: string;
  summary: string | null;
  version: number;
  files: AttachedFile[];
}

interface TraceResult {
  query: string;
  productionOrders: Array<{
    id: string;
    code: string;
    sku: string;
    productName: string;
    autoLotCode: string;
    serialNumbers: string[];
    stageStatus: string;
    dhrStages: Array<{
      stageCode: string;
      status: string;
      technicianName: string | null;
      componentLotTrace: string | null;
    }>;
  }>;
  qcRecords: Array<{
    id: string;
    code: string;
    sku: string;
    lotCode: string;
    hwStatus: string;
    swStatus: string;
    perfStatus: string;
    overallResult: string;
    measurements: Array<{
      parameterName: string;
      measuredValue: string;
      specDisplay: string;
      result: string;
    }>;
  }>;
  certificates: Array<{
    id: string;
    code: string;
    certType: string;
    lotCode: string;
    serialNo: string;
    manufactureDate: string;
  }>;
  iqcInspections: Array<{
    id: string;
    code: string;
    sku: string;
    lotCode: string;
    decision: string;
  }>;
  deliveries: Array<{
    pgCode: string;
    deliveryDate: string;
    soCode: string | null;
    customerName: string | null;
    sku: string;
    lotCode: string;
    quantity: string;
  }>;
  appTickets: Array<{
    id: string;
    code: string;
    ticketType: string;
    partnerName: string;
    deviceSerialNo: string | null;
    currentStep: number;
    status: string;
  }>;
  ncrCapa: Array<{
    id: string;
    code: string;
    sourceType: string;
    severity: string;
    defectDescription: string;
    status: string;
  }>;
}

export type Iso13485Mode = "iqc" | "calibration" | "ncr_capa" | "qms_docs" | "traceability";

export function Iso13485QmsPanel({ mode }: { mode: Iso13485Mode }) {
  const [submitting, setSubmitting] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [iqcList, setIqcList] = useState<IqcRow[]>([]);
  const [calList, setCalList] = useState<CalRow[]>([]);
  const [ncrList, setNcrList] = useState<NcrRow[]>([]);
  const [docList, setDocList] = useState<QmsDocRow[]>([]);

  // IQC form
  const [iqcProdId, setIqcProdId] = useState("");
  const [iqcLot, setIqcLot] = useState("");
  const [iqcRecvQty, setIqcRecvQty] = useState("20");
  const [iqcSampleQty, setIqcSampleQty] = useState("5");
  const [iqcPassQty, setIqcPassQty] = useState("5");
  const [iqcFailQty, setIqcFailQty] = useState("0");
  const [iqcCoaOk, setIqcCoaOk] = useState(true);
  const [iqcDecision, setIqcDecision] = useState<"RELEASED" | "QUARANTINE" | "REJECTED_RETURN">("RELEASED");
  const [iqcNotes, setIqcNotes] = useState("");

  // Calibration form
  const [calName, setCalName] = useState("");
  const [calModel, setCalModel] = useState("");
  const [calSerial, setCalSerial] = useState("");
  const [calCertNo, setCalCertNo] = useState("");
  const [calLab, setCalLab] = useState("QUATEST 3");
  const [calNextDate, setCalNextDate] = useState("");

  // NCR form & CAPA editor
  const [ncrSource, setNcrSource] = useState<"IQC" | "PRODUCTION" | "FQC" | "RMA" | "FIELD_INCIDENT">("FQC");
  const [ncrProdId, setNcrProdId] = useState("");
  const [ncrLot, setNcrLot] = useState("");
  const [ncrSerial, setNcrSerial] = useState("");
  const [ncrSev, setNcrSev] = useState<"MINOR" | "MAJOR" | "CRITICAL">("MAJOR");
  const [ncrDefect, setNcrDefect] = useState("");
  const [editingNcr, setEditingNcr] = useState<NcrRow | null>(null);
  const [capaDisp, setCapaDisp] = useState("REWORK");
  const [capaRoot, setCapaRoot] = useState("");
  const [capaCorr, setCapaCorr] = useState("");
  const [capaPrev, setCapaPrev] = useState("");
  const [capaEff, setCapaEff] = useState("");

  // QMS Document form
  const [docCode, setDocCode] = useState("");
  const [docType, setDocType] = useState<"SOP" | "WI" | "DMR" | "TCCS" | "FORM" | "RISK_ISO14971">("SOP");
  const [docTitle, setDocTitle] = useState("");
  const [docRev, setDocRev] = useState("Rev 1.0");
  const [docProdId, setDocProdId] = useState("");

  // Traceability search
  const [traceQuery, setTraceQuery] = useState("");
  const [traceData, setTraceData] = useState<TraceResult | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [pRes, iRes, cRes, nRes, dRes] = await Promise.all([
        fetch("/api/catalog/products?pageSize=100"),
        fetch("/api/qms/iqc"),
        fetch("/api/qms/calibration"),
        fetch("/api/qms/ncr-capa"),
        fetch("/api/qms/documents"),
      ]);
      const [pData, iData, cData, nData, dData] = await Promise.all([
        pRes.json(),
        iRes.json(),
        cRes.json(),
        nRes.json(),
        dRes.json(),
      ]);
      setProducts(pData.items ?? []);
      setIqcList(iData.items ?? []);
      setCalList(cData.items ?? []);
      setNcrList(nData.items ?? []);
      setDocList(dData.items ?? []);
      const allProds = (pData.items ?? []) as ProductOpt[];
      const firstNvl = allProds.find((p) => p.itemGroup === "NVL" || p.itemGroup === "OEM") ?? allProds[0];
      if (firstNvl) setIqcProdId((prev) => prev || firstNvl.id);
    } catch {
      setError("Không thể tải dữ liệu QMS ISO 13485.");
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function apiReq(url: string, method: string, payload: unknown, okMsg: string) {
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
      const data = (await res.json().catch(() => ({}))) as { error?: string; autoNcrCode?: string };
      if (!res.ok) {
        setError(data.error ?? `Thao tác thất bại (HTTP ${res.status}).`);
        return;
      }
      setNotice(
        data.autoNcrCode ? `${okMsg} Hệ thống tự động mở phiếu ${data.autoNcrCode}.` : okMsg
      );
      await loadData();
    } catch {
      setError("Mất kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadFile(entityType: string, entityId: string, file: File) {
    setUploadingId(entityId);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", entityType);
      fd.append("entityId", entityId);
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Tải tệp hồ sơ QMS thất bại.");
        return;
      }
      setNotice(`Đã đính kèm hồ sơ "${file.name}".`);
      await loadData();
    } finally {
      setUploadingId(null);
    }
  }

  return (
    <div className="space-y-3">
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

      {/* 1. IQC (ISO 13485 Clause 7.4.3) */}
      {mode === "iqc" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-[#dce3d5] bg-[#f8faf6] px-3 py-2 text-xs text-[#3e5629]">
            <strong>ISO 13485 Điều khoản 7.4.3 (IQC):</strong> Kiểm soát chất lượng nguyên vật liệu
            &amp; linh kiện đầu vào, đối chiếu COA của NCC trước khi giải phóng cho sản xuất. Nếu
            chọn <strong>Cách ly / Trả NCC</strong>, hệ thống tự động mở phiếu <strong>NCR</strong>.
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiReq(
                "/api/qms/iqc",
                "POST",
                {
                  productId: iqcProdId,
                  lotCode: iqcLot,
                  receivedQty: Number(iqcRecvQty),
                  sampledQty: Number(iqcSampleQty),
                  passedQty: Number(iqcPassQty),
                  failedQty: Number(iqcFailQty),
                  supplierCoaVerified: iqcCoaOk,
                  decision: iqcDecision,
                  notes: iqcNotes || null,
                },
                "Đã lưu biên bản Kiểm soát đầu vào IQC."
              );
              setIqcLot("");
              setIqcNotes("");
            }}
            className="grid items-end gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <div className="md:col-span-2">
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                NVL / Linh kiện / Hàng OEM đầu vào
              </label>
              <select value={iqcProdId} onChange={(e) => setIqcProdId(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                {products
                  .filter((p) => !p.itemGroup || ["NVL", "OEM", "RD_EQUIPMENT"].includes(p.itemGroup))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                Số Lot NVL *
              </label>
              <input required value={iqcLot} onChange={(e) => setIqcLot(e.target.value)} placeholder="VD: LOT-NVL-2612" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                SL lô nhập
              </label>
              <input type="number" min="1" value={iqcRecvQty} onChange={(e) => setIqcRecvQty(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                SL lấy mẫu AQL
              </label>
              <input type="number" min="1" value={iqcSampleQty} onChange={(e) => setIqcSampleQty(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#3e5629]">
                Quyết định IQC
              </label>
              <select value={iqcDecision} onChange={(e) => setIqcDecision(e.target.value as "RELEASED" | "QUARANTINE" | "REJECTED_RETURN")} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-semibold">
                <option value="RELEASED">Đạt — Giải phóng nhập kho</option>
                <option value="QUARANTINE">Cách ly chờ xử lý (Tự mở NCR)</option>
                <option value="REJECTED_RETURN">Không đạt — Trả NCC (Tự mở NCR)</option>
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-emerald-700">
                SL mẫu Đạt
              </label>
              <input type="number" min="0" value={iqcPassQty} onChange={(e) => setIqcPassQty(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-red-700">
                SL mẫu Lỗi
              </label>
              <input type="number" min="0" value={iqcFailQty} onChange={(e) => setIqcFailQty(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div className="md:col-span-2">
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                Kết quả kiểm tra ngoại quan / thông số đầu vào
              </label>
              <input value={iqcNotes} onChange={(e) => setIqcNotes(e.target.value)} placeholder="VD: Ngoại quan nguyên vẹn, điện trở PT100 đạt 100Ω..." className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <label className="flex h-[30px] items-center gap-1.5 text-[11px] text-[#526071]">
              <input type="checkbox" checked={iqcCoaOk} onChange={(e) => setIqcCoaOk(e.target.checked)} />
              Đã kiểm COA NCC
            </label>
            <button type="submit" disabled={submitting} className="inline-flex h-[30px] items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
              <Plus className="h-3.5 w-3.5" /> Lưu IQC
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã IQC</th>
                  <th className="px-3 py-2">NVL / Lot</th>
                  <th className="px-3 py-2">Lô / Mẫu / Đạt</th>
                  <th className="px-3 py-2">Quyết định</th>
                  <th className="px-3 py-2">COA NCC / Biên bản</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {iqcList.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{r.code}</td>
                    <td className="px-3 py-2">
                      <div>{r.sku} — {r.productName}</div>
                      <div className="font-mono text-[10px] text-[#526071]">Lot: {r.lotCode}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]">
                      {Number(r.receivedQty)} / {Number(r.sampledQty)} /{" "}
                      <strong className="text-emerald-700">{Number(r.passedQty)}</strong>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          r.decision === "RELEASED"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-700"
                        }`}
                      >
                        {r.decision}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {r.files.map((f) => (
                          <a key={f.id} href={`/api/files/${f.id}/download`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded border border-[#dce3d5] px-1.5 py-0.5 text-[10px] text-blue-700 underline">
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629]">
                          <Upload className="h-3 w-3" /> {uploadingId === r.id ? "..." : "COA/BB"}
                          <input type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile("IQC_RECORD", r.id, f); e.target.value = ""; }} />
                        </label>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. CALIBRATION INSTRUMENTS (ISO 13485 Clause 7.6) */}
      {mode === "calibration" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-[#dce3d5] bg-[#f8faf6] px-3 py-2 text-xs text-[#3e5629]">
            <strong>ISO 13485 Điều khoản 7.6 (Kiểm soát Thiết bị đo lường):</strong> Mọi kết quả đo
            kiểm trên CQ/COA chỉ có giá trị pháp lý khi thiết bị đo chuẩn còn hạn hiệu chuẩn tại
            QUATEST / VMI.
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiReq(
                "/api/qms/calibration",
                "POST",
                {
                  name: calName,
                  model: calModel || null,
                  serialNo: calSerial,
                  calibrationCertNo: calCertNo || null,
                  calibrationLab: calLab || null,
                  nextCalibrationDate: calNextDate,
                },
                `Đã đăng ký thiết bị đo "${calName}".`
              );
              setCalName("");
              setCalModel("");
              setCalSerial("");
              setCalCertNo("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <input required value={calName} onChange={(e) => setCalName(e.target.value)} placeholder="Tên thiết bị đo chuẩn*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2" />
            <input value={calModel} onChange={(e) => setCalModel(e.target.value)} placeholder="Model" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input required value={calSerial} onChange={(e) => setCalSerial(e.target.value)} placeholder="Số Serial*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            <input value={calCertNo} onChange={(e) => setCalCertNo(e.target.value)} placeholder="Số GCN hiệu chuẩn" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input required type="date" value={calNextDate} onChange={(e) => setCalNextDate(e.target.value)} title="Hạn hiệu chuẩn tiếp theo*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input value={calLab} onChange={(e) => setCalLab(e.target.value)} placeholder="Đơn vị hiệu chuẩn (QUATEST 3 / VMI)" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-5" />
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              + Thêm thiết bị đo
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã / Serial</th>
                  <th className="px-3 py-2">Thiết bị đo chuẩn</th>
                  <th className="px-3 py-2">GCN Hiệu chuẩn / Lab</th>
                  <th className="px-3 py-2">Hạn hiệu chuẩn</th>
                  <th className="px-3 py-2">Chứng chỉ PDF / Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {calList.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2">
                      <div className="font-mono font-semibold">{c.code}</div>
                      <div className="font-mono text-[10px] text-[#526071]">{c.serialNo}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold">{c.name}</div>
                      <div className="text-[10px] text-[#526071]">{c.model || ""} {c.measurementRange ? `• ${c.measurementRange}` : ""}</div>
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      <div className="font-mono">{c.calibrationCertNo || "—"}</div>
                      <div className="text-[10px] text-[#526071]">{c.calibrationLab || "—"}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-mono text-[11px]">{c.nextCalibrationDate}</div>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          c.computedStatus === "OVERDUE" || c.computedStatus === "OUT_OF_SERVICE"
                            ? "bg-red-100 text-red-700"
                            : c.computedStatus === "DUE_SOON"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {c.computedStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {c.files.map((f) => (
                          <a key={f.id} href={`/api/files/${f.id}/download`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded border border-[#dce3d5] px-1.5 py-0.5 text-[10px] text-blue-700 underline">
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629]">
                          <Upload className="h-3 w-3" /> {uploadingId === c.id ? "..." : "GCN PDF"}
                          <input type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile("CAL_CERT", c.id, f); e.target.value = ""; }} />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const nextDt = window.prompt("Nhập hạn hiệu chuẩn mới (YYYY-MM-DD):", c.nextCalibrationDate);
                            if (!nextDt) return;
                            const cert = window.prompt("Số GCN hiệu chuẩn mới:", c.calibrationCertNo ?? "");
                            void apiReq(
                              "/api/qms/calibration",
                              "PATCH",
                              {
                                id: c.id,
                                version: c.version,
                                action: "recalibrate",
                                nextCalibrationDate: nextDt,
                                calibrationCertNo: cert || undefined,
                              },
                              `Đã cập nhật gia hạn hiệu chuẩn cho ${c.code}.`
                            );
                          }}
                          className="rounded bg-[#3e5629] px-2 py-0.5 text-[10px] font-semibold text-white"
                        >
                          Gia hạn HC
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. NCR / CAPA CLOSED-LOOP (ISO 13485 Clauses 8.3 & 8.5.2) */}
      {mode === "ncr_capa" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>ISO 13485 Điều khoản 8.3 &amp; 8.5.2 (NCR / CAPA):</strong> Không thể đóng phiếu
            NCR nếu chưa hoàn tất Hướng xử lý (Disposition), Phân tích nguyên nhân gốc rễ (Root
            Cause), Hành động khắc phục (Corrective Action) và Xác minh hiệu lực (Effectiveness).
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiReq(
                "/api/qms/ncr-capa",
                "POST",
                {
                  sourceType: ncrSource,
                  productId: ncrProdId || null,
                  lotCode: ncrLot || null,
                  serialNo: ncrSerial || null,
                  severity: ncrSev,
                  defectDescription: ncrDefect,
                },
                "Đã mở phiếu Báo cáo Không phù hợp (NCR)."
              );
              setNcrDefect("");
              setNcrLot("");
              setNcrSerial("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={ncrSource} onChange={(e) => setNcrSource(e.target.value as "IQC" | "PRODUCTION" | "FQC" | "RMA" | "FIELD_INCIDENT")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="IQC">Nguồn: IQC Đầu vào</option>
              <option value="PRODUCTION">Nguồn: Lắp ráp / SX</option>
              <option value="FQC">Nguồn: QC Xuất xưởng</option>
              <option value="RMA">Nguồn: Hàng khách trả RMA</option>
              <option value="FIELD_INCIDENT">Nguồn: Sự cố hiện trường (APP)</option>
            </select>
            <select value={ncrProdId} onChange={(e) => setNcrProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Sản phẩm (nếu có) --</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku}</option>
              ))}
            </select>
            <input value={ncrLot} onChange={(e) => setNcrLot(e.target.value)} placeholder="Số Lot" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            <input value={ncrSerial} onChange={(e) => setNcrSerial(e.target.value)} placeholder="Số Serial" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            <select value={ncrSev} onChange={(e) => setNcrSev(e.target.value as "MINOR" | "MAJOR" | "CRITICAL")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-semibold">
              <option value="MINOR">Mức độ: Nhẹ (MINOR)</option>
              <option value="MAJOR">Mức độ: Nặng (MAJOR)</option>
              <option value="CRITICAL">Mức độ: Nghiêm trọng (CRITICAL)</option>
            </select>
            <button type="submit" disabled={submitting} className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white">
              + Mở phiếu NCR
            </button>
            <input required value={ncrDefect} onChange={(e) => setNcrDefect(e.target.value)} placeholder="Mô tả chi tiết lỗi / sự không phù hợp*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-6" />
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã NCR / Nguồn</th>
                  <th className="px-3 py-2">Thiết bị / Lot / SN</th>
                  <th className="px-3 py-2">Mô tả lỗi &amp; CAPA</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Xử lý CAPA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {ncrList.map((n) => (
                  <tr key={n.id}>
                    <td className="px-3 py-2">
                      <div className="font-mono font-semibold">{n.code}</div>
                      <div className="text-[10px] text-[#526071]">{n.sourceType} • {n.severity}</div>
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      <div>{n.sku || "—"}</div>
                      <div className="font-mono text-[10px] text-[#526071]">{[n.lotCode, n.serialNo].filter(Boolean).join(" / ") || "—"}</div>
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      <div className="font-medium text-[#121826]">{n.defectDescription}</div>
                      {n.rootCause && <div className="text-[10px] text-[#526071]"><strong>Root Cause:</strong> {n.rootCause}</div>}
                      {n.correctiveAction && <div className="text-[10px] text-[#3e5629]"><strong>CAPA:</strong> {n.correctiveAction}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${n.status === "VERIFIED_CLOSED" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-700"}`}>
                        {n.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {n.status !== "VERIFIED_CLOSED" && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNcr(n);
                            setCapaDisp(n.disposition === "PENDING" ? "REWORK" : n.disposition);
                            setCapaRoot(n.rootCause ?? "");
                            setCapaCorr(n.correctiveAction ?? "");
                            setCapaPrev(n.preventiveAction ?? "");
                            setCapaEff(n.effectivenessCheck ?? "");
                          }}
                          className="rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Xử lý CAPA
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {editingNcr && (
            <div className="space-y-2.5 rounded-xl border-2 border-[#3e5629] bg-white p-4">
              <div className="flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Xử lý CAPA khép kín — {editingNcr.code}: {editingNcr.defectDescription}
                </span>
                <button type="button" onClick={() => setEditingNcr(null)} className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]">
                  Đóng
                </button>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Hướng xử lý sản phẩm không phù hợp (Disposition)</label>
                  <select value={capaDisp} onChange={(e) => setCapaDisp(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                    <option value="REWORK">Sửa chữa / Lắp lại (REWORK)</option>
                    <option value="RETURN_SUPPLIER">Trả Nhà cung cấp (RETURN_SUPPLIER)</option>
                    <option value="SCRAP">Hủy bỏ / Cách ly vĩnh viễn (SCRAP)</option>
                    <option value="CONCESSION">Chấp nhận có điều kiện (CONCESSION)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Phân tích Nguyên nhân gốc rễ (5-Why / Root Cause)*</label>
                  <input value={capaRoot} onChange={(e) => setCapaRoot(e.target.value)} placeholder="Nguyên nhân gốc rễ..." className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Hành động Khắc phục (Corrective Action)*</label>
                  <textarea rows={2} value={capaCorr} onChange={(e) => setCapaCorr(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Hành động Phòng ngừa (Preventive Action)</label>
                  <textarea rows={2} value={capaPrev} onChange={(e) => setCapaPrev(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Xác minh Hiệu lực CAPA (Effectiveness Verification — Bắt buộc trước khi đóng)*</label>
                  <input value={capaEff} onChange={(e) => setCapaEff(e.target.value)} placeholder="VD: Đã kiểm tra lại 5 máy tiếp theo đạt 100%, không tái diễn..." className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    await apiReq(
                      "/api/qms/ncr-capa",
                      "PATCH",
                      {
                        id: editingNcr.id,
                        version: editingNcr.version,
                        action: "update_capa",
                        disposition: capaDisp,
                        rootCause: capaRoot,
                        correctiveAction: capaCorr,
                        preventiveAction: capaPrev,
                        effectivenessCheck: capaEff,
                      },
                      `Đã lưu tiến độ CAPA cho ${editingNcr.code}.`
                    );
                    setEditingNcr(null);
                  }}
                  className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs font-semibold"
                >
                  Lưu CAPA
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    await apiReq(
                      "/api/qms/ncr-capa",
                      "PATCH",
                      {
                        id: editingNcr.id,
                        version: editingNcr.version,
                        action: "verify_close",
                        disposition: capaDisp,
                        rootCause: capaRoot,
                        correctiveAction: capaCorr,
                        preventiveAction: capaPrev,
                        effectivenessCheck: capaEff,
                      },
                      `Đã xác minh hiệu lực và đóng kín ${editingNcr.code}.`
                    );
                    setEditingNcr(null);
                  }}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white"
                >
                  Xác minh hiệu lực &amp; Đóng NCR
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. CONTROLLED QMS DOCUMENTS (ISO 13485 Clause 4.2.4) */}
      {mode === "qms_docs" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiReq(
                "/api/qms/documents",
                "POST",
                {
                  docCode,
                  docType,
                  title: docTitle,
                  revision: docRev,
                  productId: docProdId || null,
                },
                `Đã ban hành dự thảo tài liệu ${docCode} (${docRev}).`
              );
              setDocCode("");
              setDocTitle("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <input required value={docCode} onChange={(e) => setDocCode(e.target.value)} placeholder="Mã TL (VD: SOP-QC-02)*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            <select value={docType} onChange={(e) => setDocType(e.target.value as "SOP" | "WI" | "DMR" | "TCCS" | "FORM" | "RISK_ISO14971")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="SOP">SOP — Quy trình chuẩn</option>
              <option value="WI">WI — Hướng dẫn công việc</option>
              <option value="DMR">DMR — Hồ sơ tổng thể SX</option>
              <option value="TCCS">TCCS — Tiêu chuẩn cơ sở</option>
              <option value="RISK_ISO14971">ISO 14971 — Quản lý rủi ro</option>
              <option value="FORM">FORM — Biểu mẫu kiểm soát</option>
            </select>
            <input required value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Tên tài liệu kiểm soát*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2" />
            <input value={docRev} onChange={(e) => setDocRev(e.target.value)} placeholder="Rev 1.0" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              + Đăng ký TL
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã / Phiên bản</th>
                  <th className="px-3 py-2">Tên tài liệu kiểm soát</th>
                  <th className="px-3 py-2">Hiệu lực</th>
                  <th className="px-3 py-2">Tệp PDF kiểm soát</th>
                  <th className="px-3 py-2 text-right">Kiểm soát ban hành</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {docList.map((d) => (
                  <tr key={d.id}>
                    <td className="px-3 py-2">
                      <div className="font-mono font-semibold text-[#3e5629]">{d.docCode}</div>
                      <div className="text-[10px] text-[#526071]">{d.docType} • {d.revision}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{d.title}</div>
                      {d.sku && <div className="text-[10px] text-[#526071]">Thiết bị: {d.sku}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          d.status === "EFFECTIVE"
                            ? "bg-emerald-100 text-emerald-800"
                            : d.status === "OBSOLETE"
                              ? "bg-slate-200 text-slate-600 line-through"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {d.status}
                      </span>
                      {d.effectiveDate && <div className="font-mono text-[10px] text-[#526071]">{d.effectiveDate}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {d.files.map((f) => (
                          <a key={f.id} href={`/api/files/${f.id}/download`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded border border-[#dce3d5] px-1.5 py-0.5 text-[10px] text-blue-700 underline">
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629]">
                          <Upload className="h-3 w-3" /> {uploadingId === d.id ? "..." : "PDF"}
                          <input type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile("QMS_DOC", d.id, f); e.target.value = ""; }} />
                        </label>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1">
                        {d.status === "DRAFT" && (
                          <button
                            type="button"
                            onClick={() =>
                              void apiReq(
                                "/api/qms/documents",
                                "PATCH",
                                { id: d.id, version: d.version, action: "approve_effective" },
                                `Đã phê duyệt ban hành hiệu lực ${d.docCode} (${d.revision}).`
                              )
                            }
                            className="rounded bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold text-white"
                          >
                            Phê duyệt hiệu lực
                          </button>
                        )}
                        {d.status === "EFFECTIVE" && (
                          <button
                            type="button"
                            onClick={() =>
                              void apiReq(
                                "/api/qms/documents",
                                "PATCH",
                                { id: d.id, version: d.version, action: "mark_obsolete" },
                                `Đã chuyển ${d.docCode} (${d.revision}) sang Hết hiệu lực (OBSOLETE).`
                              )
                            }
                            className="rounded border border-slate-300 px-2 py-0.5 text-[10px] text-slate-600"
                          >
                            Thu hồi / Hết HL
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. 1-CLICK END-TO-END TRACEABILITY (ISO 13485 Clause 7.5.9 / NĐ 98 Recall) */}
      {mode === "traceability" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-[#dce3d5] bg-[#f8faf6] px-3 py-2 text-xs text-[#3e5629]">
            <strong>ISO 13485 Điều khoản 7.5.9 &amp; NĐ 98 (Truy xuất nguồn gốc 1 chạm):</strong> Nhập
            bất kỳ <strong>Số Lot</strong> (VD: <code>LOT-2612-0001</code>) hoặc{" "}
            <strong>Số Serial</strong> để truy xuất toàn bộ vòng đời thiết bị từ IQC → Lắp ráp DHR →
            QC &amp; Số đo → CO/CQ/COA → Giao hàng KH → Sự cố / NCR.
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              const res = await fetch(`/api/qms/traceability?q=${encodeURIComponent(traceQuery)}`);
              const data = await res.json();
              if (!res.ok) {
                setError(data.error ?? "Không thể truy xuất.");
                return;
              }
              setTraceData(data);
            }}
            className="flex gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <input
              required
              value={traceQuery}
              onChange={(e) => setTraceQuery(e.target.value)}
              placeholder="Nhập Số Lot (VD: LOT-2612-0001) hoặc Số Serial máy..."
              className="flex-1 rounded-md border border-[#dce3d5] px-3 py-1.5 font-mono text-xs uppercase"
            />
            <button type="submit" className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white">
              <Search className="h-3.5 w-3.5" /> Truy xuất toàn chuỗi
            </button>
          </form>

          {traceData && (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5 text-xs space-y-1.5">
                <div className="font-bold text-[#3e5629]">1. Lệnh Sản Xuất &amp; Hồ sơ DHR ({traceData.productionOrders.length})</div>
                {traceData.productionOrders.length === 0 ? (
                  <div className="text-[#526071]">Không có dữ liệu LSX.</div>
                ) : (
                  traceData.productionOrders.map((l) => (
                    <div key={l.id} className="rounded bg-[#f8faf6] p-2">
                      <div className="font-mono font-bold">{l.code} • Lot {l.autoLotCode} ({l.stageStatus})</div>
                      <div>{l.sku} — {l.productName}</div>
                      {l.serialNumbers?.length > 0 && <div className="font-mono text-[10px]">SN: {l.serialNumbers.join(", ")}</div>}
                      {l.dhrStages.map((st, idx) => (
                        <div key={idx} className="text-[10px] text-[#526071]">
                          • {st.stageCode}: {st.status} {st.technicianName ? `(${st.technicianName})` : ""} {st.componentLotTrace ? `| Linh kiện: ${st.componentLotTrace}` : ""}
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>

              <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5 text-xs space-y-1.5">
                <div className="font-bold text-[#3e5629]">2. Kết quả Kiểm định QC &amp; Chứng chỉ CO/CQ/COA ({traceData.qcRecords.length} QC / {traceData.certificates.length} Cert)</div>
                {traceData.qcRecords.map((q) => (
                  <div key={q.id} className="rounded bg-[#f8faf6] p-2">
                    <div className="font-mono font-bold">{q.code} — {q.overallResult} (HW:{q.hwStatus}/SW:{q.swStatus}/Perf:{q.perfStatus})</div>
                    {q.measurements.map((m, idx) => (
                      <div key={idx} className="text-[10px] text-[#526071]">
                        • {m.parameterName}: <strong>{m.measuredValue}</strong> ({m.specDisplay}) → {m.result}
                      </div>
                    ))}
                  </div>
                ))}
                {traceData.certificates.map((c) => (
                  <div key={c.id} className="rounded border border-emerald-200 bg-emerald-50 p-1.5 font-mono text-[11px]">
                    [{c.certType}] {c.code} • Lot {c.lotCode} • SN {c.serialNo || "N/A"} ({c.manufactureDate})
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5 text-xs space-y-1.5">
                <div className="font-bold text-[#3e5629]">3. Xuất kho Giao Khách hàng (PGH / SO) ({traceData.deliveries.length})</div>
                {traceData.deliveries.length === 0 ? (
                  <div className="text-[#526071]">Chưa có phiếu giao hàng cho Lot/Serial này.</div>
                ) : (
                  traceData.deliveries.map((d, i) => (
                    <div key={i} className="rounded bg-[#f8faf6] p-2 text-[11px]">
                      <strong>{d.pgCode}</strong> ({d.deliveryDate}) • {d.soCode || "Nội bộ"} •{" "}
                      {d.customerName || "Kho nội bộ"} • SL: {Number(d.quantity)}
                    </div>
                  ))
                )}
              </div>

              <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5 text-xs space-y-1.5">
                <div className="font-bold text-[#3e5629]">4. IQC, Sự cố Hiện trường (APP) &amp; NCR/CAPA ({traceData.iqcInspections.length + traceData.appTickets.length + traceData.ncrCapa.length})</div>
                {traceData.iqcInspections.map((x) => (
                  <div key={x.id} className="rounded bg-[#f8faf6] p-1.5 text-[11px]">[IQC] {x.code} • {x.sku} • {x.decision}</div>
                ))}
                {traceData.appTickets.map((t) => (
                  <div key={t.id} className="rounded bg-blue-50 p-1.5 text-[11px]">[APP] {t.code} ({t.ticketType}) • {t.partnerName} • Bước {t.currentStep}/6</div>
                ))}
                {traceData.ncrCapa.map((n) => (
                  <div key={n.id} className="rounded bg-red-50 p-1.5 text-[11px] text-red-800">[NCR] {n.code} ({n.severity}) • {n.defectDescription} • {n.status}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
