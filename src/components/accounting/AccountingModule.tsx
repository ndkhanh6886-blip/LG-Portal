"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson, withoutForbidden } from "@/lib/client/api";
import {
  Download,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Upload,
  FileText,
  XCircle,
  Printer,
  ArrowRightCircle,
  Search,
} from "lucide-react";
import { DEFAULT_COMPANY_PROFILE, type CompanyProfile } from "@/lib/company-profile";
import {
  PaymentVoucherPrintModal,
  type PrintablePayment,
} from "@/components/accounting/PaymentVoucherPrintModal";

interface AttachedFile {
  id: string;
  originalName: string;
  sizeBytes: number;
}

interface DebtRow {
  id: string;
  debtType: string;
  partnerId: string;
  partnerCode: string;
  partnerName: string;
  sourceType: string;
  sourceId: string;
  sourceCode: string | null;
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

interface PaymentRow extends PrintablePayment {
  version: number;
  files?: AttachedFile[];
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
  files?: AttachedFile[];
}

interface PartnerOpt {
  id: string;
  code: string;
  partnerType: string;
  name: string;
  paymentTermDays?: number;
}

interface SlipOpt {
  id: string;
  code: string;
  slipType: string;
  deliveryDate: string;
  partnerId?: string;
}

interface PoOpt {
  id: string;
  code: string;
  supplierId?: string;
  supplierName: string;
  grandTotal: string;
}

function getTodayVn(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
}

const PAY_STATUS_VI: Record<string, string> = {
  UNPAID: "Chưa thanh toán",
  PARTIAL: "TT 1 phần",
  PAID: "Đã tất toán",
};

const METHOD_VI: Record<string, string> = {
  BANK_TRANSFER: "Chuyển khoản",
  CASH: "Tiền mặt",
  OTHER: "Bù trừ / Khác",
};

export function AccountingModule() {
  const [subTab, setSubTab] = useState<"debts" | "payments" | "invoices">("debts");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [company, setCompany] = useState<CompanyProfile>(DEFAULT_COMPANY_PROFILE);
  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [partners, setPartners] = useState<PartnerOpt[]>([]);
  const [slips, setSlips] = useState<SlipOpt[]>([]);
  const [pos, setPos] = useState<PoOpt[]>([]);

  // Debt create form & filters
  const [showCreateDebt, setShowCreateDebt] = useState(false);
  const [newDebtType, setNewDebtType] = useState<"AR" | "AP">("AR");
  const [newDebtSourceId, setNewDebtSourceId] = useState("");
  const [newDebtPartnerId, setNewDebtPartnerId] = useState("");
  const [newDebtAmount, setNewDebtAmount] = useState("");
  const [newDebtDueDate, setNewDebtDueDate] = useState("");
  const [debtFilter, setDebtFilter] = useState<"ALL" | "AR" | "AP" | "OVERDUE" | "CLOSED">("ALL");
  const [debtSearch, setDebtSearch] = useState("");

  // Payment form & print
  const [selDebtId, setSelDebtId] = useState("");
  const [payKind, setPayKind] = useState<"PARTIAL" | "FULL" | "ADVANCE">("PARTIAL");
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(getTodayVn());
  const [payMethod, setPayMethod] = useState<"BANK_TRANSFER" | "CASH" | "OTHER">("BANK_TRANSFER");
  const [payNotes, setPayNotes] = useState("");
  const [printingPayment, setPrintingPayment] = useState<PaymentRow | null>(null);

  // Invoice form & filter
  const [invDir, setInvDir] = useState<"AR_CUSTOMER" | "AP_SUPPLIER">("AR_CUSTOMER");
  const [invPgId, setInvPgId] = useState("");
  const [invPoId, setInvPoId] = useState("");
  const [invNumber, setInvNumber] = useState("");
  const [invDate, setInvDate] = useState(getTodayVn());
  const [invAmount, setInvAmount] = useState("0");
  const [invFilter, setInvFilter] = useState<"ALL" | "AR_CUSTOMER" | "AP_SUPPLIER" | "MISMATCH">("ALL");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dRes, pRes, iRes, partRes, sRes, poRes, compRes] = await Promise.all([
        fetch("/api/accounting/debts"),
        fetch("/api/accounting/payments"),
        fetch("/api/accounting/invoices"),
        fetch("/api/catalog/partners?lookup=1"),
        fetch("/api/warehouse/slips?pageSize=100"),
        fetch("/api/procurement/orders?pageSize=100"),
        fetch("/api/admin/company"),
      ]);
      const httpWarning = firstHttpError(dRes, pRes, partRes, ...withoutForbidden(iRes, sRes, poRes));
      const [dData, pData, iData, partData, sData, poData, compData] = await Promise.all([
        safeJson(dRes),
        safeJson(pRes),
        safeJson(iRes),
        safeJson(partRes),
        safeJson(sRes),
        safeJson(poRes),
        compRes.ok ? safeJson(compRes) : null,
      ]);
      if (httpWarning) setError(httpWarning);
      setDebts(dData.items ?? []);
      setPayments(pData.items ?? []);
      setInvoices(iData.items ?? []);
      setPartners(partData.items ?? []);
      setSlips(sData.items ?? []);
      setPos(poData.items ?? []);
      if (compData?.profile) setCompany({ ...DEFAULT_COMPANY_PROFILE, ...compData.profile });

      const openDebt = ((dData.items ?? []) as DebtRow[]).find((d) => !d.isFinanciallyClosed);
      if (openDebt) {
        setSelDebtId((prev) => prev || openDebt.id);
      }
    } catch {
      setError("Không thể tải dữ liệu Kế toán.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function apiPost(url: string, payload: unknown, okMsg: string): Promise<boolean> {
    if (submitting) return false;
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
        return false;
      }
      setNotice(okMsg);
      await loadAll();
      return true;
    } catch {
      setError("Mất kết nối máy chủ.");
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadFinanceFile(
    entityType: "PAYMENT_SLIP" | "INVOICE_DOC",
    entityId: string,
    file: File
  ) {
    setUploadingId(entityId);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", entityType);
      fd.append("entityId", entityId);
      fd.append("accessScope", "FINANCE_CONFIDENTIAL");
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Tải chứng từ tài chính thất bại.");
        return;
      }
      setNotice(`Đã đính kèm chứng từ "${file.name}" (FINANCE_CONFIDENTIAL).`);
      await loadAll();
    } catch {
      setError("Lỗi kết nối khi tải chứng từ.");
    } finally {
      setUploadingId(null);
    }
  }

  function jumpToPayment(debt: DebtRow) {
    setSelDebtId(debt.id);
    setPayKind("PARTIAL");
    setPayAmount(String(debt.remainingAmount));
    setSubTab("payments");
    setNotice(
      `Đã chọn sổ công nợ [${debt.debtType}] ${debt.partnerName}${debt.sourceCode ? ` (${debt.sourceCode})` : ""} — Số dư còn lại: ${debt.remainingAmount.toLocaleString("vi-VN")} đ.`
    );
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

  // Aging buckets
  const agingCurrent = debts
    .filter((d) => !d.isFinanciallyClosed && d.overdueDays <= 0)
    .reduce((s, d) => s + d.remainingAmount, 0);
  const aging1To30 = debts
    .filter((d) => !d.isFinanciallyClosed && d.overdueDays >= 1 && d.overdueDays <= 30)
    .reduce((s, d) => s + d.remainingAmount, 0);
  const aging31To60 = debts
    .filter((d) => !d.isFinanciallyClosed && d.overdueDays >= 31 && d.overdueDays <= 60)
    .reduce((s, d) => s + d.remainingAmount, 0);
  const agingOver60 = debts
    .filter((d) => !d.isFinanciallyClosed && d.overdueDays > 60)
    .reduce((s, d) => s + d.remainingAmount, 0);

  const filteredDebts = debts.filter((d) => {
    if (debtFilter === "AR" && d.debtType !== "AR") return false;
    if (debtFilter === "AP" && d.debtType !== "AP") return false;
    if (debtFilter === "OVERDUE" && d.overdueStatus !== "OVERDUE") return false;
    if (debtFilter === "CLOSED" && !d.isFinanciallyClosed) return false;
    if (debtSearch.trim()) {
      const q = debtSearch.trim().toLowerCase();
      const hay = `${d.partnerCode} ${d.partnerName} ${d.sourceCode ?? ""} ${d.debtType}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filteredInvoices = invoices.filter((i) => {
    if (invFilter === "AR_CUSTOMER" && i.direction !== "AR_CUSTOMER") return false;
    if (invFilter === "AP_SUPPLIER" && i.direction !== "AP_SUPPLIER") return false;
    if (invFilter === "MISMATCH" && !i.isAmountMismatch) return false;
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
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
      <div className="no-print grid gap-3 sm:grid-cols-3">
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
        <div
          role="alert"
          className="no-print flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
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

      {/* TAB 1: DEBTS */}
      {subTab === "debts" && (
        <div className="no-print space-y-3">
          {/* Aging breakdown strip */}
          <div className="grid gap-2 rounded-xl border border-[#dce3d5] bg-[#fafcf8] p-3 text-xs sm:grid-cols-4">
            <div>
              <div className="text-[10px] font-semibold uppercase text-[#526071]">Trong hạn</div>
              <div className="font-mono font-bold text-emerald-700">
                {agingCurrent.toLocaleString("vi-VN")} đ
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-amber-700">Quá hạn 1–30 ngày</div>
              <div className="font-mono font-bold text-amber-700">
                {aging1To30.toLocaleString("vi-VN")} đ
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-orange-700">Quá hạn 31–60 ngày</div>
              <div className="font-mono font-bold text-orange-700">
                {aging31To60.toLocaleString("vi-VN")} đ
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-red-700">Quá hạn &gt; 60 ngày</div>
              <div className="font-mono font-bold text-red-700">
                {agingOver60.toLocaleString("vi-VN")} đ
              </div>
            </div>
          </div>

          {/* Toolbar: filters + search + create debt button */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["ALL", "Tất cả"],
                  ["AR", "Phải thu KH (AR)"],
                  ["AP", "Phải trả NCC (AP)"],
                  ["OVERDUE", "Quá hạn"],
                  ["CLOSED", "Đã tất toán"],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDebtFilter(k)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                    debtFilter === k
                      ? "bg-[#3e5629] text-white"
                      : "border border-[#dce3d5] bg-white text-[#526071] hover:bg-[#f4f7f1]"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#526071]" />
                <input
                  value={debtSearch}
                  onChange={(e) => setDebtSearch(e.target.value)}
                  placeholder="Tìm KH/NCC, mã PGH/PO..."
                  className="w-52 rounded-md border border-[#dce3d5] bg-white py-1 pl-7 pr-2 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowCreateDebt((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
              >
                <Plus className="h-3.5 w-3.5" />
                {showCreateDebt ? "Đóng form lập công nợ" : "Ghi nhận Công nợ mới"}
              </button>
            </div>
          </div>

          {/* Create Debt Form (AR from PGH / AP from PO) */}
          {showCreateDebt && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await apiPost(
                  "/api/accounting/debts",
                  {
                    debtType: newDebtType,
                    partnerId: newDebtPartnerId,
                    sourceType: newDebtType === "AR" ? "DELIVERY_SLIP" : "PURCHASE_ORDER",
                    sourceId: newDebtSourceId,
                    totalObligation: Number(newDebtAmount),
                    dueDate: newDebtDueDate || null,
                  },
                  `Đã lập sổ công nợ ${newDebtType === "AR" ? "Phải thu KH" : "Phải trả NCC"} thành công.`
                );
                if (ok) {
                  setNewDebtSourceId("");
                  setNewDebtAmount("");
                  setShowCreateDebt(false);
                }
              }}
              className="grid gap-2.5 rounded-xl border border-[#3e5629]/30 bg-[#f8faf6] p-3.5 md:grid-cols-6"
            >
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Loại công nợ*
                </label>
                <select
                  value={newDebtType}
                  onChange={(e) => {
                    setNewDebtType(e.target.value as "AR" | "AP");
                    setNewDebtSourceId("");
                    setNewDebtPartnerId("");
                    setNewDebtAmount("");
                  }}
                  className="w-full rounded-md border border-[#dce3d5] bg-white px-2 py-1.5 text-xs font-semibold"
                >
                  <option value="AR">Phải thu KH (AR — PGH)</option>
                  <option value="AP">Phải trả NCC (AP — PO)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  {newDebtType === "AR" ? "Phiếu giao hàng (PGH)*" : "Đơn mua hàng (PO)*"}
                </label>
                {newDebtType === "AR" ? (
                  <select
                    required
                    value={newDebtSourceId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setNewDebtSourceId(id);
                      const found = slips.find((s) => s.id === id);
                      if (found?.partnerId) setNewDebtPartnerId(found.partnerId);
                    }}
                    className="w-full rounded-md border border-[#dce3d5] bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="">-- Chọn PGH --</option>
                    {slips.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} ({s.deliveryDate})
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    required
                    value={newDebtSourceId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setNewDebtSourceId(id);
                      const found = pos.find((po) => po.id === id);
                      if (found) {
                        if (found.supplierId) setNewDebtPartnerId(found.supplierId);
                        setNewDebtAmount(String(Number(found.grandTotal)));
                      }
                    }}
                    className="w-full rounded-md border border-[#dce3d5] bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="">-- Chọn PO --</option>
                    {pos.map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.code} — {po.supplierName}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  {newDebtType === "AR" ? "Khách hàng*" : "Nhà cung cấp*"}
                </label>
                <select
                  required
                  value={newDebtPartnerId}
                  onChange={(e) => setNewDebtPartnerId(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">-- Chọn đối tác --</option>
                  {partners
                    .filter((p) =>
                      newDebtType === "AR"
                        ? p.partnerType === "CUSTOMER" || p.partnerType === "BOTH"
                        : p.partnerType === "SUPPLIER" || p.partnerType === "BOTH"
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Nghĩa vụ công nợ (VNĐ)*
                </label>
                <input
                  required
                  type="number"
                  min="1"
                  value={newDebtAmount}
                  onChange={(e) => setNewDebtAmount(e.target.value)}
                  placeholder="VD: 100000000"
                  className="w-full rounded-md border border-[#dce3d5] bg-white px-2 py-1.5 text-xs font-mono"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Hạn thanh toán
                </label>
                <input
                  type="date"
                  value={newDebtDueDate}
                  onChange={(e) => setNewDebtDueDate(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] bg-white px-2 py-1.5 text-xs"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={submitting || !newDebtSourceId || !newDebtPartnerId || !newDebtAmount}
                  className="w-full rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                >
                  Lưu sổ Công nợ
                </button>
              </div>
            </form>
          )}

          {/* Debt Table */}
          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Loại / Chứng từ gốc</th>
                  <th className="px-3 py-2">Đối tượng (KH / NCC)</th>
                  <th className="px-3 py-2 text-right">Nghĩa vụ</th>
                  <th className="px-3 py-2 text-right">Đã TT</th>
                  <th className="px-3 py-2 text-right">Còn lại</th>
                  <th className="px-3 py-2">Hạn TT</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {filteredDebts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-[#526071]">
                      Không có công nợ nào phù hợp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  filteredDebts.map((d) => (
                    <tr key={d.id} className="hover:bg-[#fafcf8]">
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            d.debtType === "AR"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-blue-100 text-blue-800"
                          }`}
                        >
                          {d.debtType === "AR" ? "Phải thu (AR)" : "Phải trả (AP)"}
                        </span>
                        <div className="mt-0.5 font-mono text-[10px] text-[#526071]">
                          {d.sourceCode || d.sourceType}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-mono text-[11px] font-semibold text-[#3e5629]">
                          {d.partnerCode}
                        </span>{" "}
                        — {d.partnerName}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {Number(d.totalObligation).toLocaleString("vi-VN")}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-emerald-700">
                        {Number(d.paidAmount).toLocaleString("vi-VN")}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">
                        {d.remainingAmount.toLocaleString("vi-VN")}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">{d.dueDate || "Thiếu hạn"}</td>
                      <td className="px-3 py-2 text-[11px]">
                        <span className="rounded bg-[#f4f7f1] px-1.5 py-0.5 font-semibold text-[#3e5629]">
                          {PAY_STATUS_VI[d.paymentStatus] ?? d.paymentStatus}
                        </span>{" "}
                        {!d.isFinanciallyClosed && (
                          <span
                            className={`rounded px-1.5 py-0.5 font-semibold ${
                              d.overdueStatus === "OVERDUE"
                                ? "bg-red-100 text-red-700"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {d.overdueStatus === "OVERDUE"
                              ? `Quá hạn ${d.overdueDays} ngày`
                              : "Trong hạn"}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {!d.isFinanciallyClosed ? (
                          <button
                            type="button"
                            onClick={() => jumpToPayment(d)}
                            className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                          >
                            <ArrowRightCircle className="h-3 w-3" />
                            {d.debtType === "AR" ? "Thu tiền" : "Chi tiền"}
                          </button>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-700">✓ Đóng sổ</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PAYMENTS */}
      {subTab === "payments" && (
        <div className="no-print space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await apiPost(
                "/api/accounting/payments",
                {
                  debtLedgerId: selDebtId,
                  paymentKind: payKind,
                  amount: payKind === "FULL" ? undefined : Number(payAmount),
                  paymentDate: payDate || getTodayVn(),
                  method: payMethod,
                  notes: payNotes.trim() || null,
                },
                "Đã ghi nhận chứng từ thanh toán (chờ Kế toán xác nhận để cập nhật số dư)."
              );
              if (ok) {
                setPayAmount("");
                setPayNotes("");
              }
            }}
            className="space-y-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className="grid gap-2.5 md:grid-cols-6">
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Sổ công nợ cần Thu / Chi*
                </label>
                <select
                  required
                  value={selDebtId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelDebtId(id);
                    const found = debts.find((d) => d.id === id);
                    if (found) setPayAmount(String(found.remainingAmount));
                  }}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="">-- Chọn sổ công nợ --</option>
                  {debts
                    .filter((d) => !d.isFinanciallyClosed)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        [{d.debtType}] {d.partnerName}
                        {d.sourceCode ? ` (${d.sourceCode})` : ""} — Còn{" "}
                        {d.remainingAmount.toLocaleString("vi-VN")} đ
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Loại thanh toán*
                </label>
                <select
                  value={payKind}
                  onChange={(e) => setPayKind(e.target.value as "PARTIAL" | "FULL" | "ADVANCE")}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="PARTIAL">Thanh toán 1 phần</option>
                  <option value="FULL">Thanh toán tất toán</option>
                  <option value="ADVANCE">Tạm ứng / Đặt cọc</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Số tiền (VNĐ)*
                </label>
                <input
                  type="number"
                  min="1"
                  required={payKind !== "FULL"}
                  disabled={payKind === "FULL"}
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  placeholder={payKind === "FULL" ? "Tự lấy toàn bộ số dư" : "Nhập số tiền..."}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-mono disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Ngày thanh toán*
                </label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Phương thức TT*
                </label>
                <select
                  value={payMethod}
                  onChange={(e) =>
                    setPayMethod(e.target.value as "BANK_TRANSFER" | "CASH" | "OTHER")
                  }
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="BANK_TRANSFER">Chuyển khoản NH</option>
                  <option value="CASH">Tiền mặt</option>
                  <option value="OTHER">Bù trừ / Khác</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2.5">
              <div className="flex-1 min-w-[240px]">
                <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                  Nội dung / Mã tham chiếu giao dịch ngân hàng
                </label>
                <input
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="VD: UNC VCB #99812 — Thanh toán đợt 1 theo HĐKT..."
                  className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || !selDebtId}
                className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" /> Ghi nhận Chứng từ TT
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã TT</th>
                  <th className="px-3 py-2">Đối tượng / Ngày / Hình thức</th>
                  <th className="px-3 py-2 text-right">Số tiền</th>
                  <th className="px-3 py-2">Ủy nhiệm chi (UNC)</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác Kế toán</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{p.code}</td>
                    <td className="px-3 py-2">
                      <div>
                        <span
                          className={`mr-1 rounded px-1 py-0.5 text-[9px] font-bold ${
                            p.debtType === "AR"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-blue-100 text-blue-800"
                          }`}
                        >
                          {p.debtType === "AR" ? "THU" : "CHI"}
                        </span>
                        {p.partnerName}
                      </div>
                      <div className="text-[10px] text-[#526071]">
                        {p.paymentDate} • {METHOD_VI[p.method] ?? p.method}
                        {p.notes && p.status !== "REJECTED" ? ` • ${p.notes}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(p.amount).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {(p.files ?? []).map((f) => (
                          <a
                            key={f.id}
                            href={`/api/files/${f.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#dce3d5] bg-[#f8faf6] px-1.5 py-0.5 text-[10px] text-blue-700 hover:underline"
                          >
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                          <Upload className="h-3 w-3" />
                          {uploadingId === p.id ? "..." : "UNC"}
                          <input
                            type="file"
                            className="hidden"
                            disabled={uploadingId === p.id}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void uploadFinanceFile("PAYMENT_SLIP", p.id, file);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          p.status === "REJECTED"
                            ? "bg-red-100 text-red-700"
                            : p.status === "CONFIRMED"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {p.status === "CONFIRMED"
                          ? "Đã xác nhận"
                          : p.status === "REJECTED"
                            ? "Đã từ chối"
                            : "Chờ xác nhận"}
                      </span>
                      {p.status === "REJECTED" && p.notes && (
                        <div className="mt-0.5 text-[10px] text-red-700">Lý do: {p.notes}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintingPayment(p)}
                          className="inline-flex items-center gap-1 rounded border border-[#dce3d5] bg-white px-2 py-1 text-[11px] font-medium text-[#3e5629] hover:bg-[#f4f7f1]"
                          title={p.debtType === "AR" ? "In Phiếu Thu A4" : "In Phiếu Chi A4"}
                        >
                          <Printer className="h-3 w-3" />
                          {p.debtType === "AR" ? "In Phiếu Thu" : "In Phiếu Chi"}
                        </button>
                        {p.status === "RECORDED" && (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiPost(
                                  `/api/accounting/payments/${p.id}/confirm`,
                                  { version: p.version, decision: "CONFIRM" },
                                  `Kế toán đã xác nhận ${p.code} và cập nhật số dư công nợ.`
                                )
                              }
                              className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                            >
                              Xác nhận
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => {
                                const reason = window.prompt(`Nhập lý do từ chối chứng từ ${p.code}:`);
                                if (!reason || reason.trim().length < 5) return;
                                void apiPost(
                                  `/api/accounting/payments/${p.id}/confirm`,
                                  {
                                    version: p.version,
                                    decision: "REJECT",
                                    rejectionReason: reason.trim(),
                                  },
                                  `Đã từ chối chứng từ thanh toán ${p.code}.`
                                );
                              }}
                              className="inline-flex items-center gap-0.5 rounded border border-red-300 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              <XCircle className="h-3 w-3" /> Từ chối
                            </button>
                          </>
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

      {/* TAB 3: INVOICES */}
      {subTab === "invoices" && (
        <div className="no-print space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await apiPost(
                "/api/accounting/invoices",
                {
                  direction: invDir,
                  deliverySlipId: invDir === "AR_CUSTOMER" ? invPgId || null : null,
                  purchaseOrderId: invDir === "AP_SUPPLIER" ? invPoId || null : null,
                  invoiceNumber: invNumber,
                  invoiceDate: invDate || getTodayVn(),
                  invoiceAmount: Number(invAmount),
                  status: "ISSUED",
                },
                `Đã ghi nhận hóa đơn ${invNumber} & đối soát giá trị.`
              );
              if (ok) {
                setInvNumber("");
                setInvAmount("0");
              }
            }}
            className="grid gap-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                Loại hóa đơn*
              </label>
              <select
                value={invDir}
                onChange={(e) => setInvDir(e.target.value as "AR_CUSTOMER" | "AP_SUPPLIER")}
                className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
              >
                <option value="AR_CUSTOMER">Hóa đơn đầu ra (KH)</option>
                <option value="AP_SUPPLIER">Hóa đơn đầu vào (NCC)</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                {invDir === "AR_CUSTOMER" ? "Liên kết Phiếu giao hàng (PGH)" : "Liên kết Đơn mua hàng (PO)"}
              </label>
              {invDir === "AR_CUSTOMER" ? (
                <select
                  value={invPgId}
                  onChange={(e) => setInvPgId(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="">-- Chọn Phiếu giao hàng (PGH) --</option>
                  {slips.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} ({s.deliveryDate})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={invPoId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setInvPoId(id);
                    const found = pos.find((x) => x.id === id);
                    if (found) setInvAmount(String(Number(found.grandTotal)));
                  }}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="">-- Chọn Đơn mua hàng (PO) --</option>
                  {pos.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.code} — {po.supplierName} ({Number(po.grandTotal).toLocaleString("vi-VN")} đ)
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                Số hóa đơn VAT*
              </label>
              <input
                required
                value={invNumber}
                onChange={(e) => setInvNumber(e.target.value)}
                placeholder="VD: 00001245"
                className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                Ngày hóa đơn*
              </label>
              <input
                type="date"
                required
                value={invDate}
                onChange={(e) => setInvDate(e.target.value)}
                className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">
                Giá trị HĐ (VNĐ)*
              </label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min="0"
                  required
                  value={invAmount}
                  onChange={(e) => setInvAmount(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="shrink-0 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                >
                  Lưu
                </button>
              </div>
            </div>
          </form>

          {/* Invoice filters */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", "Tất cả Hóa đơn"],
                ["AR_CUSTOMER", "Đầu ra (KH)"],
                ["AP_SUPPLIER", "Đầu vào (NCC)"],
                ["MISMATCH", "Lệch giá trị"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setInvFilter(k)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                  invFilter === k
                    ? "bg-[#3e5629] text-white"
                    : "border border-[#dce3d5] bg-white text-[#526071] hover:bg-[#f4f7f1]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã / Chứng từ gốc</th>
                  <th className="px-3 py-2">Số Hóa đơn / Ngày</th>
                  <th className="px-3 py-2 text-right">Giá trị</th>
                  <th className="px-3 py-2">HĐĐT (PDF/XML)</th>
                  <th className="px-3 py-2">Trạng thái đối soát</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {filteredInvoices.map((i) => (
                  <tr key={i.id}>
                    <td className="px-3 py-2">
                      <div className="font-mono font-semibold">{i.code}</div>
                      <div className="text-[10px] text-[#526071]">
                        {i.pgCode ? `PGH: ${i.pgCode}` : i.poCode ? `PO: ${i.poCode}` : i.direction}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-mono">{i.invoiceNumber}</div>
                      <div className="text-[10px] text-[#526071]">{i.invoiceDate}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {Number(i.invoiceAmount).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {(i.files ?? []).map((f) => (
                          <a
                            key={f.id}
                            href={`/api/files/${f.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#dce3d5] bg-[#f8faf6] px-1.5 py-0.5 text-[10px] text-blue-700 hover:underline"
                          >
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                          <Upload className="h-3 w-3" />
                          {uploadingId === i.id ? "..." : "Tải HĐ"}
                          <input
                            type="file"
                            className="hidden"
                            disabled={uploadingId === i.id}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void uploadFinanceFile("INVOICE_DOC", i.id, file);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-[#f4f7f1] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629]">
                        {i.status === "ISSUED" ? "Đã phát hành" : i.status}
                      </span>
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

      {printingPayment && (
        <PaymentVoucherPrintModal
          payment={printingPayment}
          company={company}
          onClose={() => setPrintingPayment(null)}
        />
      )}
    </div>
  );
}
