"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson, withoutForbidden } from "@/lib/client/api";
import { computeDocumentTotals } from "@/lib/commerce/pricing";
import {
  Copy,
  Download,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Paperclip,
  Upload,
  FlaskConical,
  FileText,
  Trash2,
  Printer,
  XCircle,
} from "lucide-react";

interface PartnerContact {
  id: string;
  fullName: string;
  position: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
  notes: string | null;
}

interface PartnerRow {
  id: string;
  code: string;
  name: string;
  partnerType: string;
  taxCode: string | null;
  address?: string | null;
  paymentTermDays: number;
  contacts?: PartnerContact[];
}

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  unit: string;
  defaultPrice: string;
  manufacturer?: string | null;
  originCountry?: string | null;
  warrantyMonths?: number;
  specs?: string | null;
  standardAccessories?: string | null;
}

interface DocLineDetail {
  sku: string;
  productName: string;
  manufacturer?: string | null;
  originCountry?: string | null;
  warrantyMonths?: number;
  specs?: string | null;
  standardAccessories?: string | null;
  unit?: string;
  quantity: string;
  unitPrice: string;
}

interface QuotationRow {
  id: string;
  code: string;
  partnerName: string;
  subtotal: string;
  vatRate: string;
  vatAmount: string;
  grandTotal: string;
  status: string;
  items: DocLineDetail[];
}

interface SalesOrderRow {
  id: string;
  code: string;
  partnerName: string;
  orderType: string;
  approvalStatus: string;
  fulfillmentStatus: string;
  isLocked: boolean;
  subtotal?: string;
  vatRate?: string;
  vatAmount?: string;
  grandTotal: string;
  notes?: string | null;
  statusReason?: string | null;
  version: number;
  items: DocLineDetail[];
}

const APPROVAL_LABELS: Record<string, { label: string; cls: string }> = {
  NOT_REQUIRED: { label: "Không cần duyệt", cls: "bg-slate-100 text-slate-600" },
  PENDING: { label: "Chờ Quản lý duyệt", cls: "bg-amber-100 text-amber-800" },
  APPROVED: { label: "Đã duyệt", cls: "bg-emerald-100 text-emerald-800" },
  REJECTED: { label: "Bị từ chối", cls: "bg-red-100 text-red-700" },
};

const FULFILL_LABELS: Record<string, { label: string; cls: string }> = {
  UNDELIVERED: { label: "Chưa giao hàng", cls: "bg-blue-50 text-blue-700" },
  PARTIAL: { label: "Giao một phần", cls: "bg-amber-50 text-amber-800" },
  DELIVERED: { label: "Đã giao đủ (Khóa)", cls: "bg-emerald-100 text-emerald-800" },
  CANCELED: { label: "Đã hủy", cls: "bg-red-100 text-red-700" },
};

interface PipelineStepLog {
  id: string;
  stepNo: number;
  status: string;
  actionDate: string | null;
  summary: string | null;
  customerFeedback: string | null;
  nextAction: string | null;
  stepPayload: Record<string, unknown>;
  completedAt: string | null;
  files: Array<{ id: string; originalFilename: string; sizeBytes: number }>;
}

interface PipelineRow {
  id: string;
  code: string | null;
  partnerId: string;
  partnerName: string;
  opportunityTitle: string | null;
  productId: string | null;
  sku: string | null;
  productName: string | null;
  productUnit: string | null;
  requestedQty: string;
  estimatedValue: string;
  contactPerson: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  customerRequirements: string | null;
  expectedCloseDate: string | null;
  outcome: string;
  stepNo: number;
  notes: string | null;
  version: number;
  completedAt: string | null;
  steps: PipelineStepLog[];
}

const OUTCOME_LABELS: Record<string, { label: string; cls: string }> = {
  IN_PROGRESS: { label: "Đang theo dõi", cls: "bg-blue-50 text-blue-700" },
  WON: { label: "Trúng đơn (WON)", cls: "bg-emerald-100 text-emerald-800" },
  LOST: { label: "Không đạt (LOST)", cls: "bg-red-100 text-red-700" },
  ON_HOLD: { label: "Tạm hoãn", cls: "bg-amber-100 text-amber-800" },
};

const STEP_HINTS: Record<number, { summaryPlaceholder: string; feedbackPlaceholder: string; nextPlaceholder: string }> = {
  1: {
    summaryPlaceholder: "Thông tin tìm hiểu về đơn vị, khoa/phòng, nhu cầu thiết bị, nguồn ngân sách...",
    feedbackPlaceholder: "Yêu cầu kỹ thuật sơ bộ hoặc mối quan tâm ban đầu của KH...",
    nextPlaceholder: "Chuẩn bị hồ sơ năng lực & gửi email giới thiệu (Bước 2)",
  },
  2: {
    summaryPlaceholder: "Tiêu đề email đã gửi, người nhận, tài liệu giới thiệu đính kèm...",
    feedbackPlaceholder: "KH đã phản hồi email chưa? Quan tâm model/thông số nào?",
    nextPlaceholder: "Chốt lịch hẹn Meeting lần 1 trực tiếp hoặc online (Bước 3)",
  },
  3: {
    summaryPlaceholder: "Biên bản Meeting lần 1: thành phần tham dự, nội dung trao đổi kỹ thuật & thương mại...",
    feedbackPlaceholder: "Các câu hỏi kỹ thuật, so sánh đối thủ, yêu cầu cấu hình từ KH...",
    nextPlaceholder: "Tổng hợp Catalogue, cấu hình chi tiết & gửi thông tin lần 1 (Bước 4)",
  },
  4: {
    summaryPlaceholder: "Danh mục tài liệu đã gửi lần 1 (Catalogue, datasheet, bảng cấu hình, báo giá sơ bộ)...",
    feedbackPlaceholder: "Phản hồi của KH về cấu hình, giá dự toán hoặc hồ sơ pháp lý TBYT...",
    nextPlaceholder: "Đặt lịch Meeting lần 2 làm rõ kỹ thuật & điều kiện thương mại (Bước 5)",
  },
  5: {
    summaryPlaceholder: "Biên bản Meeting lần 2: chốt cấu hình thiết bị, điều khoản bảo hành, tiến độ giao hàng...",
    feedbackPlaceholder: "Yêu cầu điều chỉnh cuối cùng hoặc đề nghị chạy thử Demo máy...",
    nextPlaceholder: "Gửi thông tin cập nhật lần 2 / báo giá chính thức (Bước 6)",
  },
  6: {
    summaryPlaceholder: "Tài liệu gửi lần 2: báo giá điều chỉnh, hồ sơ CO/CQ mẫu, cam kết bảo trì...",
    feedbackPlaceholder: "Xác nhận của KH về cấu hình chốt và lịch Demo máy tại phòng Lab...",
    nextPlaceholder: "Chuyển phiếu sang bộ phận APP tổ chức Demo sản phẩm (Bước 7)",
  },
  7: {
    summaryPlaceholder: "Kết quả chạy Demo tại phòng Lab KH (mẫu test, thông số đạt, đánh giá của người vận hành)...",
    feedbackPlaceholder: "Nhận xét trực tiếp của bác sĩ/kỹ thuật viên sau khi trải nghiệm thiết bị...",
    nextPlaceholder: "Tổng hợp báo cáo kết quả & chốt đơn hàng / ký hợp đồng (Bước 8)",
  },
  8: {
    summaryPlaceholder: "Báo cáo tổng kết cơ hội: lý do trúng đơn / mất đơn, giá trị chốt, kế hoạch triển khai...",
    feedbackPlaceholder: "Ghi chú bàn giao sang quy trình Lập Báo giá (QT) / Đơn hàng (SO)...",
    nextPlaceholder: "Tạo Báo giá chính thức (QT) hoặc lưu hồ sơ chăm sóc định kỳ",
  },
};

const ORDER_TYPE_LABELS: Record<string, string> = {
  STANDARD: "Đơn hàng đặt",
  DEMO: "Đơn hàng Demo",
  RETURN_RMA: "Đơn hàng trả (RMA)",
  COMPENSATION: "Đơn hàng bù (Cần duyệt)",
};

const PIPELINE_STEPS: Record<number, string> = {
  1: "1. Tìm hiểu thông tin (Data)",
  2: "2. Gửi email",
  3: "3. Meeting lần 1",
  4: "4. Gửi thông tin 1",
  5: "5. Meeting lần 2",
  6: "6. Gửi thông tin 2",
  7: "7. Demo sản phẩm (APP)",
  8: "8. Báo cáo kết quả",
};

type SalesSubTab = "orders" | "quotations" | "customers" | "pipeline";

export function SalesModule() {
  const [subTab, setSubTab] = useState<SalesSubTab>("orders");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [customers, setCustomers] = useState<PartnerRow[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [quotations, setQuotations] = useState<QuotationRow[]>([]);
  const [orders, setOrders] = useState<SalesOrderRow[]>([]);
  const [pipeline, setPipeline] = useState<PipelineRow[]>([]);

  const [filterType, setFilterType] = useState("");
  const [filterFulfill, setFilterFulfill] = useState("");

  // Customer form + multi-contact management
  const [custCode, setCustCode] = useState("");
  const [custName, setCustName] = useState("");
  const [custTax, setCustTax] = useState("");
  const [custAddress, setCustAddress] = useState("");
  const [custPayDays, setCustPayDays] = useState("30");
  const [custContactName, setCustContactName] = useState("");
  const [custContactPos, setCustContactPos] = useState("");
  const [custContactPhone, setCustContactPhone] = useState("");
  const [custContactEmail, setCustContactEmail] = useState("");
  const [managingContactCust, setManagingContactCust] = useState<PartnerRow | null>(null);
  const [newCtName, setNewCtName] = useState("");
  const [newCtPos, setNewCtPos] = useState("");
  const [newCtPhone, setNewCtPhone] = useState("");
  const [newCtEmail, setNewCtEmail] = useState("");
  const [newCtPrimary, setNewCtPrimary] = useState(false);

  // QT/SO multi-line form
  const [docPartnerId, setDocPartnerId] = useState("");
  const [docLines, setDocLines] = useState<Array<{ productId: string; quantity: string; unitPrice: string }>>([
    { productId: "", quantity: "1", unitPrice: "0" },
  ]);
  const [docVat, setDocVat] = useState("10");
  const [soType, setSoType] = useState("STANDARD");
  const [printQt, setPrintQt] = useState<QuotationRow | null>(null);
  const [printSo, setPrintSo] = useState<SalesOrderRow | null>(null);

  // Pipeline Opportunity creation form (Bước 1 — Tìm hiểu thông tin)
  const [oppTitle, setOppTitle] = useState("");
  const [oppProdId, setOppProdId] = useState("");
  const [oppQty, setOppQty] = useState("1");
  const [oppEstVal, setOppEstVal] = useState("0");
  const [oppCloseDate, setOppCloseDate] = useState("");
  const [oppContactName, setOppContactName] = useState("");
  const [oppContactPhone, setOppContactPhone] = useState("");
  const [oppContactEmail, setOppContactEmail] = useState("");
  const [oppReqs, setOppReqs] = useState("");
  const [showNewOppForm, setShowNewOppForm] = useState(false);

  // Pipeline 2-column Workbench state
  const [selectedPipeId, setSelectedPipeId] = useState<string>("");
  const [activeStepNo, setActiveStepNo] = useState<number>(1);
  const [stepActionDate, setStepActionDate] = useState("");
  const [stepSummary, setStepSummary] = useState("");
  const [stepFeedback, setStepFeedback] = useState("");
  const [stepNextAction, setStepNextAction] = useState("");
  const [stepOutcome, setStepOutcome] = useState<"IN_PROGRESS" | "WON" | "LOST" | "ON_HOLD">("IN_PROGRESS");
  const [uploadingStepFile, setUploadingStepFile] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, pRes, qRes, oRes, pipeRes] = await Promise.all([
        fetch("/api/catalog/partners?partnerType=CUSTOMER&lookup=1"),
        fetch("/api/catalog/products?lookup=1"),
        fetch("/api/sales/quotations?pageSize=30"),
        fetch(
          `/api/sales/orders?orderType=${encodeURIComponent(filterType)}&fulfillmentStatus=${encodeURIComponent(filterFulfill)}&pageSize=30`
        ),
        fetch("/api/sales/pipeline"),
      ]);
      const httpWarning = firstHttpError(cRes, pRes, oRes, ...withoutForbidden(qRes, pipeRes));
      // SO list is the core of this module; quotations/pipeline are optional (e.g. Kho only reads SO).
      if (!oRes.ok) {
        setError(httpWarning ?? "Không thể tải dữ liệu Kinh doanh.");
        return;
      }
      const [cData, pData, qData, oData, pipeData] = await Promise.all([
        safeJson(cRes),
        safeJson(pRes),
        safeJson(qRes),
        safeJson(oRes),
        safeJson(pipeRes),
      ]);
      if (httpWarning) setError(httpWarning);
      const pipes: PipelineRow[] = pipeData.items ?? [];
      setCustomers(cData.items ?? []);
      setProducts(pData.items ?? []);
      setQuotations(qData.items ?? []);
      setOrders(oData.items ?? []);
      setPipeline(pipes);
      if (cData.items?.[0]) setDocPartnerId((prev) => prev || cData.items[0].id);
      if (pData.items?.[0]) {
        const firstProd = pData.items[0] as ProductRow;
        setDocLines((prev) =>
          prev.map((l, idx) =>
            idx === 0 && !l.productId
              ? { ...l, productId: firstProd.id, unitPrice: firstProd.defaultPrice ?? "0" }
              : l
          )
        );
        setOppProdId((prev) => prev || firstProd.id);
      }
      if (pipes.length > 0 && pipes[0]) {
        const firstId = pipes[0].id;
        setSelectedPipeId((prev) => (prev && pipes.some((p) => p.id === prev) ? prev : firstId));
      }
    } catch {
      setError("Lỗi kết nối máy chủ khi tải dữ liệu Kinh doanh.");
    } finally {
      setLoading(false);
    }
  }, [filterType, filterFulfill]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedPipe = pipeline.find((p) => p.id === selectedPipeId) ?? pipeline[0] ?? null;

  useEffect(() => {
    if (!selectedPipe) return;
    const defaultStep = selectedPipe.stepNo < 8 ? selectedPipe.stepNo + 1 : 8;
    setActiveStepNo(defaultStep);
    setStepOutcome((selectedPipe.outcome as "IN_PROGRESS" | "WON" | "LOST" | "ON_HOLD") || "IN_PROGRESS");
  }, [selectedPipe?.id, selectedPipe?.stepNo]);

  useEffect(() => {
    if (!selectedPipe) return;
    const log = selectedPipe.steps.find((s) => s.stepNo === activeStepNo);
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
      new Date()
    );
    setStepActionDate(log?.actionDate ?? today);
    setStepSummary(log?.summary ?? "");
    setStepFeedback(log?.customerFeedback ?? "");
    setStepNextAction(log?.nextAction ?? "");
  }, [selectedPipe?.id, activeStepNo, selectedPipe?.version]);

  async function uploadStepEvidence(stepId: string, file: File) {
    setUploadingStepFile(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", "SALES_PIPELINE_STEP");
      fd.append("entityId", stepId);
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Tải tệp đính kèm thất bại.");
        return;
      }
      setNotice(`Đã đính kèm tài liệu "${file.name}" vào hồ sơ bước ${activeStepNo}.`);
      await loadAll();
    } catch {
      setError("Lỗi kết nối khi tải tệp đính kèm.");
    } finally {
      setUploadingStepFile(false);
    }
  }

  async function apiAction(url: string, method: string, payload: unknown, okMsg: string): Promise<boolean> {
    if (submitting) return false;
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
        return false;
      }
      setNotice(okMsg);
      await loadAll();
      return true;
    } catch {
      setError("Mất kết nối máy chủ. Thao tác chưa được lưu.");
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  /** Clears the shared QT/SO line form after a document is created (prevents accidental duplicates). */
  function resetDocForm() {
    setDocPartnerId("");
    setDocLines([{ productId: "", quantity: "1", unitPrice: "0" }]);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["orders", "Đơn hàng (SO)"],
              ["quotations", "Báo giá (QT)"],
              ["pipeline", "Quy trình Bán hàng (8 bước)"],
              ["customers", "Khách hàng"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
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
            href={subTab === "quotations" ? "/api/sales/quotations?format=xlsx" : "/api/sales/orders?format=xlsx"}
            className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất Excel
          </a>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-[#f4f7f1]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Làm mới
          </button>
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

      {/* ORDERS TAB */}
      {subTab === "orders" && (() => {
        // Same rounding / tax logic as the server (tax-exclusive prices, VAT added on top).
        const total = computeDocumentTotals(
          docLines.map((l) => ({ quantity: Number(l.quantity) || 0, unitPrice: Number(l.unitPrice) || 0 })),
          Number(docVat) || 0,
          false
        ).grandTotal;
        return (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const validItems = docLines
                .filter((l) => l.productId && Number(l.quantity) > 0)
                .map((l) => {
                  const prod = products.find((p) => p.id === l.productId);
                  return {
                    productId: l.productId,
                    unit: prod?.unit ?? "Cái",
                    quantity: Number(l.quantity),
                    unitPrice: Number(l.unitPrice) || 0,
                  };
                });
              if (validItems.length === 0) {
                setError("Cần ít nhất 1 dòng sản phẩm hợp lệ.");
                return;
              }
              const ok = await apiAction(
                "/api/sales/orders",
                "POST",
                {
                  mode: "create",
                  partnerId: docPartnerId,
                  orderType: soType,
                  vatRate: Number(docVat),
                  items: validItems,
                },
                `Đã tạo đơn hàng SO mới (${validItems.length} dòng sản phẩm).`
              );
              if (ok) resetDocForm();
            }}
            className="space-y-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className="grid gap-2 md:grid-cols-4">
              <select value={docPartnerId} onChange={(e) => setDocPartnerId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
                <option value="">-- Chọn Khách hàng --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
                ))}
              </select>
              <select value={soType} onChange={(e) => setSoType(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                {Object.entries(ORDER_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <select value={docVat} onChange={(e) => setDocVat(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="0">VAT 0%</option>
                <option value="5">VAT 5% (TBYT)</option>
                <option value="8">VAT 8%</option>
                <option value="10">VAT 10%</option>
              </select>
            </div>

            <div className="space-y-1.5">
              {docLines.map((line, idx) => (
                <div key={idx} className="grid gap-2 md:grid-cols-12">
                  <select
                    value={line.productId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      const prod = products.find((p) => p.id === pid);
                      setDocLines((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? {
                                ...x,
                                productId: pid,
                                unitPrice:
                                  soType === "DEMO" || soType === "COMPENSATION"
                                    ? "0"
                                    : (prod?.defaultPrice ?? x.unitPrice),
                              }
                            : x
                        )
                      );
                    }}
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-6"
                  >
                    <option value="">-- Chọn hàng / dịch vụ --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    value={line.quantity}
                    onChange={(e) =>
                      setDocLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x))
                      )
                    }
                    placeholder="SL"
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2"
                  />
                  <input
                    type="number"
                    min="0"
                    value={line.unitPrice}
                    onChange={(e) =>
                      setDocLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x))
                      )
                    }
                    placeholder="Đơn giá (0đ OK)"
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-3"
                  />
                  <button
                    type="button"
                    disabled={docLines.length <= 1}
                    onClick={() => setDocLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex items-center justify-center rounded-md border border-[#dce3d5] text-[#526071] hover:bg-red-50 hover:text-red-700 disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  setDocLines((prev) => [
                    ...prev,
                    {
                      productId: products[0]?.id ?? "",
                      quantity: "1",
                      unitPrice: products[0]?.defaultPrice ?? "0",
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2.5 py-1 text-xs font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm dòng hàng
              </button>
              <div className="flex items-center gap-3">
                <span className="text-xs text-[#526071]">
                  Tổng cộng (gồm VAT {docVat}%):{" "}
                  <strong className="font-mono text-[#3e5629]">
                    {Math.round(total).toLocaleString("vi-VN")} ₫
                  </strong>
                </span>
                <button
                  type="submit"
                  disabled={submitting || !docPartnerId}
                  className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Lập SO
                </button>
              </div>
            </div>
          </form>

          <div className="flex flex-wrap gap-2">
            <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="rounded-md border border-[#dce3d5] bg-white px-2.5 py-1 text-xs">
              <option value="">Tất cả loại đơn</option>
              {Object.entries(ORDER_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select value={filterFulfill} onChange={(e) => setFilterFulfill(e.target.value)} className="rounded-md border border-[#dce3d5] bg-white px-2.5 py-1 text-xs">
              <option value="">Tất cả trạng thái giao</option>
              <option value="UNDELIVERED">Chưa giao</option>
              <option value="PARTIAL">Giao một phần</option>
              <option value="DELIVERED">Đã giao đủ</option>
              <option value="CANCELED">Đã hủy</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã SO</th>
                  <th className="px-3 py-2">Khách hàng / Sản phẩm</th>
                  <th className="px-3 py-2">Loại đơn</th>
                  <th className="px-3 py-2">Duyệt / Giao hàng</th>
                  <th className="px-3 py-2 text-right">Tổng tiền</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {orders.map((o) => {
                  const appBadge = APPROVAL_LABELS[o.approvalStatus] ?? {
                    label: o.approvalStatus,
                    cls: "bg-slate-100 text-slate-600",
                  };
                  const fulBadge =
                    o.orderType === "RETURN_RMA" && o.fulfillmentStatus === "UNDELIVERED"
                      ? { label: "Chờ QC kiểm định RMA", cls: "bg-amber-100 text-amber-800" }
                      : (FULFILL_LABELS[o.fulfillmentStatus] ?? {
                          label: o.fulfillmentStatus,
                          cls: "bg-slate-100 text-slate-600",
                        });
                  const canCreateLsx =
                    o.fulfillmentStatus === "UNDELIVERED" &&
                    o.orderType !== "RETURN_RMA" &&
                    o.approvalStatus !== "PENDING" &&
                    o.approvalStatus !== "REJECTED";
                  const canCancel =
                    !o.isLocked &&
                    o.fulfillmentStatus === "UNDELIVERED";

                  return (
                  <tr key={o.id} className="hover:bg-[#f8faf6]">
                    <td className="px-3 py-2 font-mono font-semibold">{o.code}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{o.partnerName}</div>
                      <div className="text-[10px] text-[#526071]">
                        {o.items.map((i) => `${i.sku} × ${Number(i.quantity)}`).join(", ")}
                      </div>
                    </td>
                    <td className="px-3 py-2">{ORDER_TYPE_LABELS[o.orderType] ?? o.orderType}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {o.approvalStatus !== "NOT_REQUIRED" && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${appBadge.cls}`}>
                            {appBadge.label}
                          </span>
                        )}
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${fulBadge.cls}`}>
                          {fulBadge.label}
                        </span>
                      </div>
                      {o.statusReason && (o.approvalStatus === "REJECTED" || o.fulfillmentStatus === "CANCELED") && (
                        <div className="mt-1 text-[10px] text-red-700">Lý do: {o.statusReason}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(o.grandTotal).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintSo(o)}
                          className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                        >
                          <Printer className="h-3 w-3" /> Xem / In
                        </button>
                        {o.approvalStatus === "PENDING" && (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiAction(
                                  `/api/sales/orders/${o.id}`,
                                  "PATCH",
                                  { action: "approve", version: o.version },
                                  `Đã duyệt đơn ${o.code}.`
                                )
                              }
                              className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white"
                            >
                              Duyệt
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => {
                                const reason = window.prompt(`Nhập lý do từ chối đơn ${o.code}:`);
                                if (!reason || reason.trim().length < 2) return;
                                void apiAction(
                                  `/api/sales/orders/${o.id}`,
                                  "PATCH",
                                  { action: "reject", version: o.version, reason: reason.trim() },
                                  `Đã từ chối đơn ${o.code}.`
                                );
                              }}
                              className="inline-flex items-center gap-0.5 rounded border border-red-300 px-2 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              <XCircle className="h-3 w-3" /> Từ chối
                            </button>
                          </>
                        )}
                        {canCreateLsx && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              void apiAction(
                                "/api/mrp/analyze",
                                "POST",
                                { action: "create_lsx_from_so", salesOrderId: o.id },
                                `Đã tạo Lệnh sản xuất (LSX) liên kết đơn ${o.code}.`
                              )
                            }
                            className="rounded bg-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                          >
                            Lập LSX
                          </button>
                        )}
                        {canCancel && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              const reason = window.prompt(`Nhập lý do hủy đơn ${o.code}:`);
                              if (!reason || reason.trim().length < 2) return;
                              void apiAction(
                                `/api/sales/orders/${o.id}`,
                                "PATCH",
                                { action: "cancel", version: o.version, reason: reason.trim() },
                                `Đã hủy đơn ${o.code}.`
                              );
                            }}
                            className="rounded border border-red-200 px-2 py-0.5 text-[11px] text-red-700 hover:bg-red-50"
                          >
                            Hủy
                          </button>
                        )}
                        {o.orderType !== "RETURN_RMA" && (
                          <button
                            type="button"
                            disabled={submitting}
                            title="Tạo đơn hàng mới lặp lại cùng danh mục hàng của đơn này"
                            onClick={() =>
                              void apiAction(
                                "/api/sales/orders",
                                "POST",
                                { mode: "duplicate", sourceOrderId: o.id },
                                `Đã nhân đôi ${o.code} thành mã SO mới.`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded border border-[#dce3d5] px-2 py-0.5 text-[11px] hover:bg-[#f4f7f1]"
                          >
                            <Copy className="h-3 w-3" /> Copy SO
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Official A4 Sales Order Detail / Print Preview */}
          {printSo && (
            <div className="rounded-xl border-2 border-[#3e5629] bg-white p-6 shadow-sm">
              <div className="no-print mb-4 flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Chi tiết &amp; Bản in A4 — Đơn hàng {printSo.code} ({ORDER_TYPE_LABELS[printSo.orderType] ?? printSo.orderType})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white"
                  >
                    <Printer className="h-3.5 w-3.5" /> In / Lưu PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintSo(null)}
                    className="rounded border border-[#dce3d5] px-3 py-1 text-xs"
                  >
                    Đóng
                  </button>
                </div>
              </div>
              <div className="space-y-3 text-xs text-[#121826]">
                <div className="flex items-start justify-between border-b-2 border-[#3e5629] pb-2">
                  <div>
                    <div className="text-base font-bold text-[#3e5629]">CÔNG TY TNHH KHOA HỌC LỘC GIANG</div>
                    <div className="text-[11px] text-[#526071]">
                      53 Đường 26, P. An Lạc, TP.HCM • Hotline: (+84) 963 160 771
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-bold text-[#3e5629]">XÁC NHẬN ĐƠN HÀNG (SO)</div>
                    <div className="font-mono font-semibold">Số: {printSo.code}</div>
                  </div>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <div><strong>Khách hàng:</strong> {printSo.partnerName}</div>
                  <div><strong>Loại đơn:</strong> {ORDER_TYPE_LABELS[printSo.orderType] ?? printSo.orderType}</div>
                </div>
                {printSo.orderType === "RETURN_RMA" && (
                  <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                    <strong>Quy trình RMA:</strong> Đơn hàng khách trả này được xử lý tại phân hệ{" "}
                    <strong>QC → QC Hàng khách trả (RMA)</strong> để kiểm định trước khi lập Phiếu nhập kho.
                  </div>
                )}
                <table className="w-full border-collapse border border-[#dce3d5] text-xs">
                  <thead className="bg-[#f4f7f1] text-[#3e5629]">
                    <tr>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-center">STT</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5">Thiết bị / Cấu hình &amp; Phụ kiện</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-right">SL</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-right">Đơn giá</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-right">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printSo.items.map((it, i) => (
                      <tr key={i}>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-center align-top">{i + 1}</td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 align-top">
                          <div className="font-bold">{it.sku} — {it.productName}</div>
                          {it.manufacturer && (
                            <div className="text-[10px] text-[#526071]">
                              Hãng SX: {it.manufacturer}{it.originCountry ? ` • Xuất xứ: ${it.originCountry}` : ""} • BH {it.warrantyMonths ?? 12} tháng
                            </div>
                          )}
                          {it.specs && (
                            <pre className="mt-1 whitespace-pre-wrap font-sans text-[10px] text-[#334155]">
                              {it.specs}
                            </pre>
                          )}
                          {it.standardAccessories && (
                            <div className="mt-1 rounded bg-[#f8faf6] p-1.5 text-[10px] text-[#3e5629]">
                              <strong>Phụ kiện kèm theo:</strong>
                              <pre className="whitespace-pre-wrap font-sans text-[#334155]">
                                {it.standardAccessories}
                              </pre>
                            </div>
                          )}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-right align-top font-mono">
                          {Number(it.quantity)}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-right align-top font-mono">
                          {Number(it.unitPrice).toLocaleString("vi-VN")}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-right align-top font-mono">
                          {(Number(it.quantity) * Number(it.unitPrice)).toLocaleString("vi-VN")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="text-right text-sm font-bold text-[#3e5629]">
                  Tổng giá trị đơn hàng: {Number(printSo.grandTotal).toLocaleString("vi-VN")} đ
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* QUOTATIONS TAB */}
      {subTab === "quotations" && (() => {
        // Same rounding / tax logic as the server (tax-exclusive prices, VAT added on top).
        const total = computeDocumentTotals(
          docLines.map((l) => ({ quantity: Number(l.quantity) || 0, unitPrice: Number(l.unitPrice) || 0 })),
          Number(docVat) || 0,
          false
        ).grandTotal;
        return (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const validItems = docLines
                .filter((l) => l.productId && Number(l.quantity) > 0)
                .map((l) => {
                  const prod = products.find((p) => p.id === l.productId);
                  return {
                    productId: l.productId,
                    unit: prod?.unit ?? "Cái",
                    quantity: Number(l.quantity),
                    unitPrice: Number(l.unitPrice) || 0,
                  };
                });
              if (validItems.length === 0) {
                setError("Cần ít nhất 1 dòng sản phẩm hợp lệ.");
                return;
              }
              const ok = await apiAction(
                "/api/sales/quotations",
                "POST",
                {
                  mode: "create",
                  partnerId: docPartnerId,
                  vatRate: Number(docVat),
                  items: validItems,
                },
                `Đã tạo báo giá QT mới (${validItems.length} dòng sản phẩm).`
              );
              if (ok) resetDocForm();
            }}
            className="no-print space-y-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className="grid gap-2 md:grid-cols-3">
              <select value={docPartnerId} onChange={(e) => setDocPartnerId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
                <option value="">-- Chọn Khách hàng --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
                ))}
              </select>
              <select value={docVat} onChange={(e) => setDocVat(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="0">Thuế VAT 0%</option>
                <option value="5">Thuế VAT 5% (TBYT)</option>
                <option value="8">Thuế VAT 8%</option>
                <option value="10">Thuế VAT 10%</option>
              </select>
            </div>

            <div className="space-y-1.5">
              {docLines.map((line, idx) => (
                <div key={idx} className="grid gap-2 md:grid-cols-12">
                  <select
                    value={line.productId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      const prod = products.find((p) => p.id === pid);
                      setDocLines((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? { ...x, productId: pid, unitPrice: prod?.defaultPrice ?? x.unitPrice }
                            : x
                        )
                      );
                    }}
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-6"
                  >
                    <option value="">-- Chọn thiết bị / phụ kiện / dịch vụ --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    value={line.quantity}
                    onChange={(e) =>
                      setDocLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x))
                      )
                    }
                    placeholder="SL"
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2"
                  />
                  <input
                    type="number"
                    min="0"
                    value={line.unitPrice}
                    onChange={(e) =>
                      setDocLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x))
                      )
                    }
                    placeholder="Đơn giá"
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-3"
                  />
                  <button
                    type="button"
                    disabled={docLines.length <= 1}
                    onClick={() => setDocLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex items-center justify-center rounded-md border border-[#dce3d5] text-[#526071] hover:bg-red-50 hover:text-red-700 disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  setDocLines((prev) => [
                    ...prev,
                    {
                      productId: products[0]?.id ?? "",
                      quantity: "1",
                      unitPrice: products[0]?.defaultPrice ?? "0",
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2.5 py-1 text-xs font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm dòng báo giá
              </button>
              <div className="flex items-center gap-3">
                <span className="text-xs text-[#526071]">
                  Tổng báo giá (gồm VAT {docVat}%):{" "}
                  <strong className="font-mono text-[#3e5629]">
                    {Math.round(total).toLocaleString("vi-VN")} ₫
                  </strong>
                </span>
                <button
                  type="submit"
                  disabled={submitting || !docPartnerId}
                  className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Lập QT
                </button>
              </div>
            </div>
          </form>

          <div className="no-print overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã QT</th>
                  <th className="px-3 py-2">Khách hàng / Hạng mục</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Tổng tiền (gồm VAT)</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {quotations.map((q) => (
                  <tr key={q.id} className="hover:bg-[#f8faf6]">
                    <td className="px-3 py-2 font-mono font-semibold">{q.code}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{q.partnerName}</div>
                      <div className="text-[10px] text-[#526071]">
                        {q.items.map((i) => `${i.sku} × ${Number(i.quantity)}`).join(", ")}
                      </div>
                    </td>
                    <td className="px-3 py-2">{q.status}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(q.grandTotal).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintQt(q)}
                          className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                        >
                          <Printer className="h-3 w-3" /> In A4
                        </button>
                        {!["ACCEPTED", "REJECTED", "EXPIRED", "CANCELED"].includes(q.status) && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void apiAction(
                              "/api/sales/orders",
                              "POST",
                              { mode: "from_quotation", quotationId: q.id, orderType: "STANDARD" },
                              `Đã chuyển ${q.code} thành Đơn hàng SO.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-white"
                        >
                          <ArrowRight className="h-3 w-3" /> Lên SO
                        </button>
                        )}
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void apiAction(
                              "/api/sales/quotations",
                              "POST",
                              { mode: "duplicate", sourceQuotationId: q.id },
                              `Đã nhân đôi ${q.code} thành mã QT mới.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#dce3d5] px-2 py-0.5 text-[11px] hover:bg-[#f4f7f1]"
                        >
                          <Copy className="h-3 w-3" /> Copy QT
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Official A4 Quotation Print Preview */}
          {printQt && (
            <div className="rounded-xl border-2 border-[#3e5629] bg-white p-6 shadow-sm">
              <div className="no-print mb-4 flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Bản xem trước In A4 — Báo giá {printQt.code}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white"
                  >
                    <Printer className="h-3.5 w-3.5" /> In / Lưu PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintQt(null)}
                    className="rounded border border-[#dce3d5] px-3 py-1 text-xs"
                  >
                    Đóng
                  </button>
                </div>
              </div>

              <div className="space-y-4 text-xs text-[#121826]">
                <div className="flex items-start justify-between border-b-2 border-[#3e5629] pb-3">
                  <div>
                    <div className="text-base font-bold text-[#3e5629]">
                      CÔNG TY TNHH KHOA HỌC LỘC GIANG
                    </div>
                    <div className="text-[11px] font-semibold text-[#526071]">
                      LOC GIANG SCIENCE CO., LTD.
                    </div>
                    <div className="mt-1 text-[11px] text-[#526071]">
                      Trụ sở: 53 Đường 26, Phường An Lạc, TP. Hồ Chí Minh • Hotline: (+84) 963 160 771
                    </div>
                    <div className="text-[11px] text-[#526071]">
                      Nhà máy: Lô CNOI.I, Đường T5-2, KCN Lộc Giang, Tỉnh Tây Ninh • info@locgiangscience.com
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-bold text-[#3e5629]">BẢNG BÁO GIÁ</div>
                    <div className="font-mono font-semibold">Số: {printQt.code}</div>
                  </div>
                </div>

                <div>
                  <strong>Kính gửi:</strong> {printQt.partnerName}
                </div>

                <table className="w-full border-collapse border border-[#dce3d5] text-xs">
                  <thead className="bg-[#f4f7f1] text-[#3e5629]">
                    <tr>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-center">STT</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5">Mã hàng</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5">
                        Tên thiết bị, Thông số kỹ thuật &amp; Phụ kiện kèm theo
                      </th>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-right">SL</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-right">Đơn giá (VNĐ)</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-right">Thành tiền (VNĐ)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printQt.items.map((it, i) => (
                      <tr key={i}>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-center align-top">
                          {i + 1}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 align-top font-mono font-semibold">
                          {it.sku}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 align-top">
                          <div className="font-bold text-[#121826]">{it.productName}</div>
                          {(it.manufacturer || it.originCountry) && (
                            <div className="mt-0.5 text-[11px] text-[#526071]">
                              {it.manufacturer && <>Hãng SX: <strong>{it.manufacturer}</strong></>}
                              {it.originCountry && <> • Xuất xứ: <strong>{it.originCountry}</strong></>}
                              {" "}• Bảo hành: <strong>{it.warrantyMonths ?? 12} tháng</strong>
                            </div>
                          )}
                          {it.specs && (
                            <div className="mt-1.5">
                              <div className="text-[10px] font-bold uppercase text-[#3e5629]">
                                Thông số kỹ thuật chính:
                              </div>
                              <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-[#334155]">
                                {it.specs}
                              </pre>
                            </div>
                          )}
                          {it.standardAccessories && (
                            <div className="mt-1.5 rounded bg-[#f8faf6] p-2">
                              <div className="text-[10px] font-bold uppercase text-[#3e5629]">
                                Cấu hình cung cấp &amp; Phụ kiện tiêu chuẩn kèm theo:
                              </div>
                              <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-[#334155]">
                                {it.standardAccessories}
                              </pre>
                            </div>
                          )}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-right align-top font-mono">
                          {Number(it.quantity)}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-right align-top font-mono">
                          {Number(it.unitPrice).toLocaleString("vi-VN")}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-right align-top font-mono font-semibold">
                          {(Number(it.quantity) * Number(it.unitPrice)).toLocaleString("vi-VN")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="ml-auto max-w-xs space-y-1 text-right">
                  <div>
                    Tạm tính: <strong className="font-mono">{Number(printQt.subtotal).toLocaleString("vi-VN")} đ</strong>
                  </div>
                  <div>
                    Thuế VAT ({Number(printQt.vatRate)}%):{" "}
                    <strong className="font-mono">{Number(printQt.vatAmount).toLocaleString("vi-VN")} đ</strong>
                  </div>
                  <div className="border-t border-[#3e5629] pt-1 text-sm font-bold text-[#3e5629]">
                    Tổng thanh toán: {Number(printQt.grandTotal).toLocaleString("vi-VN")} đ
                  </div>
                </div>

                <div className="rounded bg-[#f8faf6] p-2.5 text-[11px] text-[#526071]">
                  <strong>Điều khoản thương mại:</strong> Hiệu lực báo giá 30 ngày • Bảo hành chính
                  hãng 12 tháng theo tiêu chuẩn ISO 13485 • Kèm chứng nhận xuất xưởng CO/CQ &amp; hướng
                  dẫn vận hành tại phòng Lab.
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* PIPELINE 8 STEPS TAB — CRM OPPORTUNITY + STAGE-GATE WORKBENCH */}
      {subTab === "pipeline" && (
        <div className="space-y-3">
          {/* Header action bar + collapsible Opportunity Init Form */}
          <div className="rounded-xl border border-[#dce3d5] bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-[#121826]">
                  Hồ sơ Cơ hội & Quy trình Bán hàng 8 bước (CRM Stage-Gate)
                </h3>
                <p className="text-[11px] text-[#526071]">
                  Ghi nhận đầy đủ sản phẩm mục tiêu, nhu cầu kỹ thuật, đầu mối KH, nhật ký trao đổi &
                  tài liệu minh chứng ở từng bước 1 → 8.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewOppForm((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
              >
                <Plus className="h-3.5 w-3.5" />
                {showNewOppForm ? "Thu gọn biểu mẫu" : "Khởi tạo Cơ hội mới (Bước 1)"}
              </button>
            </div>

            {showNewOppForm && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiAction(
                    "/api/sales/pipeline",
                    "POST",
                    {
                      partnerId: docPartnerId,
                      opportunityTitle: oppTitle,
                      productId: oppProdId || null,
                      requestedQty: Number(oppQty) || 1,
                      estimatedValue: Number(oppEstVal) || 0,
                      expectedCloseDate: oppCloseDate || null,
                      contactPerson: oppContactName || null,
                      contactPhone: oppContactPhone || null,
                      contactEmail: oppContactEmail || null,
                      customerRequirements: oppReqs || null,
                    },
                    `Đã khởi tạo cơ hội "${oppTitle}" (Bước 1: Tìm hiểu thông tin).`
                  );
                  setOppTitle("");
                  setOppQty("1");
                  setOppEstVal("0");
                  setOppCloseDate("");
                  setOppContactName("");
                  setOppContactPhone("");
                  setOppContactEmail("");
                  setOppReqs("");
                  setShowNewOppForm(false);
                }}
                className="mt-3 grid gap-2.5 border-t border-[#eef2ea] pt-3 md:grid-cols-6"
              >
                <div className="md:col-span-2">
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Khách hàng *
                  </label>
                  <select
                    value={docPartnerId}
                    onChange={(e) => setDocPartnerId(e.target.value)}
                    required
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  >
                    <option value="">-- Chọn Khách hàng --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Tên cơ hội / Dự án bán hàng *
                  </label>
                  <input
                    value={oppTitle}
                    onChange={(e) => setOppTitle(e.target.value)}
                    required
                    placeholder="VD: Trang bị hệ thống PCR 96 giếng Khoa SHPT"
                    className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Sản phẩm / Thiết bị chào bán
                  </label>
                  <select
                    value={oppProdId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setOppProdId(pid);
                      const prod = products.find((p) => p.id === pid);
                      if (prod) {
                        const qty = Number(oppQty) || 1;
                        setOppEstVal(String(Number(prod.defaultPrice) * qty));
                      }
                    }}
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  >
                    <option value="">-- Thiết bị / Giải pháp theo yêu cầu --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Số lượng dự kiến
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={oppQty}
                    onChange={(e) => {
                      setOppQty(e.target.value);
                      const prod = products.find((p) => p.id === oppProdId);
                      if (prod) {
                        setOppEstVal(String(Number(prod.defaultPrice) * (Number(e.target.value) || 1)));
                      }
                    }}
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Giá trị dự kiến (VNĐ)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={oppEstVal}
                    onChange={(e) => setOppEstVal(e.target.value)}
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Dự kiến chốt đơn
                  </label>
                  <input
                    type="date"
                    value={oppCloseDate}
                    onChange={(e) => setOppCloseDate(e.target.value)}
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Người liên hệ (KH)
                  </label>
                  <input
                    value={oppContactName}
                    onChange={(e) => setOppContactName(e.target.value)}
                    placeholder="BS / TS / Trưởng khoa..."
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Điện thoại liên hệ
                  </label>
                  <input
                    value={oppContactPhone}
                    onChange={(e) => setOppContactPhone(e.target.value)}
                    placeholder="09xx xxx xxx"
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Email liên hệ
                  </label>
                  <input
                    type="email"
                    value={oppContactEmail}
                    onChange={(e) => setOppContactEmail(e.target.value)}
                    placeholder="contact@hospital.vn"
                    className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                  />
                </div>

                <div className="md:col-span-5">
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Yêu cầu kỹ thuật / Cấu hình / Ngân sách / Tiến độ của Khách hàng (Thông tin Bước 1)
                  </label>
                  <textarea
                    rows={2}
                    value={oppReqs}
                    onChange={(e) => setOppReqs(e.target.value)}
                    placeholder="Ghi rõ yêu cầu công suất, tiêu chuẩn ISO/TBYT, ngân sách dự kiến, đối thủ cạnh tranh hoặc thời điểm giải ngân..."
                    className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={submitting || !docPartnerId || !oppTitle.trim()}
                    className="w-full rounded-md bg-[#3e5629] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                  >
                    Lưu & Khởi tạo
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* 2-Column CRM Workbench */}
          {pipeline.length === 0 ? (
            <div className="rounded-xl border border-[#dce3d5] bg-white px-4 py-8 text-center text-xs text-[#526071]">
              Chưa có cơ hội bán hàng nào. Nhấn &quot;Khởi tạo Cơ hội mới (Bước 1)&quot; ở trên để
              ghi nhận khách hàng, thiết bị chào bán và yêu cầu kỹ thuật.
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-12">
              {/* LEFT: Opportunities List */}
              <div className="space-y-2 lg:col-span-4">
                {pipeline.map((a) => {
                  const isSel = selectedPipe?.id === a.id;
                  const outInfo = OUTCOME_LABELS[a.outcome] ?? {
                    label: "Đang theo dõi",
                    cls: "bg-blue-50 text-blue-700",
                  };
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setSelectedPipeId(a.id)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        isSel
                          ? "border-[#3e5629] bg-[#f4f7f1] shadow-xs"
                          : "border-[#dce3d5] bg-white hover:border-[#9eb18c]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[11px] font-bold text-[#3e5629]">
                          {a.code ?? "OPP-LEGACY"}
                        </span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${outInfo.cls}`}>
                          {outInfo.label}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-bold text-[#121826]">
                        {a.opportunityTitle || a.partnerName}
                      </div>
                      <div className="text-[11px] text-[#526071]">{a.partnerName}</div>
                      {a.sku && (
                        <div className="mt-1 text-[11px] text-[#3e5629]">
                          SP: <strong>{a.sku}</strong> × {Number(a.requestedQty)}{" "}
                          {Number(a.estimatedValue) > 0 && (
                            <span className="text-[#526071]">
                              • {Number(a.estimatedValue).toLocaleString("vi-VN")} ₫
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#526071]">
                        <span>Tiến độ: Bước {a.stepNo}/8</span>
                        <span>{PIPELINE_STEPS[a.stepNo]?.replace(/^\d+\.\s*/, "")}</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* RIGHT: Selected Opportunity Details + 8-Step Stage-Gate Dossier */}
              {selectedPipe && (() => {
                const currentStepLog = selectedPipe.steps.find((s) => s.stepNo === activeStepNo);
                const hint = STEP_HINTS[activeStepNo] ?? {
                  summaryPlaceholder: "Ghi nhận kết quả thực hiện bước này...",
                  feedbackPlaceholder: "Phản hồi từ khách hàng...",
                  nextPlaceholder: "Kế hoạch hành động tiếp theo...",
                };
                const isNextToAdvance = activeStepNo === selectedPipe.stepNo + 1 && selectedPipe.stepNo < 8;
                const isFutureLocked = activeStepNo > selectedPipe.stepNo + 1;

                return (
                  <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4 lg:col-span-8">
                    {/* Opportunity Profile Summary */}
                    <div className="rounded-lg border border-[#dce3d5] bg-[#f8faf6] p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[#3e5629]">
                              {selectedPipe.code ?? "OPP"}
                            </span>
                            <h4 className="text-sm font-bold text-[#121826]">
                              {selectedPipe.opportunityTitle || selectedPipe.partnerName}
                            </h4>
                          </div>
                          <p className="text-xs text-[#526071]">
                            Khách hàng: <strong className="text-[#121826]">{selectedPipe.partnerName}</strong>
                            {selectedPipe.contactPerson && (
                              <>
                                {" "}• Liên hệ: <strong>{selectedPipe.contactPerson}</strong>
                                {selectedPipe.contactPhone && ` (${selectedPipe.contactPhone})`}
                                {selectedPipe.contactEmail && ` • ${selectedPipe.contactEmail}`}
                              </>
                            )}
                          </p>
                        </div>
                        <div className="text-right text-xs">
                          <div className="font-mono font-bold text-[#3e5629]">
                            {Number(selectedPipe.estimatedValue).toLocaleString("vi-VN")} ₫
                          </div>
                          {selectedPipe.expectedCloseDate && (
                            <div className="text-[11px] text-[#526071]">
                              Dự kiến chốt: {selectedPipe.expectedCloseDate}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 grid gap-2 border-t border-[#e4eadf] pt-2 text-[11px] md:grid-cols-2">
                        <div>
                          <span className="font-semibold text-[#3e5629]">Sản phẩm / Thiết bị chào bán:</span>{" "}
                          {selectedPipe.sku ? (
                            <span>
                              <strong>{selectedPipe.sku}</strong> — {selectedPipe.productName} (SL:{" "}
                              {Number(selectedPipe.requestedQty)} {selectedPipe.productUnit ?? ""})
                            </span>
                          ) : (
                            <span className="italic text-[#526071]">Theo yêu cầu riêng</span>
                          )}
                        </div>
                        <div>
                          <span className="font-semibold text-[#3e5629]">Yêu cầu KH:</span>{" "}
                          <span>{selectedPipe.customerRequirements || selectedPipe.notes || "Chưa cập nhật"}</span>
                        </div>
                      </div>
                    </div>

                    {/* Interactive 8-Step Stepper */}
                    <div className="grid grid-cols-4 gap-1.5 md:grid-cols-8">
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => {
                        const done = s <= selectedPipe.stepNo;
                        const active = s === activeStepNo;
                        const isNext = s === selectedPipe.stepNo + 1;
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setActiveStepNo(s)}
                            title={PIPELINE_STEPS[s]}
                            className={`rounded px-1.5 py-1.5 text-center text-[10px] font-semibold transition ${
                              active
                                ? "ring-2 ring-[#3e5629] ring-offset-1 " +
                                  (done ? "bg-[#3e5629] text-white" : "bg-amber-50 text-[#3e5629]")
                                : done
                                  ? "bg-[#3e5629] text-white opacity-90 hover:opacity-100"
                                  : isNext
                                    ? "border border-dashed border-[#3e5629] bg-white text-[#3e5629]"
                                    : "bg-[#f4f7f1] text-[#526071]"
                            }`}
                          >
                            {PIPELINE_STEPS[s]?.replace(/^\d+\.\s*/, `B${s}: `)}
                          </button>
                        );
                      })}
                    </div>

                    {/* Active Step Work Panel */}
                    <div className="space-y-3 rounded-lg border border-[#dce3d5] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ea] pb-2">
                        <div>
                          <span className="text-xs font-bold text-[#3e5629]">
                            {PIPELINE_STEPS[activeStepNo]}
                          </span>
                          <span className="ml-2 rounded bg-[#f4f7f1] px-2 py-0.5 text-[10px] font-semibold text-[#526071]">
                            {activeStepNo <= selectedPipe.stepNo
                              ? "ĐÃ GHI NHẬN"
                              : isNextToAdvance
                                ? "BƯỚC TIẾP THEO CẦN THỰC HIỆN"
                                : "CHƯA TỚI BƯỚC NÀY"}
                          </span>
                        </div>

                        {/* Cross-module action shortcuts */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeStepNo === 7 && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiAction(
                                  "/api/app/tickets",
                                  "POST",
                                  {
                                    ticketType: "DEMO",
                                    partnerId: selectedPipe.partnerId,
                                    productId: selectedPipe.productId || null,
                                    notes: `Yêu cầu Demo từ cơ hội ${selectedPipe.code ?? ""} — ${selectedPipe.opportunityTitle ?? ""}`,
                                  },
                                  "Đã tạo Phiếu Demo sang bộ phận Application (APP)!"
                                )
                              }
                              className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                            >
                              <FlaskConical className="h-3 w-3" /> Tạo phiếu Demo (APP)
                            </button>
                          )}
                          {activeStepNo === 8 && (
                            <button
                              type="button"
                              onClick={() => {
                                setDocPartnerId(selectedPipe.partnerId);
                                if (selectedPipe.productId) {
                                  const prod = products.find((p) => p.id === selectedPipe.productId);
                                  setDocLines([
                                    {
                                      productId: selectedPipe.productId,
                                      quantity: String(Number(selectedPipe.requestedQty) || 1),
                                      unitPrice: prod?.defaultPrice ?? "0",
                                    },
                                  ]);
                                }
                                setSubTab("quotations");
                                setNotice(
                                  `Đã điền sẵn thông tin từ ${selectedPipe.code ?? "cơ hội"} sang biểu mẫu Báo giá (QT).`
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                            >
                              <FileText className="h-3 w-3" /> Lập Báo giá (QT) ngay
                            </button>
                          )}
                        </div>
                      </div>

                      {isFutureLocked ? (
                        <div className="rounded-md bg-amber-50 p-3 text-xs text-amber-800">
                          Cần hoàn tất <strong>Bước {selectedPipe.stepNo + 1}</strong> trước khi thực
                          hiện Bước {activeStepNo}. Hãy bấm chọn Bước {selectedPipe.stepNo + 1} ở thanh
                          phía trên.
                        </div>
                      ) : (
                        <>
                          <div className="grid gap-2.5 md:grid-cols-3">
                            <div>
                              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                                Ngày thực hiện
                              </label>
                              <input
                                type="date"
                                value={stepActionDate}
                                onChange={(e) => setStepActionDate(e.target.value)}
                                className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                              />
                            </div>
                            {activeStepNo === 8 && (
                              <div className="md:col-span-2">
                                <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                                  Kết quả cuối cùng của Cơ hội
                                </label>
                                <select
                                  value={stepOutcome}
                                  onChange={(e) =>
                                    setStepOutcome(
                                      e.target.value as "IN_PROGRESS" | "WON" | "LOST" | "ON_HOLD"
                                    )
                                  }
                                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-semibold"
                                >
                                  <option value="IN_PROGRESS">Đang theo dõi</option>
                                  <option value="WON">Trúng đơn hàng (WON)</option>
                                  <option value="LOST">Không đạt / Mất đơn (LOST)</option>
                                  <option value="ON_HOLD">Tạm hoãn chờ ngân sách (ON_HOLD)</option>
                                </select>
                              </div>
                            )}
                          </div>

                          <div>
                            <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                              Kết quả thực hiện / Nội dung trao đổi (Bắt buộc khi chuyển bước) *
                            </label>
                            <textarea
                              rows={3}
                              value={stepSummary}
                              onChange={(e) => setStepSummary(e.target.value)}
                              placeholder={hint.summaryPlaceholder}
                              className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                            />
                          </div>

                          <div className="grid gap-2.5 md:grid-cols-2">
                            <div>
                              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                                Phản hồi / Yêu cầu phát sinh từ Khách hàng
                              </label>
                              <textarea
                                rows={2}
                                value={stepFeedback}
                                onChange={(e) => setStepFeedback(e.target.value)}
                                placeholder={hint.feedbackPlaceholder}
                                className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                                Kế hoạch hành động tiếp theo
                              </label>
                              <textarea
                                rows={2}
                                value={stepNextAction}
                                onChange={(e) => setStepNextAction(e.target.value)}
                                placeholder={hint.nextPlaceholder}
                                className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                              />
                            </div>
                          </div>

                          {/* Evidence / Document Attachment per Step */}
                          {currentStepLog && (
                            <div className="rounded-md border border-dashed border-[#dce3d5] bg-[#fafcf8] p-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#3e5629]">
                                  <Paperclip className="h-3.5 w-3.5" /> Tài liệu đính kèm Bước{" "}
                                  {activeStepNo} (Catalogue, Biên bản họp, Yêu cầu KH, Báo giá...)
                                </span>
                                <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] bg-white px-2 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                                  <Upload className="h-3 w-3" />
                                  {uploadingStepFile ? "Đang tải..." : "Đính kèm tệp"}
                                  <input
                                    type="file"
                                    className="hidden"
                                    disabled={uploadingStepFile}
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) void uploadStepEvidence(currentStepLog.id, f);
                                      e.target.value = "";
                                    }}
                                  />
                                </label>
                              </div>
                              {currentStepLog.files.length > 0 && (
                                <ul className="mt-2 space-y-1">
                                  {currentStepLog.files.map((f) => (
                                    <li key={f.id} className="text-[11px]">
                                      <a
                                        href={`/api/files/${f.id}/download`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="font-medium text-[#3e5629] underline hover:text-[#2f431f]"
                                      >
                                        {f.originalFilename}
                                      </a>{" "}
                                      <span className="text-[#526071]">
                                        ({Math.max(1, Math.round(f.sizeBytes / 1024))} KB)
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}

                          {/* Action Buttons */}
                          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiAction(
                                  `/api/sales/pipeline/${selectedPipe.id}/advance`,
                                  "POST",
                                  {
                                    mode: "SAVE_STEP",
                                    stepNo: activeStepNo,
                                    version: selectedPipe.version,
                                    actionDate: stepActionDate || null,
                                    summary: stepSummary,
                                    customerFeedback: stepFeedback,
                                    nextAction: stepNextAction,
                                    outcome: activeStepNo === 8 ? stepOutcome : undefined,
                                  },
                                  `Đã lưu hồ sơ cập nhật cho ${PIPELINE_STEPS[activeStepNo]}.`
                                )
                              }
                              className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs font-semibold text-[#121826] hover:bg-[#f4f7f1] disabled:opacity-50"
                            >
                              Lưu hồ sơ bước {activeStepNo}
                            </button>

                            {isNextToAdvance && (
                              <button
                                type="button"
                                disabled={submitting || stepSummary.trim().length < 3}
                                onClick={() =>
                                  void apiAction(
                                    `/api/sales/pipeline/${selectedPipe.id}/advance`,
                                    "POST",
                                    {
                                      mode: "ADVANCE",
                                      version: selectedPipe.version,
                                      actionDate: stepActionDate || null,
                                      summary: stepSummary,
                                      customerFeedback: stepFeedback,
                                      nextAction: stepNextAction,
                                      outcome: activeStepNo === 8 ? stepOutcome : undefined,
                                    },
                                    `Đã hoàn tất và ghi nhận kết quả ${PIPELINE_STEPS[activeStepNo]}.`
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Hoàn tất & Chuyển sang Bước{" "}
                                {activeStepNo}
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* CUSTOMERS TAB — WITH MULTIPLE CONTACTS PER CUSTOMER */}
      {subTab === "customers" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiAction(
                "/api/catalog/partners",
                "POST",
                {
                  code: custCode,
                  name: custName,
                  taxCode: custTax || null,
                  address: custAddress || null,
                  paymentTermDays: Number(custPayDays) || 30,
                  partnerType: "CUSTOMER",
                  contacts: custContactName.trim()
                    ? [
                        {
                          fullName: custContactName.trim(),
                          position: custContactPos.trim() || null,
                          phone: custContactPhone.trim() || null,
                          email: custContactEmail.trim() || null,
                          isPrimary: true,
                        },
                      ]
                    : undefined,
                },
                `Đã thêm khách hàng ${custName}.`
              );
              setCustCode("");
              setCustName("");
              setCustTax("");
              setCustAddress("");
              setCustContactName("");
              setCustContactPos("");
              setCustContactPhone("");
              setCustContactEmail("");
            }}
            className="space-y-2 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className="grid gap-2 md:grid-cols-6">
              <input required value={custCode} onChange={(e) => setCustCode(e.target.value)} placeholder="Mã KH (VD: KH001)*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs uppercase" />
              <input required value={custName} onChange={(e) => setCustName(e.target.value)} placeholder="Tên khách hàng / Bệnh viện / Phòng Lab*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
              <input value={custTax} onChange={(e) => setCustTax(e.target.value)} placeholder="Mã số thuế" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <input value={custAddress} onChange={(e) => setCustAddress(e.target.value)} placeholder="Địa chỉ trụ sở / giao hàng" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <input type="number" min="0" value={custPayDays} onChange={(e) => setCustPayDays(e.target.value)} placeholder="Hạn TT (ngày)" title="Hạn thanh toán (ngày)" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div className="grid gap-2 md:grid-cols-6">
              <input value={custContactName} onChange={(e) => setCustContactName(e.target.value)} placeholder="Người liên hệ chính (Họ tên)" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
              <input value={custContactPos} onChange={(e) => setCustContactPos(e.target.value)} placeholder="Chức vụ / Khoa phòng" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <input value={custContactPhone} onChange={(e) => setCustContactPhone(e.target.value)} placeholder="SĐT / Zalo" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <input type="email" value={custContactEmail} onChange={(e) => setCustContactEmail(e.target.value)} placeholder="Email liên hệ" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <button type="submit" disabled={submitting} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
                <Plus className="h-3.5 w-3.5" /> Thêm Khách hàng
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã KH</th>
                  <th className="px-3 py-2">Tên khách hàng / Địa chỉ</th>
                  <th className="px-3 py-2">MST / Hạn TT</th>
                  <th className="px-3 py-2">Danh sách Người liên hệ</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {customers.map((c) => {
                  const ctList = c.contacts ?? [];
                  return (
                    <tr key={c.id} className="align-top hover:bg-[#f8faf6]">
                      <td className="px-3 py-2 font-mono font-semibold">{c.code}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-[#121826]">{c.name}</div>
                        {c.address && <div className="text-[10px] text-[#526071]">{c.address}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-mono text-[11px]">{c.taxCode || "—"}</div>
                        <div className="text-[10px] text-[#526071]">{c.paymentTermDays} ngày</div>
                      </td>
                      <td className="px-3 py-2">
                        {ctList.length === 0 ? (
                          <span className="text-[11px] italic text-[#526071]">Chưa có người liên hệ</span>
                        ) : (
                          <div className="space-y-1">
                            {ctList.map((ct) => (
                              <div key={ct.id} className="flex flex-wrap items-center justify-between gap-1 rounded bg-[#f8faf6] px-2 py-1 text-[11px]">
                                <div>
                                  <span className="font-semibold text-[#121826]">{ct.fullName}</span>
                                  {ct.isPrimary && (
                                    <span className="ml-1 rounded bg-[#3e5629] px-1 py-0.5 text-[9px] font-bold text-white">
                                      Chính
                                    </span>
                                  )}
                                  {ct.position && <span className="text-[#526071]"> • {ct.position}</span>}
                                  <div className="text-[10px] text-[#526071]">
                                    {[ct.phone, ct.email].filter(Boolean).join(" • ") || "—"}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  title="Xóa người liên hệ"
                                  disabled={submitting}
                                  onClick={() =>
                                    void apiAction(
                                      `/api/catalog/partners/${c.id}/contacts?contactId=${encodeURIComponent(ct.id)}`,
                                      "DELETE",
                                      {},
                                      `Đã xóa người liên hệ ${ct.fullName}.`
                                    )
                                  }
                                  className="text-[#526071] hover:text-red-700"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setManagingContactCust(c);
                            setNewCtName("");
                            setNewCtPos("");
                            setNewCtPhone("");
                            setNewCtEmail("");
                            setNewCtPrimary(ctList.length === 0);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                        >
                          <Plus className="h-3 w-3" /> Người liên hệ
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Inline Add Contact Person Panel */}
          {managingContactCust && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiAction(
                  `/api/catalog/partners/${managingContactCust.id}/contacts`,
                  "POST",
                  {
                    fullName: newCtName,
                    position: newCtPos || null,
                    phone: newCtPhone || null,
                    email: newCtEmail || null,
                    isPrimary: newCtPrimary,
                  },
                  `Đã thêm người liên hệ "${newCtName}" cho ${managingContactCust.name}.`
                );
                setNewCtName("");
                setNewCtPos("");
                setNewCtPhone("");
                setNewCtEmail("");
                setManagingContactCust(null);
              }}
              className="space-y-2.5 rounded-xl border-2 border-[#3e5629] bg-white p-4"
            >
              <div className="flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Thêm Người liên hệ cho Khách hàng: {managingContactCust.code} — {managingContactCust.name}
                </span>
                <button
                  type="button"
                  onClick={() => setManagingContactCust(null)}
                  className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]"
                >
                  Đóng
                </button>
              </div>
              <div className="grid gap-2 md:grid-cols-5">
                <input required value={newCtName} onChange={(e) => setNewCtName(e.target.value)} placeholder="Họ tên người liên hệ*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <input value={newCtPos} onChange={(e) => setNewCtPos(e.target.value)} placeholder="Chức vụ / Khoa phòng" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <input value={newCtPhone} onChange={(e) => setNewCtPhone(e.target.value)} placeholder="Số điện thoại / Zalo" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <input type="email" value={newCtEmail} onChange={(e) => setNewCtEmail(e.target.value)} placeholder="Email" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
                  Lưu Người liên hệ
                </button>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#526071]">
                <input type="checkbox" checked={newCtPrimary} onChange={(e) => setNewCtPrimary(e.target.checked)} />
                Đặt làm Người liên hệ chính của khách hàng này
              </label>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
