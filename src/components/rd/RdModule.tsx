"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react";

interface RdStep {
  stepNo: number;
  stepName: string;
  ownerRole: string;
  status: string;
}

interface RdProjectRow {
  id: string;
  code: string;
  title: string;
  currentStep: number;
  status: string;
  version: number;
  steps: RdStep[];
}

export function RdModule() {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [projects, setProjects] = useState<RdProjectRow[]>([]);
  const [title, setTitle] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/rd/projects");
      const data = (await res.json()) as { items?: RdProjectRow[] };
      setProjects(data.items ?? []);
    } catch {
      setError("Không thể tải danh sách đề tài R&D.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function apiCall(url: string, payload: unknown, okMsg: string) {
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
          Quy trình Đề xuất – Nghiên cứu Sản phẩm (10 bước liên thông KD → APP → RD → Quản lý → Cung ứng)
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
          void apiCall("/api/rd/projects", { title }, "Đã tạo đề tài nghiên cứu R&D (Bước 1/10).");
          setTitle("");
        }}
        className="flex gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5"
      >
        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Tên đề tài nghiên cứu thiết bị Lab / Y tế mới..."
          className="flex-1 rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs"
        />
        <button type="submit" disabled={submitting} className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
          <Plus className="h-3.5 w-3.5" /> Đề xuất R&amp;D
        </button>
      </form>

      <div className="space-y-3">
        {projects.map((p) => {
          const nextStep = p.steps.find((s) => s.stepNo === p.currentStep + 1);
          return (
            <div key={p.id} className="rounded-xl border border-[#dce3d5] bg-white p-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono text-xs font-bold text-[#3e5629]">{p.code}</span>{" "}
                  <span className="text-sm font-semibold">{p.title}</span>
                  <span className="ml-2 rounded bg-[#f4f7f1] px-2 py-0.5 text-[11px] font-medium text-[#3e5629]">
                    Bước {p.currentStep}/10 ({p.status})
                  </span>
                </div>
                {nextStep && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void apiCall(
                        `/api/rd/projects/${p.id}/advance`,
                        { version: p.version },
                        `Đã hoàn tất Bước ${nextStep.stepNo}: ${nextStep.stepName}`
                      )
                    }
                    className="rounded-md bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white hover:bg-[#2f431f]"
                  >
                    Hoàn tất Bước {nextStep.stepNo}: {nextStep.stepName}
                  </button>
                )}
              </div>
              <div className="mt-3 grid grid-cols-5 gap-1.5 md:grid-cols-10">
                {p.steps.map((s) => (
                  <div
                    key={s.stepNo}
                    title={`${s.stepNo}. ${s.stepName} (${s.ownerRole})`}
                    className={`rounded px-1.5 py-1 text-center text-[10px] font-medium ${
                      s.status === "COMPLETED"
                        ? "bg-[#3e5629] text-white"
                        : "bg-[#f4f7f1] text-[#526071]"
                    }`}
                  >
                    B{s.stepNo}: {s.ownerRole}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
