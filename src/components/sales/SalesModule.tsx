"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Copy, Download, Plus, RefreshCw, CheckCircle2, AlertTriangle, ArrowRight } from "lucide-react";

interface PartnerRow {
  id: string;
  code: string;
  name: string;
  partnerType: string;
  taxCode: string | null;
  paymentTermDays: number;
}

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  unit: string;
  defaultPrice: string;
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
  items: Array<{ sku: string; productName: string; quantity: string; unitPrice: string }>;
}

interface SalesOrderRow {
  id: string;
  code: string;
  partnerName: string;
  orderType: string;
  approvalStatus: string;
  fulfillmentStatus: string;
  isLocked: boolean;
  grandTotal: string;
  version: number;
  items: Array<{ sku: string; productName: string; quantity: string; unitPrice: string }>;
}

interface PipelineRow {
  id: string;
  partnerName: string;
  stepNo: number;
  notes: string | null;
  completedAt: string | null;
}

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

  // Customer form
  const [custCode, setCustCode] = useState("");
  const [custName, setCustName] = useState("");
  const [custTax, setCustTax] = useState("");

  // QT/SO quick form
  const [docPartnerId, setDocPartnerId] = useState("");
  const [docProdId, setDocProdId] = useState("");
  const [docQty, setDocQty] = useState("1");
  const [docPrice, setDocPrice] = useState("0");
  const [docVat, setDocVat] = useState("10");
  const [soType, setSoType] = useState("STANDARD");

  // Pipeline form (Khởi tạo tự động ở Bước 1 — không cần chọn bước)
  const [pipeNotes, setPipeNotes] = useState("");
  const [stepNoteById, setStepNoteById] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, pRes, qRes, oRes, pipeRes] = await Promise.all([
        fetch("/api/catalog/partners?partnerType=CUSTOMER&pageSize=100"),
        fetch("/api/catalog/products?pageSize=100"),
        fetch("/api/sales/quotations?pageSize=30"),
        fetch(
          `/api/sales/orders?orderType=${encodeURIComponent(filterType)}&fulfillmentStatus=${encodeURIComponent(filterFulfill)}&pageSize=30`
        ),
        fetch("/api/sales/pipeline"),
      ]);
      if (!oRes.ok || !qRes.ok) {
        setError("Không thể tải dữ liệu Kinh doanh.");
        return;
      }
      const [cData, pData, qData, oData, pipeData] = await Promise.all([
        cRes.json(),
        pRes.json(),
        qRes.json(),
        oRes.json(),
        pipeRes.json(),
      ]);
      setCustomers(cData.items ?? []);
      setProducts(pData.items ?? []);
      setQuotations(qData.items ?? []);
      setOrders(oData.items ?? []);
      setPipeline(pipeData.items ?? []);
      if (cData.items?.[0]) setDocPartnerId((prev) => prev || cData.items[0].id);
      if (pData.items?.[0]) {
        setDocProdId((prev) => prev || pData.items[0].id);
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

  async function apiAction(url: string, method: string, payload: unknown, okMsg: string) {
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
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Thao tác thất bại (HTTP ${res.status}).`);
        return;
      }
      setNotice(okMsg);
      await loadAll();
    } catch {
      setError("Mất kết nối máy chủ. Thao tác chưa được lưu.");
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
      {subTab === "orders" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const prod = products.find((p) => p.id === docProdId);
              void apiAction(
                "/api/sales/orders",
                "POST",
                {
                  mode: "create",
                  partnerId: docPartnerId,
                  orderType: soType,
                  vatRate: Number(docVat),
                  items: [
                    {
                      productId: docProdId,
                      unit: prod?.unit ?? "Cái",
                      quantity: Number(docQty),
                      unitPrice: Number(docPrice),
                    },
                  ],
                },
                "Đã tạo đơn hàng SO mới."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-7"
          >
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
            <select value={docProdId} onChange={(e) => setDocProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Chọn hàng --</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
              ))}
            </select>
            <input type="number" min="1" value={docQty} onChange={(e) => setDocQty(e.target.value)} placeholder="SL" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input type="number" min="0" value={docPrice} onChange={(e) => setDocPrice(e.target.value)} placeholder="Đơn giá (0đ OK)" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !docPartnerId || !docProdId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50">
              <Plus className="h-3.5 w-3.5" /> Lập SO
            </button>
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
                  <th className="px-3 py-2">Khách hàng</th>
                  <th className="px-3 py-2">Loại đơn</th>
                  <th className="px-3 py-2">Duyệt / Giao hàng</th>
                  <th className="px-3 py-2 text-right">Tổng tiền</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-[#f8faf6]">
                    <td className="px-3 py-2 font-mono font-semibold">{o.code}</td>
                    <td className="px-3 py-2">{o.partnerName}</td>
                    <td className="px-3 py-2">{ORDER_TYPE_LABELS[o.orderType] ?? o.orderType}</td>
                    <td className="px-3 py-2 text-[11px]">
                      {o.approvalStatus} • {o.fulfillmentStatus}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(o.grandTotal).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1.5">
                        {o.approvalStatus === "PENDING" && (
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
                        )}
                        {o.fulfillmentStatus === "UNDELIVERED" && o.orderType !== "RETURN_RMA" && (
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
                        <button
                          type="button"
                          disabled={submitting}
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
                          <Copy className="h-3 w-3" /> Nhân đôi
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

      {/* QUOTATIONS TAB */}
      {subTab === "quotations" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const prod = products.find((p) => p.id === docProdId);
              void apiAction(
                "/api/sales/quotations",
                "POST",
                {
                  mode: "create",
                  partnerId: docPartnerId,
                  vatRate: Number(docVat),
                  items: [
                    {
                      productId: docProdId,
                      unit: prod?.unit ?? "Cái",
                      quantity: Number(docQty),
                      unitPrice: Number(docPrice),
                    },
                  ],
                },
                "Đã tạo báo giá QT mới."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={docPartnerId} onChange={(e) => setDocPartnerId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              <option value="">-- Chọn Khách hàng --</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
              ))}
            </select>
            <select value={docProdId} onChange={(e) => setDocProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Chọn hàng --</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
              ))}
            </select>
            <input type="number" min="1" value={docQty} onChange={(e) => setDocQty(e.target.value)} placeholder="SL" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input type="number" min="0" value={docPrice} onChange={(e) => setDocPrice(e.target.value)} placeholder="Đơn giá" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !docPartnerId || !docProdId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Lập QT
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã QT</th>
                  <th className="px-3 py-2">Khách hàng</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Tổng tiền (gồm VAT)</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {quotations.map((q) => (
                  <tr key={q.id} className="hover:bg-[#f8faf6]">
                    <td className="px-3 py-2 font-mono font-semibold">{q.code}</td>
                    <td className="px-3 py-2">{q.partnerName}</td>
                    <td className="px-3 py-2">{q.status}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(q.grandTotal).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1.5">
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
                          <Copy className="h-3 w-3" /> Nhân đôi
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

      {/* PIPELINE 8 STEPS TAB */}
      {subTab === "pipeline" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiAction(
                "/api/sales/pipeline",
                "POST",
                {
                  partnerId: docPartnerId,
                  notes: pipeNotes,
                },
                "Đã khởi tạo Quy trình bán hàng mới (tự động bắt đầu từ Bước 1: Tìm hiểu thông tin)."
              );
              setPipeNotes("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-5"
          >
            <select
              value={docPartnerId}
              onChange={(e) => setDocPartnerId(e.target.value)}
              className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2"
            >
              <option value="">-- Chọn Khách hàng --</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
            <input
              value={pipeNotes}
              onChange={(e) => setPipeNotes(e.target.value)}
              placeholder="Tên cơ hội / ghi chú tìm hiểu ban đầu (Bước 1)..."
              className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2"
            />
            <button
              type="submit"
              disabled={submitting || !docPartnerId}
              className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> Khởi tạo Quy trình
            </button>
          </form>

          <div className="space-y-3">
            {pipeline.length === 0 ? (
              <div className="rounded-xl border border-[#dce3d5] bg-white px-4 py-6 text-center text-xs text-[#526071]">
                Chưa có quy trình bán hàng nào. Chọn khách hàng ở trên và bấm &quot;Khởi tạo Quy
                trình&quot; để bắt đầu từ Bước 1.
              </div>
            ) : (
              pipeline.map((a) => {
                const nextStep = a.stepNo + 1;
                return (
                  <div
                    key={a.id}
                    className="rounded-xl border border-[#dce3d5] bg-white p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs">
                        <span className="font-bold text-[#121826]">{a.partnerName}</span>
                        <span className="ml-2 rounded bg-[#f4f7f1] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629]">
                          Bước {a.stepNo}/8: {PIPELINE_STEPS[a.stepNo]}
                        </span>
                        {a.stepNo >= 8 && (
                          <span className="ml-1.5 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                            Hoàn tất
                          </span>
                        )}
                      </div>

                      {nextStep <= 8 && (
                        <div className="flex items-center gap-1.5">
                          <input
                            value={stepNoteById[a.id] ?? ""}
                            onChange={(e) =>
                              setStepNoteById((prev) => ({ ...prev, [a.id]: e.target.value }))
                            }
                            placeholder={`Ghi chú cho ${PIPELINE_STEPS[nextStep]}...`}
                            className="w-52 rounded-md border border-[#dce3d5] px-2 py-1 text-[11px]"
                          />
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              const noteVal = stepNoteById[a.id] ?? "";
                              setStepNoteById((prev) => ({ ...prev, [a.id]: "" }));
                              void apiAction(
                                `/api/sales/pipeline/${a.id}/advance`,
                                "POST",
                                { stepNote: noteVal },
                                `Đã chuyển sang ${PIPELINE_STEPS[nextStep]}.`
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                          >
                            Chuyển → {PIPELINE_STEPS[nextStep]}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 md:grid-cols-8">
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                        <div
                          key={s}
                          title={PIPELINE_STEPS[s]}
                          className={`rounded px-1.5 py-1 text-center text-[10px] font-medium ${
                            s <= a.stepNo
                              ? "bg-[#3e5629] text-white"
                              : "bg-[#f4f7f1] text-[#526071]"
                          }`}
                        >
                          {PIPELINE_STEPS[s]?.replace(/^\d+\.\s*/, `B${s}: `)}
                        </div>
                      ))}
                    </div>

                    {a.notes && (
                      <pre className="whitespace-pre-wrap rounded-md bg-[#f8faf6] p-2 font-sans text-[11px] text-[#526071]">
                        {a.notes}
                      </pre>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* CUSTOMERS TAB */}
      {subTab === "customers" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiAction(
                "/api/catalog/partners",
                "POST",
                { code: custCode, name: custName, taxCode: custTax || null, partnerType: "CUSTOMER" },
                `Đã thêm khách hàng ${custName}.`
              );
              setCustCode("");
              setCustName("");
              setCustTax("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-5"
          >
            <input required value={custCode} onChange={(e) => setCustCode(e.target.value)} placeholder="Mã KH (VD: KH001)*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs uppercase" />
            <input required value={custName} onChange={(e) => setCustName(e.target.value)} placeholder="Tên khách hàng / Bệnh viện / Phòng Lab*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
            <input value={custTax} onChange={(e) => setCustTax(e.target.value)} placeholder="Mã số thuế" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              Thêm Khách hàng
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã KH</th>
                  <th className="px-3 py-2">Tên khách hàng</th>
                  <th className="px-3 py-2">MST</th>
                  <th className="px-3 py-2 text-right">Hạn thanh toán</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{c.code}</td>
                    <td className="px-3 py-2">{c.name}</td>
                    <td className="px-3 py-2 font-mono">{c.taxCode || "—"}</td>
                    <td className="px-3 py-2 text-right">{c.paymentTermDays} ngày</td>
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
