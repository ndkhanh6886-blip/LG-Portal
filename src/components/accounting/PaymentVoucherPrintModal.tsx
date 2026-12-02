"use client";

import React from "react";
import { Printer, X } from "lucide-react";
import type { CompanyProfile } from "@/lib/company-profile";

export interface PrintablePayment {
  id: string;
  code: string;
  debtType: string;
  partnerCode?: string | null;
  partnerName: string;
  partnerAddress?: string | null;
  partnerTaxCode?: string | null;
  paymentKind: string;
  amount: string;
  paymentDate: string;
  method: string;
  status: string;
  notes: string | null;
}

const METHOD_VI: Record<string, string> = {
  BANK_TRANSFER: "Chuyển khoản ngân hàng",
  CASH: "Tiền mặt",
  OTHER: "Bù trừ / Khác",
};

const KIND_VI: Record<string, string> = {
  PARTIAL: "Thanh toán một phần công nợ",
  FULL: "Thanh toán tất toán công nợ",
  ADVANCE: "Tạm ứng / Đặt cọc",
};

export function PaymentVoucherPrintModal({
  payment,
  company,
  onClose,
}: {
  payment: PrintablePayment;
  company: CompanyProfile;
  onClose: () => void;
}) {
  const isReceipt = payment.debtType === "AR";
  const formNo = isReceipt ? "Mẫu số 01-TT" : "Mẫu số 02-TT";
  const title = isReceipt ? "PHIẾU THU TIỀN" : "PHIẾU CHI TIỀN";
  const personLabel = isReceipt ? "Đơn vị / Người nộp tiền" : "Đơn vị / Người nhận tiền";
  const reasonLabel = isReceipt ? "Lý do thu" : "Lý do chi";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:static print:bg-white print:p-0">
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white shadow-2xl print:max-h-none print:shadow-none">
        <div className="no-print flex items-center justify-between border-b border-[#dce3d5] bg-[#f4f7f1] px-4 py-2.5">
          <div className="text-xs font-bold text-[#3e5629]">
            Xem trước &amp; In A4 — {title} ({payment.code})
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
            >
              <Printer className="h-3.5 w-3.5" /> In / Lưu PDF (A4)
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#dce3d5] bg-white p-1.5 text-[#526071] hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-8 text-xs text-[#121826] space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-4">
            <div className="max-w-[62%] space-y-0.5">
              <div className="text-sm font-bold uppercase text-[#3e5629]">
                {company.companyNameVi}
              </div>
              <div className="text-[11px] text-slate-600">
                Trụ sở: {company.headOfficeAddress}
              </div>
              <div className="text-[11px] text-slate-600">
                MST: <span className="font-mono font-semibold">{company.taxCode}</span> • ĐT: {company.hotline}
              </div>
              {company.bankAccount && (
                <div className="text-[11px] text-slate-600">
                  TKNH: <span className="font-mono">{company.bankAccount}</span> — {company.bankName}
                </div>
              )}
            </div>
            <div className="text-center text-[11px]">
              <div className="font-bold">{formNo}</div>
              <div className="italic text-slate-500">(Ban hành theo TT 200/2014/TT-BTC)</div>
              <div className="mt-1.5 font-mono text-xs font-bold text-[#3e5629]">
                Số: {payment.code}
              </div>
              <div className="text-slate-600">Ngày: {payment.paymentDate}</div>
            </div>
          </div>

          {/* Title */}
          <div className="text-center">
            <h2 className="text-xl font-bold tracking-wide text-[#121826]">{title}</h2>
            <div className="mt-0.5 text-[11px] italic text-slate-600">
              Trạng thái chứng từ:{" "}
              <strong>
                {payment.status === "CONFIRMED"
                  ? "Đã xác nhận Kế toán"
                  : payment.status === "REJECTED"
                    ? "Đã từ chối"
                    : "Chờ Kế toán xác nhận"}
              </strong>
            </div>
          </div>

          {/* Details */}
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-4 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="font-semibold text-slate-600">{personLabel}:</div>
              <div className="col-span-2 font-bold">
                {payment.partnerCode ? `${payment.partnerCode} — ` : ""}
                {payment.partnerName}
              </div>
            </div>
            {payment.partnerTaxCode && (
              <div className="grid grid-cols-3 gap-2">
                <div className="font-semibold text-slate-600">Mã số thuế đối tác:</div>
                <div className="col-span-2 font-mono">{payment.partnerTaxCode}</div>
              </div>
            )}
            {payment.partnerAddress && (
              <div className="grid grid-cols-3 gap-2">
                <div className="font-semibold text-slate-600">Địa chỉ:</div>
                <div className="col-span-2">{payment.partnerAddress}</div>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <div className="font-semibold text-slate-600">{reasonLabel}:</div>
              <div className="col-span-2">
                {KIND_VI[payment.paymentKind] ?? payment.paymentKind}
                {payment.notes ? ` — ${payment.notes}` : ""}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="font-semibold text-slate-600">Hình thức thanh toán:</div>
              <div className="col-span-2">{METHOD_VI[payment.method] ?? payment.method}</div>
            </div>
            <div className="grid grid-cols-3 gap-2 border-t border-slate-200 pt-2.5">
              <div className="font-bold text-slate-700">Số tiền:</div>
              <div className="col-span-2 font-mono text-base font-bold text-[#3e5629]">
                {Number(payment.amount).toLocaleString("vi-VN")} VNĐ
              </div>
            </div>
          </div>

          {/* Signatures */}
          <div className="grid grid-cols-4 gap-3 pt-4 text-center text-[11px]">
            <div>
              <div className="font-bold">Giám đốc</div>
              <div className="italic text-slate-500">(Ký, họ tên, đóng dấu)</div>
              <div className="mt-14 font-semibold">{company.legalRepresentative}</div>
            </div>
            <div>
              <div className="font-bold">Kế toán trưởng</div>
              <div className="italic text-slate-500">(Ký, họ tên)</div>
              <div className="mt-14">&nbsp;</div>
            </div>
            <div>
              <div className="font-bold">Người lập phiếu</div>
              <div className="italic text-slate-500">(Ký, họ tên)</div>
              <div className="mt-14">&nbsp;</div>
            </div>
            <div>
              <div className="font-bold">{isReceipt ? "Người nộp tiền" : "Người nhận tiền"}</div>
              <div className="italic text-slate-500">(Ký, họ tên)</div>
              <div className="mt-14">&nbsp;</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
