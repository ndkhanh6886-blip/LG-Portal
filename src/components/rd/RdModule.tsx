"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson } from "@/lib/client/api";
import { EMPTY_FILTERS, ReportFilterBar, filterQuery, type ReportFilters } from "@/components/shared/ReportFilterBar";
import {
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Upload,
  FileText,
  Undo2,
  ShieldCheck,
} from "lucide-react";

interface StepFile {
  id: string;
  originalName: string;
  sizeBytes: number;
}

interface RdStep {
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

interface ProductOpt {
  id: string;
  sku: string;
  name: string;
}

interface RdProjectRow {
  id: string;
  code: string;
  title: string;
  targetProductId: string | null;
  targetSku: string | null;
  currentStep: number;
  status: string;
  transferStatus: string;
  transferChecklistJson: {
    bomFinalized?: boolean;
    sopAssemblyReady?: boolean;
    qcSpecReady?: boolean;
    legalDossierReady?: boolean;
    salesAppReady?: boolean;
  };
  version: number;
  steps: RdStep[];
}

export function RdModule() {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rptFilters, setRptFilters] = useState<ReportFilters>(EMPTY_FILTERS);
  const [notice, setNotice] = useState<string | null>(null);

  const [projects, setProjects] = useState<RdProjectRow[]>([]);
  const [stepDefs, setStepDefs] = useState<StepDef[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [selectedProjId, setSelectedProjId] = useState<string>("");

  // Create new project
  const [title, setTitle] = useState("");
  const [initNotes, setInitNotes] = useState("");

  // Stage-gate submission form
  const [gateSummary, setGateSummary] = useState("");
  const [transferProdId, setTransferProdId] = useState("");
  const [checklist, setChecklist] = useState({
    bomFinalized: false,
    sopAssemblyReady: false,
    qcSpecReady: false,
    legalDossierReady: false,
    salesAppReady: false,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, pRes] = await Promise.all([
        fetch(`/api/rd/projects?${filterQuery(rptFilters)}`),
        fetch("/api/catalog/products?lookup=1"),
      ]);
      const httpWarning = firstHttpError(rRes, pRes);
      const [rData, pData] = await Promise.all([safeJson(rRes), safeJson(pRes)]);
      if (httpWarning) setError(httpWarning);
      const items = (rData.items ?? []) as RdProjectRow[];
      setProjects(items);
      setStepDefs(rData.stepDefinitions ?? []);
      setProducts(pData.items ?? []);
      if (items[0]) {
        setSelectedProjId((prev) => prev || items[0]!.id);
      }
      if (pData.items?.[0]) {
        setTransferProdId((prev) => prev || pData.items[0].id);
      }
    } catch {
      setError("Không thể tải dữ liệu R&D.");
    } finally {
      setLoading(false);
    }
  }, [rptFilters]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeProject = projects.find((p) => p.id === selectedProjId) ?? projects[0] ?? null;
  const nextStepNo = activeProject ? activeProject.currentStep + 1 : 1;
  const nextStepRow = activeProject?.steps.find((s) => s.stepNo === nextStepNo) ?? null;
  const nextStepDef = stepDefs.find((d) => d.stepNo === nextStepNo) ?? null;

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/rd/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, notes: initNotes }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; item?: { id: string } };
      if (!res.ok) {
        setError(data.error ?? `Lỗi tạo đề tài (HTTP ${res.status}).`);
        return;
      }
      setNotice("Đã khởi tạo Đề tài R&D theo chuẩn ISO 13485 (Bước 1/10 — User Needs).");
      setTitle("");
      setInitNotes("");
      if (data.item?.id) setSelectedProjId(data.item.id);
      await loadAll();
    } catch {
      setError("Mất kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadDhfFile(stepId: string, file: File) {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", "RD_PROJECT_STEP");
      fd.append("entityId", stepId);
      fd.append("accessScope", "PUBLIC_INTERNAL");
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Lỗi tải lên hồ sơ DHF (HTTP ${res.status}).`);
        return;
      }
      setNotice(`Đã tải lên hồ sơ DHF "${file.name}" an toàn (tên mã hóa ngoài webroot).`);
      await loadAll();
    } catch {
      setError("Lỗi kết nối khi tải lên hồ sơ DHF.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGateAction(decision: "APPROVE" | "REJECT_TO_PREVIOUS") {
    if (!activeProject || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/rd/projects/${activeProject.id}/advance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: activeProject.version,
          decision,
          summary: gateSummary || undefined,
          targetProductId: nextStepNo === 10 ? transferProdId : undefined,
          transferChecklist: nextStepNo === 10 ? checklist : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Không thể qua cổng kiểm soát (HTTP ${res.status}).`);
        return;
      }
      setNotice(
        decision === "REJECT_TO_PREVIOUS"
          ? "Đã trả hồ sơ lùi 1 bước để bộ phận chỉnh sửa (đã ghi nhật ký kiểm toán)."
          : nextStepNo === 10
            ? "Đã phê duyệt Chuyển giao R&D → Sản xuất, QC, Pháp chế & Kinh doanh (TRANSFERRED)!"
            : `Đã thẩm định và hoàn tất Bước ${nextStepNo}/10.`
      );
      setGateSummary("");
      await loadAll();
    } catch {
      setError("Mất kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#dce3d5] bg-white px-3 py-2">
        <span className="text-xs font-semibold text-[#3e5629]">Đề tài R&D (lọc theo ngày lập)</span>
        <ReportFilterBar
          value={rptFilters}
          onChange={setRptFilters}
          excelHref={`/api/rd/projects?${filterQuery(rptFilters)}`}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="text-xs font-semibold text-[#3e5629]">
          R&amp;D Stage-Gate Control (ISO 13485:7.3) • Hồ sơ DHF bắt buộc từng giai đoạn • Phê duyệt
          Chuyển giao Sản xuất &amp; Kinh doanh (DMR)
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

      {/* New R&D Proposal */}
      <form
        onSubmit={handleCreateProject}
        className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
      >
        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Tên đề tài nghiên cứu thiết bị Lab / Y tế mới*"
          className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs md:col-span-2"
        />
        <input
          value={initNotes}
          onChange={(e) => setInitNotes(e.target.value)}
          placeholder="User Needs: ứng dụng, dải thông số, mục tiêu thị trường..."
          className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs md:col-span-3"
        />
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white"
        >
          <Plus className="h-3.5 w-3.5" /> Đề xuất R&amp;D
        </button>
      </form>

      {/* Split Workbench: Left Project List + Right ISO 13485 DHF & Stage-Gate Detail */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-2 rounded-xl border border-[#dce3d5] bg-white p-3">
          <div className="text-xs font-bold text-[#3e5629]">
            Danh sách đề tài ({projects.length})
          </div>
          <div className="space-y-1.5">
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedProjId(p.id)}
                className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                  activeProject?.id === p.id
                    ? "border-[#3e5629] bg-[#f4f7f1]"
                    : "border-[#eef2ea] hover:bg-[#f8faf6]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#3e5629]">{p.code}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#526071]">
                    B{p.currentStep}/10
                  </span>
                </div>
                <div className="mt-1 font-semibold text-[#121826]">{p.title}</div>
                {p.transferStatus === "TRANSFERRED" && (
                  <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                    <ShieldCheck className="h-3 w-3" /> Đã chuyển giao SX &amp; KD ({p.targetSku})
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Right Stage-Gate & DHF Panel */}
        <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4 lg:col-span-2">
          {!activeProject ? (
            <div className="py-8 text-center text-xs text-[#526071]">
              Chọn một đề tài R&amp;D bên trái để xem Hồ sơ DHF và thẩm định từng cổng giai đoạn.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ea] pb-2">
                <div>
                  <span className="font-mono text-xs font-bold text-[#3e5629]">
                    {activeProject.code}
                  </span>{" "}
                  <span className="text-sm font-bold">{activeProject.title}</span>
                </div>
                <span className="rounded-full bg-[#f4f7f1] px-2.5 py-0.5 text-[11px] font-semibold text-[#3e5629]">
                  Giai đoạn hiện tại: Bước {activeProject.currentStep}/10 ({activeProject.status})
                </span>
              </div>

              {/* Active Next Stage-Gate Control Box */}
              {nextStepRow && nextStepDef && (
                <div className="rounded-xl border border-[#3e5629]/30 bg-[#f8faf6] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#3e5629]">
                      Cổng kiểm soát tiếp theo — Bước {nextStepDef.stepNo}: {nextStepDef.stepName} (
                      {nextStepDef.ownerRole})
                    </div>
                    {nextStepDef.requiresFile && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                        BẮT BUỘC HỒ SƠ DHF ĐÍNH KÈM
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#526071]">{nextStepDef.deliverableHint}</p>

                  {/* Upload DHF Evidence File for this Step */}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#3e5629] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                      <Upload className="h-3.5 w-3.5" />
                      Tải hồ sơ DHF (PDF/DOCX/XLSX/PNG)
                      <input
                        type="file"
                        className="hidden"
                        accept=".pdf,.docx,.xlsx,.png,.jpg"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadDhfFile(nextStepRow.id, f);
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
                        className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] font-medium text-blue-700 underline"
                      >
                        <FileText className="h-3 w-3" /> {f.originalName}
                      </a>
                    ))}
                  </div>

                  {/* Step 10: Mandatory 5-Item Design Transfer DMR Checklist */}
                  {nextStepNo === 10 && (
                    <div className="space-y-2 rounded-lg border border-emerald-200 bg-white p-3 text-xs">
                      <div className="font-bold text-emerald-900">
                        Hội đồng Chuyển giao Thiết kế (Design Transfer DMR → Sản xuất &amp; Kinh
                        doanh)
                      </div>
                      <select
                        value={transferProdId}
                        onChange={(e) => setTransferProdId(e.target.value)}
                        className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                      >
                        <option value="">-- Liên kết Mã sản phẩm thương mại sau R&amp;D --</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.sku} — {p.name}
                          </option>
                        ))}
                      </select>
                      {(
                        [
                          ["bomFinalized", "1. Đã chốt BOM sản xuất chính thức (Lắp ráp & Cung ứng)"],
                          ["sopAssemblyReady", "2. Đã bàn giao SOP Lắp ráp & Bản vẽ chế tạo"],
                          ["qcSpecReady", "3. Đã bàn giao Tiêu chuẩn kiểm định QC (HW / SW / Perf)"],
                          ["legalDossierReady", "4. Đã bàn giao Hồ sơ kỹ thuật lưu hành TBYT (Pháp chế)"],
                          ["salesAppReady", "5. Đã bàn giao Catalogue, HDSD & đào tạo (Kinh doanh & APP)"],
                        ] as const
                      ).map(([k, label]) => (
                        <label key={k} className="flex items-center gap-2 text-[11px]">
                          <input
                            type="checkbox"
                            checked={checklist[k]}
                            onChange={(e) =>
                              setChecklist((prev) => ({ ...prev, [k]: e.target.checked }))
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={gateSummary}
                      onChange={(e) => setGateSummary(e.target.value)}
                      placeholder="Biên bản đánh giá / Kết luận kỹ thuật / Lý do trả sửa..."
                      className="flex-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs"
                    />
                    {activeProject.currentStep >= 2 && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleGateAction("REJECT_TO_PREVIOUS")}
                        className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        <Undo2 className="h-3.5 w-3.5" /> Trả sửa B{activeProject.currentStep}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleGateAction("APPROVE")}
                      className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                    >
                      {nextStepNo === 10
                        ? "Phê duyệt Chuyển giao (DMR)"
                        : `Xác nhận qua Bước ${nextStepNo}`}
                    </button>
                  </div>
                </div>
              )}

              {/* Full 10-Step DHF Timeline & Uploaded Files */}
              <div className="divide-y divide-[#eef2ea] rounded-lg border border-[#eef2ea]">
                {activeProject.steps.map((s) => (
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
  );
}
