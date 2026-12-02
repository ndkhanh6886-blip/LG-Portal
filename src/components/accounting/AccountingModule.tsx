"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, CheckCircle2, AlertTriangle, Plus } from "lucide-react";

interface DebtRow {
  id: string;
  debtType: string;
  partnerCode: string;
  partnerName: string;
  sourceType: string;
  totalObligation: string;
  paidAmount: string;
  remainingAmount: number;
  dueDate: string | null;
  paymentStatus: string;
  overdueStatus: string;
  overdueDays: number;
  agingBucket: string;
  isFinanciallyClosed: boolean;
}

interface PaymentRow {
  id: string;
  code: string;
  debtType: string;
  partnerName: string;
  paymentKind: string;
  amount: string;
  paymentDate: string;
  method: string;
  status: string;
  version: number;
}

interface InvoiceRow {
  id: string;
  code: string;
  direction: string;
  pgCode: string | null;
  poCode: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  invoiceAmount: string;
  status: string;
  isAmountMismatch: boolean;
}

interface PartnerOpt {
  id: string;
  code: string;
  name: string;
}

export function AccountingModule() {
  const [subTab, setSubTab] = useState<"debts" | "payments" | "invoices">("debts");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [partners, setPartners] = useState<PartnerOpt[]>([]);

  const [selDebtId, setSelDebtId] = useState("");
  const [payKind, setPayKind] = useState<"PARTIAL" | "FULL">("PARTIAL");
  const [payAmount, setPayAmount] = useState("1000000");

  const [invDir, setInvDir] = useState<"AR_CUSTOMER" | "AP_SUPPLIER">("AR_CUSTOMER");
  const [invNumber, setInvNumber] = useState("");
  const [invAmount, setInvAmount] = useState("0");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dRes, pRes, iRes, partRes] = await Promise.all([
        fetch("/api/accounting/debts"),
        fetch("/api/accounting/payments"),
        fetch("/api/accounting/invoices"),
        fetch("/api/catalog/partners?pageSize=100"),
      ]);
      const [dData, pData, iData, partData] = await Promise.all([
        dRes.json(),
        pRes.json(),
        iRes.json(),
        partRes.json(),
      ]);
      setDebts(dData.items ?? []);
      setPayments(pData.items ?? []);
      setInvoices(iData.items ?? []);
      setPartners(partData.items ?? []);
      const openDebt = ((dData.items ?? []) as DebtRow[]).find((d) => !d.isFinanciallyClosed);
      if (openDebt) setSelDebtId((prev) => prev || openDebt.id);
    } catch {
      setError("Không thể tải dữ liệu Kế toán.");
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

  const totalArRemaining = debts
    .filter((d) => d.debtType === "AR")
    .reduce((sum, d) => sum + d.remainingAmount, 0);
  const totalApRemaining = debts
    .filter((d) => d.debtType === "AP")
    .reduce((sum, d) => sum + d.remainingAmount, 0);
  const totalOverdue = debts
    .filter((d) => d.overdueStatus === "OVERDUE")
    .reduce((sum, d) => sum + d.remainingAmount, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["debts", "Công nợ KH (PGH) & NCC (PO)"],
              ["payments", "Thanh toán nhiều lần & Xác nhận"],
              ["invoices", "Hóa đơn theo PGH / PO"],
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

        <div className="flex items-center gap-2">
          <a
            href="/api/accounting/debts?format=xlsx"
            className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
          >
            <Download className="h-3.5 w-3.5" /> Xuất Excel Công nợ
          </a>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-[#f4f7f1]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Làm mới
          </button>
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5">
          <div className="text-[11px] font-medium text-[#526071]">Còn phải thu KH (AR)</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#3e5629]">
            {totalArRemaining.toLocaleString("vi-VN")} đ
          </div>
        </div>
        <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5">
          <div className="text-[11px] font-medium text-[#526071]">Còn phải trả NCC (AP)</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#121826]">
            {totalApRemaining.toLocaleString("vi-VN")} đ
          </div>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50/50 p-3.5">
          <div className="text-[11px] font-medium text-red-700">Tổng công nợ quá hạn</div>
          <div className="mt-1 font-mono text-lg font-bold text-red-700">
            {totalOverdue.toLocaleString("vi-VN")} đ
          </div>
        </div>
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

      {subTab === "debts" && (
        <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
              <tr>
                <th className="px-3 py-2">Loại</th>
                <th className="px-3 py-2">Đối tượng (KH / NCC)</th>
                <th className="px-3 py-2 text-right">Nghĩa vụ</th>
                <th className="px-3 py-2 text-right">Đã TT</th>
                <th className="px-3 py-2 text-right">Còn lại</th>
                <th className="px-3 py-2">Hạn TT</th>
                <th className="px-3 py-2">TT Thanh toán / Thời hạn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2ea]">
              {debts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-[#526071]">
                    Chưa có công nợ phát sinh ({partners.length} đối tác đã đăng ký).
                  </td>
                </tr>
              ) : (
                debts.map((d) => (
                  <tr key={d.id}>
                    <td className="px-3 py-2 font-bold">{d.debtType}</td>
                    <td className="px-3 py-2">{d.partnerCode} — {d.partnerName}</td>
                    <td className="px-3 py-2 text-right font-mono">{Number(d.totalObligation).toLocaleString("vi-VN")}</td>
                    <td className="px-3 py-2 text-right font-mono text-emerald-700">{Number(d.paidAmount).toLocaleString("vi-VN")}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">{d.remainingAmount.toLocaleString("vi-VN")}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{d.dueDate || "Thiếu hạn"}</td>
                    <td className="px-3 py-2 text-[11px]">
                      <span className="rounded bg-[#f4f7f1] px-1.5 py-0.5 font-semibold text-[#3e5629]">{d.paymentStatus}</span>{" "}
                      <span className={`rounded px-1.5 py-0.5 font-semibold ${d.overdueStatus === "OVERDUE" ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-700"}`}>
                        {d.overdueStatus}{d.overdueDays > 0 ? ` (${d.overdueDays}d)` : ""}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "payments" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
              void apiPost(
                "/api/accounting/payments",
                {
                  debtLedgerId: selDebtId,
                  paymentKind: payKind,
                  amount: payKind === "FULL" ? undefined : Number(payAmount),
                  paymentDate: today,
                  method: "BANK_TRANSFER",
                },
                "Đã ghi nhận chứng từ thanh toán (chờ Kế toán xác nhận để cập nhật số dư)."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-5"
          >
            <select value={selDebtId} onChange={(e) => setSelDebtId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              <option value="">-- Chọn sổ công nợ --</option>
              {debts.filter((d) => !d.isFinanciallyClosed).map((d) => (
                <option key={d.id} value={d.id}>
                  [{d.debtType}] {d.partnerName} — Còn {d.remainingAmount.toLocaleString("vi-VN")} đ
                </option>
              ))}
            </select>
            <select value={payKind} onChange={(e) => setPayKind(e.target.value as "PARTIAL" | "FULL")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="PARTIAL">Thanh toán 1 phần</option>
              <option value="FULL">Thanh toán toàn bộ</option>
            </select>
            <input type="number" min="1" disabled={payKind === "FULL"} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="Số tiền" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs disabled:bg-slate-100" />
            <button type="submit" disabled={submitting || !selDebtId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Ghi nhận TT
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã TT</th>
                  <th className="px-3 py-2">Đối tượng</th>
                  <th className="px-3 py-2">Loại / Ngày</th>
                  <th className="px-3 py-2 text-right">Số tiền</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Xác nhận Kế toán</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{p.code}</td>
                    <td className="px-3 py-2">[{p.debtType}] {p.partnerName}</td>
                    <td className="px-3 py-2">{p.paymentKind} • {p.paymentDate}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">{Number(p.amount).toLocaleString("vi-VN")} đ</td>
                    <td className="px-3 py-2">{p.status}</td>
                    <td className="px-3 py-2 text-right">
                      {p.status === "RECORDED" && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void apiPost(
                              `/api/accounting/payments/${p.id}/confirm`,
                              { version: p.version },
                              `Kế toán đã xác nhận ${p.code} và cập nhật số dư công nợ.`
                            )
                          }
                          className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Xác nhận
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

      {subTab === "invoices" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
              void apiPost(
                "/api/accounting/invoices",
                {
                  direction: invDir,
                  invoiceNumber: invNumber,
                  invoiceDate: today,
                  invoiceAmount: Number(invAmount),
                  status: "ISSUED",
                },
                `Đã ghi nhận hóa đơn ${invNumber}.`
              );
              setInvNumber("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-5"
          >
            <select value={invDir} onChange={(e) => setInvDir(e.target.value as "AR_CUSTOMER" | "AP_SUPPLIER")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="AR_CUSTOMER">Hóa đơn đầu ra (KH)</option>
              <option value="AP_SUPPLIER">Hóa đơn đầu vào (NCC)</option>
            </select>
            <input required value={invNumber} onChange={(e) => setInvNumber(e.target.value)} placeholder="Số hóa đơn VAT*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
            <input type="number" min="0" value={invAmount} onChange={(e) => setInvAmount(e.target.value)} placeholder="Giá trị HĐ" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              Lưu Hóa đơn
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã</th>
                  <th className="px-3 py-2">Số Hóa đơn</th>
                  <th className="px-3 py-2">Ngày HĐ</th>
                  <th className="px-3 py-2 text-right">Giá trị</th>
                  <th className="px-3 py-2">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{i.code}</td>
                    <td className="px-3 py-2 font-mono">{i.invoiceNumber}</td>
                    <td className="px-3 py-2">{i.invoiceDate}</td>
                    <td className="px-3 py-2 text-right font-mono">{Number(i.invoiceAmount).toLocaleString("vi-VN")} đ</td>
                    <td className="px-3 py-2">
                      {i.status}
                      {i.isAmountMismatch && (
                        <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                          LỆCH GIÁ TRỊ
                        </span>
                      )}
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
