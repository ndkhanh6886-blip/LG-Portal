"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson } from "@/lib/client/api";
import {
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Upload,
  FileText,
  Undo2,
} from "lucide-react";

interface PartnerOpt {
  id: string;
  code: string;
  name: string;
}

interface ProductOpt {
  id: string;
  sku: string;
  name: string;
  itemGroup: string;
}

interface RdOpt {
  id: string;
  code: string;
  title: string;
}

interface StepFile {
  id: string;
  originalName: string;
  sizeBytes: number;
}

interface TicketStep {
  id: string;
  stepNo: number;
  stepName: string;
  ownerRole: string;
  status: string;
  reviewDecision: string;
  summary: string | null;
  files: StepFile[];
}

interface StepDef {
  stepNo: number;
  stepName: string;
  ownerRole: string;
  requiresFile: boolean;
  deliverableHint: string;
}

interface TicketRow {
  id: string;
  code: string;
  ticketType: string;
  partnerName: string;
  demoProductSku: string | null;
  demoProductName?: string | null;
  deviceSerialNo: string | null;
  demoReturnDueDate: string | null;
  currentStep: number;
  status: string;
  reportSummary: string | null;
  version: number;
  steps: TicketStep[];
}

interface FeasibilityRow {
  id: string;
  rdCode: string;
  rdTitle: string;
  recommendation: string;
  technicalNotes: string | null;
  clinicalLabNotes?: string | null;
  marketDemand?: string | null;
  competitorAnalysis?: string | null;
  targetPriceVnd?: string | null;
  files?: Array<{ id: string; originalName: string; sizeBytes: number }>;
}

export function ApplicationModule() {
  const [subTab, setSubTab] = useState<"demo" | "incident" | "feasibility">("demo");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [customers, setCustomers] = useState<PartnerOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [rdProjects, setRdProjects] = useState<RdOpt[]>([]);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [demoDefs, setDemoDefs] = useState<StepDef[]>([]);
  const [incidentDefs, setIncidentDefs] = useState<StepDef[]>([]);
  const [installationDefs, setInstallationDefs] = useState<StepDef[]>([]);
  const [feasibilities, setFeasibilities] = useState<FeasibilityRow[]>([]);

  const [selectedTicketId, setSelectedTicketId] = useState("");

  // Create ticket form
  const [serviceType, setServiceType] = useState<"INSTALLATION_TRAINING" | "INCIDENT_6_STEPS">("INSTALLATION_TRAINING");
  const [partnerId, setPartnerId] = useState("");
  const [demoProdId, setDemoProdId] = useState("");
  const [serialNo, setSerialNo] = useState("");
  const [returnDue, setReturnDue] = useState("");
  const [summary, setSummary] = useState("");
  const [detailNote, setDetailNote] = useState("");

  // Stage-gate form
  const [gateNotes, setGateNotes] = useState("");

  // Feasibility form
  const [rdId, setRdId] = useState("");
  const [rec, setRec] = useState<"FEASIBLE" | "NOT_FEASIBLE" | "NEED_INFO">("FEASIBLE");
  const [techNotes, setTechNotes] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [marketDemand, setMarketDemand] = useState("");
  const [competitorNotes, setCompetitorNotes] = useState("");
  const [targetPrice, setTargetPrice] = useState("");
  const [uploadingFeasId, setUploadingFeasId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, pRes, rRes, tRes, fRes] = await Promise.all([
        fetch("/api/catalog/partners?partnerType=CUSTOMER&lookup=1"),
        fetch("/api/catalog/products?lookup=1"),
        fetch("/api/rd/projects"),
        fetch("/api/app/tickets"),
        fetch("/api/app/feasibility"),
      ]);
      const httpWarning = firstHttpError(cRes, pRes, rRes, tRes, fRes);
      const [cData, pData, rData, tData, fData] = await Promise.all([
        safeJson(cRes),
        safeJson(pRes),
        safeJson(rRes),
        safeJson(tRes),
        safeJson(fRes),
      ]);
      if (httpWarning) setError(httpWarning);
      setCustomers(cData.items ?? []);
      setProducts(pData.items ?? []);
      setRdProjects(rData.items ?? []);
      setTickets(tData.items ?? []);
      setDemoDefs(tData.demoStepDefinitions ?? []);
      setIncidentDefs(tData.incidentStepDefinitions ?? []);
      setInstallationDefs(tData.installationStepDefinitions ?? []);
      setFeasibilities(fData.items ?? []);
      if (cData.items?.[0]) setPartnerId((prev) => prev || cData.items[0].id);
      if (rData.items?.[0]) setRdId((prev) => prev || rData.items[0].id);
    } catch {
      setError("Không thể tải dữ liệu Application (APP).");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredTickets = tickets.filter((t) =>
    subTab === "demo"
      ? t.ticketType === "DEMO_6_STEPS"
      : t.ticketType === "INCIDENT_6_STEPS" || t.ticketType === "INSTALLATION_TRAINING"
  );

  const activeTicket =
    filteredTickets.find((t) => t.id === selectedTicketId) ?? filteredTickets[0] ?? null;
  const activeDefs =
    activeTicket?.ticketType === "DEMO_6_STEPS"
      ? demoDefs
      : activeTicket?.ticketType === "INSTALLATION_TRAINING"
        ? installationDefs
        : incidentDefs;
  const nextStepNo = activeTicket ? activeTicket.currentStep + 1 : 1;
  const nextStepRow = activeTicket?.steps.find((s) => s.stepNo === nextStepNo) ?? null;
  const nextStepDef = activeDefs.find((d) => d.stepNo === nextStepNo) ?? null;

  async function handleUploadStepFile(stepId: string, file: File) {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", "APP_TICKET_STEP");
      fd.append("entityId", stepId);
      fd.append("accessScope", "PUBLIC_INTERNAL");
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Lỗi tải lên hồ sơ bằng chứng (HTTP ${res.status}).`);
        return;
      }
      setNotice(`Đã tải lên bằng chứng "${file.name}" an toàn.`);
      await loadAll();
    } catch {
      setError("Lỗi kết nối khi tải lên file.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGateSubmit(decision: "APPROVE" | "REJECT_TO_PREVIOUS") {
    if (!activeTicket || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/app/tickets/${activeTicket.id}/advance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: activeTicket.version,
          decision,
          reportSummary: gateNotes || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Không thể chuyển bước (HTTP ${res.status}).`);
        return;
      }
      setNotice(
        decision === "REJECT_TO_PREVIOUS"
          ? `Đã trả kế hoạch ${activeTicket.code} về bước trước để chỉnh sửa.`
          : `Đã thẩm định và hoàn tất Bước ${nextStepNo}/6 cho ${activeTicket.code}.`
      );
      setGateNotes("");
      await loadAll();
    } catch {
      setError("Mất kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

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
      const data = (await res.json().catch(() => ({}))) as { error?: string; item?: { id: string } };
      if (!res.ok) {
        setError(data.error ?? `Thao tác APP thất bại (HTTP ${res.status}).`);
        return;
      }
      setNotice(okMsg);
      if (data.item?.id) setSelectedTicketId(data.item.id);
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
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["demo", "Demo sản phẩm (Stage-Gate 6 bước)"],
              ["incident", "Xử lý sự cố & Lắp đặt (Stage-Gate 6 bước)"],
              ["feasibility", "Đánh giá tính khả thi R&D (Bước 2)"],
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

      {(subTab === "demo" || subTab === "incident") && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const resolvedType = subTab === "demo" ? "DEMO_6_STEPS" : serviceType;
              const combinedSummaryParts: string[] = [];
              if (resolvedType === "INSTALLATION_TRAINING" && returnDue) {
                combinedSummaryParts.push(`Ngày dự kiến lắp đặt: ${returnDue}`);
              }
              if (summary.trim()) {
                combinedSummaryParts.push(
                  resolvedType === "INCIDENT_6_STEPS"
                    ? `Hiện tượng lỗi: ${summary.trim()}`
                    : resolvedType === "INSTALLATION_TRAINING"
                      ? `Địa điểm / Đào tạo: ${summary.trim()}`
                      : summary.trim()
                );
              }
              if (detailNote.trim()) {
                combinedSummaryParts.push(
                  resolvedType === "INCIDENT_6_STEPS"
                    ? `Yêu cầu KH: ${detailNote.trim()}`
                    : `Yêu cầu mặt bằng / Ghi chú: ${detailNote.trim()}`
                );
              }
              const typeLabel =
                resolvedType === "DEMO_6_STEPS"
                  ? "Demo sản phẩm"
                  : resolvedType === "INSTALLATION_TRAINING"
                    ? "Lắp đặt & Đào tạo vận hành"
                    : "Xử lý sự cố";
              void apiPost(
                "/api/app/tickets",
                {
                  ticketType: resolvedType,
                  partnerId,
                  demoProductId: demoProdId || null,
                  deviceSerialNo: serialNo.trim() || null,
                  demoReturnDueDate: resolvedType === "DEMO_6_STEPS" && returnDue ? returnDue : null,
                  reportSummary: combinedSummaryParts.join(" | ") || null,
                },
                `Đã khởi tạo phiếu ${typeLabel} (Bước 1/6).`
              );
              setSerialNo("");
              setReturnDue("");
              setSummary("");
              setDetailNote("");
            }}
            className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className={`grid gap-2.5 ${subTab === "demo" ? "md:grid-cols-6" : "md:grid-cols-4"}`}>
              {subTab === "incident" && (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                    Loại phiếu dịch vụ*
                  </label>
                  <select
                    value={serviceType}
                    onChange={(e) =>
                      setServiceType(e.target.value as "INSTALLATION_TRAINING" | "INCIDENT_6_STEPS")
                    }
                    className="w-full rounded-md border border-[#3e5629]/50 bg-[#f8faf6] px-2 py-1.5 text-xs font-semibold text-[#3e5629]"
                  >
                    <option value="INSTALLATION_TRAINING">Lắp đặt & Đào tạo (IQ/OQ/PQ)</option>
                    <option value="INCIDENT_6_STEPS">Xử lý Sự cố / Bảo hành</option>
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Khách hàng*
                </label>
                <select
                  value={partnerId}
                  onChange={(e) => setPartnerId(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="">-- Khách hàng --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  {subTab === "demo"
                    ? "Thiết bị Demo"
                    : serviceType === "INSTALLATION_TRAINING"
                      ? "Thiết bị lắp đặt"
                      : "Thiết bị gặp sự cố"}
                </label>
                <select
                  value={demoProdId}
                  onChange={(e) => setDemoProdId(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="">-- Chọn thiết bị --</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Số Serial máy
                </label>
                <input
                  value={serialNo}
                  onChange={(e) => setSerialNo(e.target.value)}
                  placeholder="VD: SN-PCR96-2612-001"
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase"
                />
              </div>

              {subTab === "demo" && (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                      Hạn thu hồi máy Demo
                    </label>
                    <input
                      type="date"
                      value={returnDue}
                      onChange={(e) => setReturnDue(e.target.value)}
                      title="Hạn thu hồi máy Demo"
                      className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                      Yêu cầu KH / Mục tiêu Demo
                    </label>
                    <input
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      placeholder="Nhu cầu chạy mẫu, kỳ vọng kỹ thuật..."
                      className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={submitting || !partnerId}
                      className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Đề xuất Demo (B1)
                    </button>
                  </div>
                </>
              )}
            </div>

            {subTab === "incident" && (
              <div className="grid gap-2.5 md:grid-cols-4">
                {serviceType === "INSTALLATION_TRAINING" ? (
                  <>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                        Ngày lắp đặt dự kiến
                      </label>
                      <input
                        type="date"
                        value={returnDue}
                        onChange={(e) => setReturnDue(e.target.value)}
                        className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                        Phòng Lab / Số người đào tạo
                      </label>
                      <input
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder="VD: Khoa SHPT tầng 3 — đào tạo 4 KTV"
                        className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                        Yêu cầu mặt bằng / Nguồn điện / Ghi chú
                      </label>
                      <input
                        value={detailNote}
                        onChange={(e) => setDetailNote(e.target.value)}
                        placeholder="VD: Nguồn 220V ổn áp, UPS, cần chạy mẫu thử PQ..."
                        className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="md:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                        Hiện tượng lỗi / Mức độ ảnh hưởng
                      </label>
                      <input
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder="VD: Nắp nhiệt không lên 105°C, báo mã lỗi E04..."
                        className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                        Yêu cầu xử lý của khách hàng
                      </label>
                      <input
                        value={detailNote}
                        onChange={(e) => setDetailNote(e.target.value)}
                        placeholder="VD: Khẩn — cần KTV xuống trong 24h..."
                        className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                      />
                    </div>
                  </>
                )}

                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={submitting || !partnerId}
                    className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {serviceType === "INSTALLATION_TRAINING"
                      ? "Đề xuất Lắp đặt (B1)"
                      : "Tiếp nhận Sự cố (B1)"}
                  </button>
                </div>
              </div>
            )}
          </form>

          {/* 2-Column Stage-Gate Workbench (same rigor as R&D ISO 13485) */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-1.5 rounded-xl border border-[#dce3d5] bg-white p-3">
              <div className="text-xs font-bold text-[#3e5629]">
                Danh sách phiếu ({filteredTickets.length})
              </div>
              {filteredTickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setSelectedTicketId(t.id);
                    setGateNotes("");
                  }}
                  className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                    activeTicket?.id === t.id
                      ? "border-[#3e5629] bg-[#f4f7f1]"
                      : "border-[#eef2ea] hover:bg-[#f8faf6]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-[#3e5629]">{t.code}</span>
                      {t.ticketType === "INSTALLATION_TRAINING" && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800">
                          Lắp đặt
                        </span>
                      )}
                      {t.ticketType === "INCIDENT_6_STEPS" && (
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-bold text-red-700">
                          Sự cố
                        </span>
                      )}
                    </div>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold">
                      B{t.currentStep}/6
                    </span>
                  </div>
                  <div className="mt-0.5 font-semibold text-[#121826]">{t.partnerName}</div>
                  <div className="mt-0.5 text-[10px] text-[#526071]">
                    {t.deviceSerialNo ? `SN: ${t.deviceSerialNo}` : ""}
                    {t.demoReturnDueDate ? ` • Thu hồi: ${t.demoReturnDueDate}` : ""}
                  </div>
                </button>
              ))}
            </div>

            <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4 lg:col-span-2">
              {!activeTicket ? (
                <div className="py-8 text-center text-xs text-[#526071]">
                  Chọn một phiếu bên trái để kiểm soát hồ sơ, bằng chứng và phê duyệt từng bước.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ea] pb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#3e5629]">
                        {activeTicket.code}
                      </span>
                      {activeTicket.ticketType === "INSTALLATION_TRAINING" && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                          Lắp đặt & Đào tạo (IQ/OQ/PQ)
                        </span>
                      )}
                      {activeTicket.ticketType === "INCIDENT_6_STEPS" && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                          Xử lý Sự cố / Bảo hành
                        </span>
                      )}
                      <span className="text-sm font-bold">{activeTicket.partnerName}</span>
                    </div>
                    <span className="rounded-full bg-[#f4f7f1] px-2.5 py-0.5 text-[11px] font-semibold text-[#3e5629]">
                      Bước {activeTicket.currentStep}/6 ({activeTicket.status})
                    </span>
                  </div>

                  {/* Ticket Detail Info Strip so switching tickets is immediately visible */}
                  <div className="grid gap-2 rounded-lg border border-[#eef2ea] bg-[#fafcf8] p-3 text-xs sm:grid-cols-3">
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#526071]">Thiết bị</div>
                      <div className="font-medium text-[#121826]">
                        {activeTicket.demoProductSku
                          ? `${activeTicket.demoProductSku}${activeTicket.demoProductName ? ` — ${activeTicket.demoProductName}` : ""}`
                          : "Chưa gắn thiết bị"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#526071]">Số Serial máy</div>
                      <div className="font-mono font-bold text-[#3e5629]">
                        {activeTicket.deviceSerialNo || "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#526071]">
                        {activeTicket.ticketType === "DEMO_6_STEPS" ? "Hạn thu hồi máy Demo" : "Ghi chú / Tóm tắt"}
                      </div>
                      <div className="font-mono text-[#121826]">
                        {activeTicket.ticketType === "DEMO_6_STEPS"
                          ? activeTicket.demoReturnDueDate || "Chưa đặt hạn"
                          : activeTicket.reportSummary || "—"}
                      </div>
                    </div>
                    {activeTicket.ticketType === "DEMO_6_STEPS" && activeTicket.reportSummary && (
                      <div className="sm:col-span-3 border-t border-[#eef2ea] pt-1.5 text-[11px] text-[#526071]">
                        <span className="font-semibold text-[#121826]">Nội dung đề xuất:</span>{" "}
                        {activeTicket.reportSummary}
                      </div>
                    )}
                  </div>

                  {nextStepRow && nextStepDef && (
                    <div className="rounded-xl border border-[#3e5629]/30 bg-[#f8faf6] p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold text-[#3e5629]">
                          Cổng kiểm soát tiếp theo — B{nextStepDef.stepNo}: {nextStepDef.stepName}
                        </div>
                        {nextStepDef.requiresFile && (
                          <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            BẮT BUỘC FILE BIÊN BẢN / BÁO CÁO
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#526071]">{nextStepDef.deliverableHint}</p>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#3e5629] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                          <Upload className="h-3.5 w-3.5" />
                          Tải biên bản / báo cáo / ảnh hiện trường
                          <input
                            type="file"
                            className="hidden"
                            accept=".pdf,.docx,.xlsx,.png,.jpg"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleUploadStepFile(nextStepRow.id, f);
                              e.target.value = "";
                            }}
                          />
                        </label>
                        <span className="text-[11px] text-[#526071]">
                          Đã tải: <strong>{nextStepRow.files.length}</strong> tệp
                        </span>
                        {nextStepRow.files.map((f) => (
                          <a
                            key={f.id}
                            href={`/api/files/${f.id}/download`}
                            className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] text-blue-700 underline"
                          >
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={gateNotes}
                          onChange={(e) => setGateNotes(e.target.value)}
                          placeholder="Nội dung kế hoạch / Biên bản hiện trường / Phản hồi KH / Lý do trả sửa..."
                          className="flex-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs"
                        />
                        {activeTicket.currentStep >= 2 && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleGateSubmit("REJECT_TO_PREVIOUS")}
                            className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                          >
                            <Undo2 className="h-3.5 w-3.5" /> Trả sửa
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleGateSubmit("APPROVE")}
                          className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                        >
                          Xác nhận qua Bước {nextStepNo}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-[#eef2ea] rounded-lg border border-[#eef2ea]">
                    {activeTicket.steps.map((s) => (
                      <div key={s.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-xs">
                        <div>
                          <span
                            className={`mr-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              s.status === "COMPLETED"
                                ? "bg-[#3e5629] text-white"
                                : s.reviewDecision === "REVISION_REQUIRED"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-[#f4f7f1] text-[#526071]"
                            }`}
                          >
                            B{s.stepNo} ({s.ownerRole})
                          </span>
                          <span className="font-semibold">{s.stepName}</span>
                          {s.summary && (
                            <div className="mt-0.5 text-[11px] text-[#526071]">{s.summary}</div>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {s.files.map((f) => (
                            <a
                              key={f.id}
                              href={`/api/files/${f.id}/download`}
                              className="inline-flex items-center gap-1 rounded border border-[#dce3d5] bg-[#f8faf6] px-2 py-0.5 text-[10px] text-blue-700 hover:underline"
                            >
                              <FileText className="h-3 w-3" /> {f.originalName}
                            </a>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === "feasibility" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiPost(
                "/api/app/feasibility",
                {
                  rdProjectId: rdId,
                  recommendation: rec,
                  technicalNotes: techNotes || null,
                  clinicalLabNotes: clinicalNotes || null,
                  marketDemand: marketDemand || null,
                  competitorAnalysis: competitorNotes || null,
                  targetPriceVnd: targetPrice ? Number(targetPrice) : null,
                },
                "Đã lưu phiếu Thẩm định tính khả thi R&D đa tiêu chí (Bước 2 — APP)."
              );
              setTechNotes("");
              setClinicalNotes("");
              setMarketDemand("");
              setCompetitorNotes("");
              setTargetPrice("");
            }}
            className="space-y-2.5 rounded-xl border border-[#dce3d5] bg-white p-4"
          >
            <div className="text-xs font-bold text-[#3e5629]">
              Phiếu Thẩm định Tính khả thi R&amp;D (Bước 2 — Application)
            </div>
            <div className="grid gap-2 md:grid-cols-4">
              <select value={rdId} onChange={(e) => setRdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
                <option value="">-- Chọn đề tài R&amp;D --</option>
                {rdProjects.map((r) => (
                  <option key={r.id} value={r.id}>{r.code} — {r.title}</option>
                ))}
              </select>
              <select value={rec} onChange={(e) => setRec(e.target.value as "FEASIBLE" | "NOT_FEASIBLE" | "NEED_INFO")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-semibold">
                <option value="FEASIBLE">Khả thi (Đạt yêu cầu Lab)</option>
                <option value="NEED_INFO">Cần bổ sung thông tin</option>
                <option value="NOT_FEASIBLE">Không khả thi</option>
              </select>
              <input
                type="number"
                min="0"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                placeholder="Giá bán mục tiêu (VNĐ)"
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="grid gap-2 md:grid-cols-2">
              <textarea
                rows={2}
                value={clinicalNotes}
                onChange={(e) => setClinicalNotes(e.target.value)}
                placeholder="Yêu cầu thực tế phòng Lab / Lâm sàng (công suất, quy trình test mẫu, tiêu chuẩn vận hành)..."
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
              />
              <textarea
                rows={2}
                value={techNotes}
                onChange={(e) => setTechNotes(e.target.value)}
                placeholder="Đánh giá tính khả thi kỹ thuật (cảm biến, cơ khí, phần mềm, rủi ro linh kiện)..."
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
              />
              <textarea
                rows={2}
                value={marketDemand}
                onChange={(e) => setMarketDemand(e.target.value)}
                placeholder="Nhu cầu thị trường / Phân khúc bệnh viện, viện nghiên cứu, quy mô dự kiến..."
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
              />
              <textarea
                rows={2}
                value={competitorNotes}
                onChange={(e) => setCompetitorNotes(e.target.value)}
                placeholder="So sánh đối thủ cạnh tranh (Thermo, Bio-Rad, Eppendorf...) & lợi thế Lộc Giang..."
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="flex justify-end">
              <button type="submit" disabled={submitting || !rdId} className="rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50">
                Lưu Phiếu Thẩm định Khả thi
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Đề tài R&amp;D</th>
                  <th className="px-3 py-2">Khuyến nghị / Giá MT</th>
                  <th className="px-3 py-2">Phân tích Lab, Kỹ thuật &amp; Thị trường</th>
                  <th className="px-3 py-2">Báo cáo đính kèm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {feasibilities.map((f) => (
                  <tr key={f.id}>
                    <td className="px-3 py-2 font-medium">{f.rdCode} — {f.rdTitle}</td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-[#3e5629]">{f.recommendation}</div>
                      {f.targetPriceVnd && Number(f.targetPriceVnd) > 0 && (
                        <div className="font-mono text-[10px] text-[#526071]">
                          MT: {Number(f.targetPriceVnd).toLocaleString("vi-VN")} đ
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 space-y-0.5 text-[11px] text-[#526071]">
                      {f.clinicalLabNotes && <div><strong>Lab:</strong> {f.clinicalLabNotes}</div>}
                      {f.technicalNotes && <div><strong>Kỹ thuật:</strong> {f.technicalNotes}</div>}
                      {f.marketDemand && <div><strong>Thị trường:</strong> {f.marketDemand}</div>}
                      {f.competitorAnalysis && <div><strong>Đối thủ:</strong> {f.competitorAnalysis}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {(f.files ?? []).map((file) => (
                          <a
                            key={file.id}
                            href={`/api/files/${file.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#dce3d5] bg-[#f8faf6] px-1.5 py-0.5 text-[10px] text-blue-700 hover:underline"
                          >
                            <FileText className="h-3 w-3" /> {file.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                          <Upload className="h-3 w-3" />
                          {uploadingFeasId === f.id ? "..." : "Tải BC"}
                          <input
                            type="file"
                            className="hidden"
                            disabled={uploadingFeasId === f.id}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              setUploadingFeasId(f.id);
                              try {
                                const fd = new FormData();
                                fd.append("file", file);
                                fd.append("entityType", "APP_FEASIBILITY");
                                fd.append("entityId", f.id);
                                const res = await fetch("/api/files/upload", { method: "POST", body: fd });
                                if (res.ok) {
                                  setNotice(`Đã đính kèm báo cáo "${file.name}".`);
                                  await loadAll();
                                } else {
                                  setError("Tải báo cáo thẩm định thất bại.");
                                }
                              } finally {
                                setUploadingFeasId(null);
                              }
                            }}
                          />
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
    </div>
  );
}
