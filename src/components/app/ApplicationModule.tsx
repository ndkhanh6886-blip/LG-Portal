"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react";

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

interface TicketRow {
  id: string;
  code: string;
  ticketType: string;
  partnerName: string;
  demoProductSku: string | null;
  deviceSerialNo: string | null;
  demoReturnDueDate: string | null;
  currentStep: number;
  status: string;
  reportSummary: string | null;
  version: number;
}

interface FeasibilityRow {
  id: string;
  rdCode: string;
  rdTitle: string;
  recommendation: string;
  technicalNotes: string | null;
}

const STEP_LABELS_DEMO: Record<number, string> = {
  1: "B1: Đề xuất (KD)",
  2: "B2: Lập kế hoạch (APP)",
  3: "B3: Duyệt kế hoạch (Quản lý)",
  4: "B4: Tiến hành Demo (APP)",
  5: "B5: Báo cáo sau Demo (APP)",
  6: "B6: Chăm sóc KH (KD)",
};

const STEP_LABELS_INCIDENT: Record<number, string> = {
  1: "B1: Tiếp nhận sự cố (KD)",
  2: "B2: Lập kế hoạch (APP)",
  3: "B3: Duyệt kế hoạch (Quản lý)",
  4: "B4: Tiến hành xử lý (APP)",
  5: "B5: Báo cáo kết quả (APP)",
  6: "B6: Chăm sóc KH (KD)",
};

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
  const [feasibilities, setFeasibilities] = useState<FeasibilityRow[]>([]);

  const [partnerId, setPartnerId] = useState("");
  const [demoProdId, setDemoProdId] = useState("");
  const [serialNo, setSerialNo] = useState("");
  const [returnDue, setReturnDue] = useState("");
  const [summary, setSummary] = useState("");

  const [rdId, setRdId] = useState("");
  const [rec, setRec] = useState<"FEASIBLE" | "NOT_FEASIBLE" | "NEED_INFO">("FEASIBLE");
  const [techNotes, setTechNotes] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, pRes, rRes, tRes, fRes] = await Promise.all([
        fetch("/api/catalog/partners?partnerType=CUSTOMER&pageSize=100"),
        fetch("/api/catalog/products?pageSize=100"),
        fetch("/api/rd/projects"),
        fetch("/api/app/tickets"),
        fetch("/api/app/feasibility"),
      ]);
      const [cData, pData, rData, tData, fData] = await Promise.all([
        cRes.json(),
        pRes.json(),
        rRes.ok ? rRes.json() : { items: [] },
        tRes.json(),
        fRes.json(),
      ]);
      setCustomers(cData.items ?? []);
      setProducts(pData.items ?? []);
      setRdProjects(rData.items ?? []);
      setTickets(tData.items ?? []);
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
        setError(data.error ?? `Thao tác APP thất bại (HTTP ${res.status}).`);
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

  const filteredTickets = tickets.filter((t) =>
    subTab === "demo"
      ? t.ticketType === "DEMO_6_STEPS"
      : t.ticketType === "INCIDENT_6_STEPS" || t.ticketType === "INSTALLATION_TRAINING"
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["demo", "Quy trình Demo sản phẩm (6 bước)"],
              ["incident", "Xử lý sự cố & Lắp đặt (6 bước / Serial)"],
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
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiPost(
                "/api/app/tickets",
                {
                  ticketType: subTab === "demo" ? "DEMO_6_STEPS" : "INCIDENT_6_STEPS",
                  partnerId,
                  demoProductId: demoProdId || null,
                  deviceSerialNo: serialNo || null,
                  demoReturnDueDate: subTab === "demo" && returnDue ? returnDue : null,
                  reportSummary: summary || null,
                },
                `Đã tạo phiếu ${subTab === "demo" ? "Demo sản phẩm" : "Xử lý sự cố"} (Bước 1/6).`
              );
              setSerialNo("");
              setSummary("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Khách hàng --</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
              ))}
            </select>
            <select value={demoProdId} onChange={(e) => setDemoProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Thiết bị (nếu có) --</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
              ))}
            </select>
            <input value={serialNo} onChange={(e) => setSerialNo(e.target.value)} placeholder="Số Serial máy" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            {subTab === "demo" ? (
              <input type="date" value={returnDue} onChange={(e) => setReturnDue(e.target.value)} title="Hạn thu hồi máy Demo" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            ) : (
              <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Mô tả sự cố..." className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            )}
            <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Ghi chú kế hoạch..." className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !partnerId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Đề xuất (B1)
            </button>
          </form>

          <div className="space-y-2.5">
            {filteredTickets.map((t) => {
              const stepMap = t.ticketType === "DEMO_6_STEPS" ? STEP_LABELS_DEMO : STEP_LABELS_INCIDENT;
              const nextStepNo = t.currentStep + 1;
              return (
                <div key={t.id} className="rounded-xl border border-[#dce3d5] bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-mono font-bold text-[#3e5629]">{t.code}</span> —{" "}
                      <span className="font-semibold">{t.partnerName}</span>
                      {t.deviceSerialNo && <span className="ml-2 font-mono text-[11px] text-[#526071]">SN: {t.deviceSerialNo}</span>}
                      {t.demoReturnDueDate && (
                        <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          Hạn thu hồi: {t.demoReturnDueDate}
                        </span>
                      )}
                    </div>
                    {nextStepNo <= 6 && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          void apiPost(
                            `/api/app/tickets/${t.id}/advance`,
                            { version: t.version },
                            `Đã chuyển ${t.code} sang ${stepMap[nextStepNo]}.`
                          )
                        }
                        className="rounded-md bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                      >
                        Chuyển → {stepMap[nextStepNo]}
                      </button>
                    )}
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5 md:grid-cols-6">
                    {[1, 2, 3, 4, 5, 6].map((s) => (
                      <div
                        key={s}
                        className={`rounded px-2 py-1 text-center text-[10px] font-medium ${
                          s <= t.currentStep
                            ? "bg-[#3e5629] text-white"
                            : "bg-[#f4f7f1] text-[#526071]"
                        }`}
                      >
                        {stepMap[s]}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subTab === "feasibility" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiPost(
                "/api/app/feasibility",
                { rdProjectId: rdId, recommendation: rec, technicalNotes: techNotes },
                "Đã lưu phiếu Đánh giá tính khả thi R&D (Bước 2 — APP)."
              );
              setTechNotes("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-5"
          >
            <select value={rdId} onChange={(e) => setRdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              <option value="">-- Chọn đề tài R&amp;D --</option>
              {rdProjects.map((r) => (
                <option key={r.id} value={r.id}>{r.code} — {r.title}</option>
              ))}
            </select>
            <select value={rec} onChange={(e) => setRec(e.target.value as "FEASIBLE" | "NOT_FEASIBLE" | "NEED_INFO")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="FEASIBLE">Khả thi (Đạt)</option>
              <option value="NEED_INFO">Cần bổ sung thông tin</option>
              <option value="NOT_FEASIBLE">Không khả thi</option>
            </select>
            <input value={techNotes} onChange={(e) => setTechNotes(e.target.value)} placeholder="Nhận xét kỹ thuật / phòng Lab..." className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !rdId} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              Lưu Đánh giá
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Đề tài R&amp;D</th>
                  <th className="px-3 py-2">Khuyến nghị APP</th>
                  <th className="px-3 py-2">Nhận xét kỹ thuật</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {feasibilities.map((f) => (
                  <tr key={f.id}>
                    <td className="px-3 py-2 font-medium">{f.rdCode} — {f.rdTitle}</td>
                    <td className="px-3 py-2 font-semibold text-[#3e5629]">{f.recommendation}</td>
                    <td className="px-3 py-2 text-[#526071]">{f.technicalNotes || "—"}</td>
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
