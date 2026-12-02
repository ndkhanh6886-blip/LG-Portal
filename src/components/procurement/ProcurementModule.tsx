"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson } from "@/lib/client/api";
import {
  Copy,
  Download,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  ArrowRight,
  XCircle,
} from "lucide-react";

interface SupplierContact {
  id: string;
  fullName: string;
  position: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
}

interface SuppliedMaterial {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  supplyMode: "SUPPLY_NVL" | "SUBCONTRACT";
  unitPrice: string;
  leadTimeDays: number;
  moq: string;
  notes: string | null;
}

interface PartnerRow {
  id: string;
  code: string;
  name: string;
  taxCode: string | null;
  address?: string | null;
  paymentTermDays?: number;
  contacts?: SupplierContact[];
  suppliedItems?: SuppliedMaterial[];
}

const PO_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "Nháp", cls: "bg-slate-100 text-slate-700" },
  PENDING_APPROVAL: { label: "Chờ duyệt", cls: "bg-amber-100 text-amber-800" },
  ORDERED: { label: "Đã đặt hàng", cls: "bg-blue-100 text-blue-800" },
  PARTIAL_RECEIVED: { label: "Nhận 1 phần", cls: "bg-amber-50 text-amber-800" },
  COMPLETED: { label: "Hoàn tất", cls: "bg-emerald-100 text-emerald-800" },
  CANCELED: { label: "Đã hủy", cls: "bg-red-100 text-red-700" },
};

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
}

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  defaultPrice?: string;
}

interface PrLineItem {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  requestedQty: string;
  orderedQty: string;
}

interface PrRow {
  id: string;
  code: string;
  departmentName: string;
  purpose: string;
  projectRef: string | null;
  dueDate: string | null;
  status: string;
  notes: string | null;
  statusReason?: string | null;
  version: number;
  items: PrLineItem[];
}

interface PoRow {
  id: string;
  code: string;
  supplierName: string;
  purchasePurpose: string;
  expectedDeliveryDate: string | null;
  status: string;
  grandTotal: string;
  notes?: string | null;
  version: number;
  statusReason?: string | null;
  items: Array<{ sku: string; productName: string; quantity: string; unitPrice?: string }>;
}

interface DraftPrLine {
  productId: string;
  requestedQty: string;
}

interface DraftPoLine {
  productId: string;
  purchaseRequestItemId?: string;
  quantity: string;
  unitPrice: string;
}

type ProcTab = "pr" | "po" | "suppliers";

export function ProcurementModule() {
  const [subTab, setSubTab] = useState<ProcTab>("pr");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [suppliers, setSuppliers] = useState<PartnerRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [prs, setPrs] = useState<PrRow[]>([]);
  const [pos, setPos] = useState<PoRow[]>([]);

  const [supCode, setSupCode] = useState("");
  const [supName, setSupName] = useState("");
  const [supTax, setSupTax] = useState("");
  const [supAddress, setSupAddress] = useState("");
  const [supPayDays, setSupPayDays] = useState("30");
  const [supContactName, setSupContactName] = useState("");
  const [supContactPhone, setSupContactPhone] = useState("");
  const [supContactEmail, setSupContactEmail] = useState("");

  // Supplier sub-editors (contacts & supplied/subcontracted materials)
  const [editingSupContact, setEditingSupContact] = useState<PartnerRow | null>(null);
  const [ctName, setCtName] = useState("");
  const [ctPos, setCtPos] = useState("");
  const [ctPhone, setCtPhone] = useState("");
  const [ctEmail, setCtEmail] = useState("");

  const [editingSupMat, setEditingSupMat] = useState<PartnerRow | null>(null);
  const [matProdId, setMatProdId] = useState("");
  const [matMode, setMatMode] = useState<"SUPPLY_NVL" | "SUBCONTRACT">("SUPPLY_NVL");
  const [matPrice, setMatPrice] = useState("0");
  const [matLeadDays, setMatLeadDays] = useState("7");
  const [matMoq, setMatMoq] = useState("1");

  // Multi-line PR state
  const [prDeptId, setPrDeptId] = useState("");
  const [prPurpose, setPrPurpose] = useState("PRODUCTION");
  const [prProjectRef, setPrProjectRef] = useState("");
  const [prDueDate, setPrDueDate] = useState("");
  const [prLines, setPrLines] = useState<DraftPrLine[]>([{ productId: "", requestedQty: "10" }]);

  // Multi-line PO state
  const [poSupId, setPoSupId] = useState("");
  const [poPurpose, setPoPurpose] = useState("PRODUCTION");
  const [poExpectedDate, setPoExpectedDate] = useState("");
  const [poFromPrCode, setPoFromPrCode] = useState<string | null>(null);
  const [poLines, setPoLines] = useState<DraftPoLine[]>([
    { productId: "", quantity: "10", unitPrice: "0" },
  ]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sRes, lRes, pRes, prRes, poRes] = await Promise.all([
        fetch("/api/catalog/partners?partnerType=SUPPLIER&lookup=1"),
        fetch("/api/catalog/locations"),
        fetch("/api/catalog/products?lookup=1"),
        fetch("/api/procurement/requests?pageSize=30"),
        fetch("/api/procurement/orders?pageSize=30"),
      ]);
      const httpWarning = firstHttpError(sRes, lRes, pRes, prRes, poRes);
      const [sData, lData, pData, prData, poData] = await Promise.all([
        safeJson(sRes),
        safeJson(lRes),
        safeJson(pRes),
        safeJson(prRes),
        safeJson(poRes),
      ]);
      if (httpWarning) setError(httpWarning);
      const prodItems: ProductRow[] = pData.items ?? [];
      setSuppliers(sData.items ?? []);
      setDepartments(lData.departments ?? []);
      setProducts(prodItems);
      setPrs(prData.items ?? []);
      setPos(poData.items ?? []);
      if (sData.items?.[0]) setPoSupId((prev) => prev || sData.items[0].id);
      if (lData.departments?.[0]) setPrDeptId((prev) => prev || lData.departments[0].id);
      if (prodItems[0]) {
        const firstPid = prodItems[0].id;
        setPrLines((prev) =>
          prev.map((l, idx) => (idx === 0 && !l.productId ? { ...l, productId: firstPid } : l))
        );
        setPoLines((prev) =>
          prev.map((l, idx) => (idx === 0 && !l.productId ? { ...l, productId: firstPid } : l))
        );
      }
    } catch {
      setError("Không thể tải dữ liệu Cung ứng.");
    } finally {
      setLoading(false);
    }
  }, []);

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
      setError("Mất kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  const poSubtotal = poLines.reduce(
    (sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0),
    0
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["pr", "Phiếu Đề xuất (PR — Quản lý duyệt)"],
              ["po", "Đơn mua hàng (PO)"],
              ["suppliers", "Nhà cung cấp (NCC)"],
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
            href="/api/procurement/orders?format=xlsx"
            className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
          >
            <Download className="h-3.5 w-3.5" /> Xuất Excel PO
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

      {subTab === "pr" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const validItems = prLines
                .filter((l) => l.productId && Number(l.requestedQty) > 0)
                .map((l) => ({ productId: l.productId, requestedQty: Number(l.requestedQty) }));
              if (validItems.length === 0) {
                setError("Cần ít nhất 1 dòng vật tư hợp lệ.");
                return;
              }
              await apiAction(
                "/api/procurement/requests",
                "POST",
                {
                  departmentId: prDeptId,
                  purpose: prPurpose,
                  projectRef: prProjectRef || null,
                  dueDate: prDueDate || null,
                  items: validItems,
                },
                `Đã gửi Phiếu đề xuất (PR — ${validItems.length} dòng vật tư) chờ Quản lý duyệt.`
              );
              setPrProjectRef("");
              setPrDueDate("");
              if (products[0]) setPrLines([{ productId: products[0].id, requestedQty: "10" }]);
            }}
            className="space-y-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className="grid gap-2 md:grid-cols-4">
              <select value={prDeptId} onChange={(e) => setPrDeptId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
              <select value={prPurpose} onChange={(e) => setPrPurpose(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="PRODUCTION">Mục đích: Sản xuất</option>
                <option value="RD">Mục đích: Nghiên cứu (R&amp;D)</option>
                <option value="QC">Mục đích: QC</option>
                <option value="SALES_OEM">Mục đích: Bán hàng OEM</option>
              </select>
              <input
                value={prProjectRef}
                onChange={(e) => setPrProjectRef(e.target.value)}
                placeholder="Tham chiếu LSX / Đề tài R&D / SO..."
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
              />
              <input
                type="date"
                value={prDueDate}
                onChange={(e) => setPrDueDate(e.target.value)}
                title="Ngày cần hàng"
                className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              {prLines.map((line, idx) => (
                <div key={idx} className="grid gap-2 md:grid-cols-12">
                  <select
                    value={line.productId}
                    onChange={(e) =>
                      setPrLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, productId: e.target.value } : x))
                      )
                    }
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-8"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    value={line.requestedQty}
                    onChange={(e) =>
                      setPrLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, requestedQty: e.target.value } : x))
                      )
                    }
                    placeholder="Số lượng"
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-3"
                  />
                  <button
                    type="button"
                    disabled={prLines.length <= 1}
                    onClick={() => setPrLines((prev) => prev.filter((_, i) => i !== idx))}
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
                  setPrLines((prev) => [
                    ...prev,
                    { productId: products[0]?.id ?? "", requestedQty: "1" },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2.5 py-1 text-xs font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm dòng vật tư
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
              >
                <Plus className="h-3.5 w-3.5" /> Gửi Phiếu đề xuất (PR)
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã PR</th>
                  <th className="px-3 py-2">Phòng / Mục đích</th>
                  <th className="px-3 py-2">Danh sách vật tư</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {prs.map((pr) => (
                  <tr key={pr.id}>
                    <td className="px-3 py-2">
                      <div className="font-mono font-semibold">{pr.code}</div>
                      {pr.projectRef && (
                        <div className="text-[10px] text-[#526071]">Ref: {pr.projectRef}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div>{pr.departmentName}</div>
                      <div className="text-[10px] text-[#526071]">
                        {pr.purpose}
                        {pr.dueDate && ` • Cần: ${pr.dueDate}`}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      {pr.items.map((i) => `${i.sku} × ${Number(i.requestedQty)}`).join(", ")}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          pr.status === "REJECTED"
                            ? "bg-red-100 text-red-700"
                            : pr.status === "APPROVED"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-[#f4f7f1] text-[#3e5629]"
                        }`}
                      >
                        {pr.status}
                      </span>
                      {(pr.status === "REJECTED" || pr.status === "CANCELED") && (pr.statusReason || pr.notes) && (
                        <div className="mt-0.5 text-[10px] text-red-700">Lý do: {pr.statusReason || pr.notes}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {pr.status === "SUBMITTED" && (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiAction(
                                  `/api/procurement/requests/${pr.id}`,
                                  "PATCH",
                                  { action: "approve", version: pr.version },
                                  `Quản lý đã duyệt ${pr.code}.`
                                )
                              }
                              className="rounded bg-emerald-700 px-2.5 py-0.5 text-[11px] font-semibold text-white"
                            >
                              Quản lý duyệt
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => {
                                const reason = window.prompt(`Nhập lý do từ chối ${pr.code}:`);
                                if (!reason || reason.trim().length < 3) return;
                                void apiAction(
                                  `/api/procurement/requests/${pr.id}`,
                                  "PATCH",
                                  { action: "reject", version: pr.version, reason: reason.trim() },
                                  `Đã từ chối ${pr.code}.`
                                );
                              }}
                              className="inline-flex items-center gap-0.5 rounded border border-red-300 px-2 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              <XCircle className="h-3 w-3" /> Từ chối
                            </button>
                          </>
                        )}
                        {(pr.status === "DRAFT" || pr.status === "REJECTED") && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              void apiAction(
                                `/api/procurement/requests/${pr.id}`,
                                "PATCH",
                                { action: "submit", version: pr.version },
                                `Đã gửi duyệt ${pr.code}.`
                              )
                            }
                            className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                          >
                            Gửi duyệt
                          </button>
                        )}
                        {["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"].includes(pr.status) && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              const reason = window.prompt(`Nhập lý do hủy ${pr.code}:`);
                              if (!reason || reason.trim().length < 3) return;
                              void apiAction(
                                `/api/procurement/requests/${pr.id}`,
                                "PATCH",
                                { action: "cancel", version: pr.version, reason: reason.trim() },
                                `Đã hủy ${pr.code}.`
                              );
                            }}
                            className="rounded border border-red-200 px-2 py-0.5 text-[11px] text-red-700 hover:bg-red-50"
                          >
                            Hủy
                          </button>
                        )}
                        {pr.status === "APPROVED" && (
                          <button
                            type="button"
                            onClick={() => {
                              setPoPurpose(pr.purpose === "SALES_OEM" ? "OEM" : pr.purpose === "RD" ? "RD" : "PRODUCTION");
                              setPoFromPrCode(pr.code);
                              setPoLines(
                                pr.items.map((item) => {
                                  const prod = products.find((p) => p.id === item.productId);
                                  const remaining = Math.max(
                                    1,
                                    Number(item.requestedQty) - Number(item.orderedQty || 0)
                                  );
                                  return {
                                    productId: item.productId,
                                    purchaseRequestItemId: item.id,
                                    quantity: String(remaining),
                                    unitPrice: prod?.defaultPrice ?? "0",
                                  };
                                })
                              );
                              setSubTab("po");
                              setNotice(
                                `Đã nạp ${pr.items.length} dòng vật tư từ ${pr.code} sang biểu mẫu lập PO.`
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                          >
                            <ArrowRight className="h-3 w-3" /> Lập PO từ PR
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

      {subTab === "po" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const validItems = poLines
                .filter((l) => l.productId && Number(l.quantity) > 0)
                .map((l) => ({
                  productId: l.productId,
                  purchaseRequestItemId: l.purchaseRequestItemId,
                  quantity: Number(l.quantity),
                  unitPrice: Number(l.unitPrice) || 0,
                }));
              if (validItems.length === 0) {
                setError("Cần ít nhất 1 dòng hàng hợp lệ để lập PO.");
                return;
              }
              await apiAction(
                "/api/procurement/orders",
                "POST",
                {
                  mode: "create",
                  supplierId: poSupId,
                  purchasePurpose: poPurpose,
                  expectedDeliveryDate: poExpectedDate || null,
                  items: validItems,
                },
                `Đã lập đơn mua hàng PO mới (${validItems.length} dòng hàng).`
              );
              setPoFromPrCode(null);
              setPoExpectedDate("");
              if (products[0]) {
                setPoLines([{ productId: products[0].id, quantity: "10", unitPrice: "0" }]);
              }
            }}
            className="space-y-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            {poFromPrCode && (
              <div className="rounded-md bg-[#f4f7f1] px-2.5 py-1 text-[11px] font-semibold text-[#3e5629]">
                Đang lập PO liên kết từ Phiếu đề xuất đã duyệt: {poFromPrCode}
              </div>
            )}
            <div className="grid gap-2 md:grid-cols-3">
              <select value={poSupId} onChange={(e) => setPoSupId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="">-- Chọn Nhà cung cấp --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
                ))}
              </select>
              <select value={poPurpose} onChange={(e) => setPoPurpose(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="PRODUCTION">Mua cho Sản xuất</option>
                <option value="RD">Mua cho Nghiên cứu</option>
                <option value="OEM">Mua OEM</option>
              </select>
              <input
                type="date"
                value={poExpectedDate}
                onChange={(e) => setPoExpectedDate(e.target.value)}
                title="Ngày giao hàng dự kiến"
                className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              {poLines.map((line, idx) => (
                <div key={idx} className="grid gap-2 md:grid-cols-12">
                  <select
                    value={line.productId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      const prod = products.find((p) => p.id === pid);
                      setPoLines((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? { ...x, productId: pid, unitPrice: prod?.defaultPrice ?? x.unitPrice }
                            : x
                        )
                      );
                    }}
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-6"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    value={line.quantity}
                    onChange={(e) =>
                      setPoLines((prev) =>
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
                      setPoLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x))
                      )
                    }
                    placeholder="Đơn giá (VNĐ)"
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-3"
                  />
                  <button
                    type="button"
                    disabled={poLines.length <= 1}
                    onClick={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}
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
                  setPoLines((prev) => [
                    ...prev,
                    { productId: products[0]?.id ?? "", quantity: "1", unitPrice: "0" },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2.5 py-1 text-xs font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm dòng hàng
              </button>
              <div className="flex items-center gap-3">
                <span className="text-xs text-[#526071]">
                  Tạm tính:{" "}
                  <strong className="font-mono text-[#121826]">
                    {poSubtotal.toLocaleString("vi-VN")} ₫
                  </strong>
                </span>
                <button
                  type="submit"
                  disabled={submitting || !poSupId}
                  className="inline-flex items-center gap-1 rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                >
                  <Plus className="h-3.5 w-3.5" /> Lập PO
                </button>
              </div>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã PO</th>
                  <th className="px-3 py-2">Nhà cung cấp</th>
                  <th className="px-3 py-2">Hàng hóa / Giao dự kiến</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Tổng tiền</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {pos.map((po) => {
                  const stBadge = PO_STATUS_LABELS[po.status] ?? {
                    label: po.status,
                    cls: "bg-slate-100 text-slate-700",
                  };
                  return (
                  <tr key={po.id} className="hover:bg-[#f8faf6]">
                    <td className="px-3 py-2 font-mono font-semibold">{po.code}</td>
                    <td className="px-3 py-2">{po.supplierName}</td>
                    <td className="px-3 py-2 text-[11px]">
                      <div>
                        {po.items.map((i) => `${i.sku} × ${Number(i.quantity)}`).join(", ")}
                      </div>
                      <div className="text-[10px] text-[#526071]">
                        {po.purchasePurpose}
                        {po.expectedDeliveryDate && ` • Dự kiến giao: ${po.expectedDeliveryDate}`}
                      </div>
                      {po.notes && (
                        <div className="text-[10px] italic text-[#3e5629]">Tiến độ: {po.notes}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${stBadge.cls}`}>
                        {stBadge.label}
                      </span>
                      {po.status === "CANCELED" && po.statusReason && (
                        <div className="mt-0.5 text-[10px] font-normal text-red-700">Lý do: {po.statusReason}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(po.grandTotal).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1">
                        {po.status === "DRAFT" && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              void apiAction(
                                `/api/procurement/orders/${po.id}`,
                                "PATCH",
                                { action: "approve", version: po.version },
                                `Đã duyệt ${po.code}.`
                              )
                            }
                            className="rounded bg-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-white"
                          >
                            Duyệt PO
                          </button>
                        )}
                        {["DRAFT", "APPROVED", "ORDERED"].includes(po.status) && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              const reason = window.prompt(`Nhập lý do hủy ${po.code}:`);
                              if (!reason || reason.trim().length < 3) return;
                              void apiAction(
                                `/api/procurement/orders/${po.id}`,
                                "PATCH",
                                { action: "cancel", version: po.version, reason: reason.trim() },
                                `Đã hủy ${po.code}.`
                              );
                            }}
                            className="rounded border border-red-200 px-2 py-0.5 text-[11px] text-red-700 hover:bg-red-50"
                          >
                            Hủy
                          </button>
                        )}
                        {(po.status === "DRAFT" || po.status === "APPROVED") && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              void apiAction(
                                `/api/procurement/orders/${po.id}`,
                                "PATCH",
                                { action: "mark_ordered", version: po.version },
                                `Đã chuyển ${po.code} sang Đã đặt hàng.`
                              )
                            }
                            className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-semibold text-white"
                          >
                            Đã đặt hàng
                          </button>
                        )}
                        {po.status === "ORDERED" && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              void apiAction(
                                `/api/procurement/orders/${po.id}`,
                                "PATCH",
                                { action: "mark_partial_received", version: po.version },
                                `Đã cập nhật ${po.code}: Nhận một phần.`
                              )
                            }
                            className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-semibold text-white"
                          >
                            Nhận 1 phần
                          </button>
                        )}
                        {(po.status === "ORDERED" || po.status === "PARTIAL_RECEIVED") && (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiAction(
                                  `/api/procurement/orders/${po.id}`,
                                  "PATCH",
                                  { action: "mark_completed", version: po.version },
                                  `Đã hoàn tất đơn mua hàng ${po.code}.`
                                )
                              }
                              className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white"
                            >
                              Hoàn tất
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => {
                                const note = window.prompt(
                                  `Cập nhật tiến độ / mã vận đơn cho ${po.code}:`,
                                  po.notes ?? ""
                                );
                                if (!note || note.trim().length < 1) return;
                                void apiAction(
                                  `/api/procurement/orders/${po.id}`,
                                  "PATCH",
                                  {
                                    action: "update_progress",
                                    version: po.version,
                                    notes: note.trim(),
                                  },
                                  `Đã cập nhật tiến độ cho ${po.code}.`
                                );
                              }}
                              className="rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                            >
                              Tiến độ
                            </button>
                          </>
                        )}
                        {(po.status === "DRAFT" || po.status === "ORDERED") && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              const reason = window.prompt(`Nhập lý do hủy ${po.code}:`);
                              if (!reason || reason.trim().length < 3) return;
                              void apiAction(
                                `/api/procurement/orders/${po.id}`,
                                "PATCH",
                                { action: "cancel", version: po.version, reason: reason.trim() },
                                `Đã hủy đơn mua hàng ${po.code}.`
                              );
                            }}
                            className="rounded border border-red-200 px-2 py-0.5 text-[11px] text-red-700 hover:bg-red-50"
                          >
                            Hủy
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void apiAction(
                              "/api/procurement/orders",
                              "POST",
                              { mode: "duplicate", sourcePurchaseOrderId: po.id },
                              `Đã sao chép ${po.code} thành mã PO mới.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#dce3d5] px-2 py-0.5 text-[11px] hover:bg-[#f4f7f1]"
                        >
                          <Copy className="h-3 w-3" /> Copy PO
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === "suppliers" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiAction(
                "/api/catalog/partners",
                "POST",
                {
                  code: supCode,
                  name: supName,
                  taxCode: supTax || null,
                  address: supAddress || null,
                  paymentTermDays: Number(supPayDays) || 30,
                  partnerType: "SUPPLIER",
                  contacts: supContactName.trim()
                    ? [
                        {
                          fullName: supContactName.trim(),
                          phone: supContactPhone.trim() || null,
                          email: supContactEmail.trim() || null,
                          isPrimary: true,
                        },
                      ]
                    : undefined,
                },
                `Đã thêm nhà cung cấp ${supName}.`
              );
              setSupCode("");
              setSupName("");
              setSupTax("");
              setSupAddress("");
              setSupContactName("");
              setSupContactPhone("");
              setSupContactEmail("");
            }}
            className="space-y-2 rounded-xl border border-[#dce3d5] bg-white p-3.5"
          >
            <div className="grid gap-2 md:grid-cols-6">
              <input required value={supCode} onChange={(e) => setSupCode(e.target.value)} placeholder="Mã NCC (VD: NCC001)*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs uppercase" />
              <input required value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Tên Nhà cung cấp / Đơn vị gia công*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
              <input value={supTax} onChange={(e) => setSupTax(e.target.value)} placeholder="Mã số thuế" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <input value={supAddress} onChange={(e) => setSupAddress(e.target.value)} placeholder="Địa chỉ NCC / Xưởng gia công" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <input type="number" min="0" value={supPayDays} onChange={(e) => setSupPayDays(e.target.value)} placeholder="Hạn TT (ngày)" title="Hạn thanh toán (ngày)" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div className="grid gap-2 md:grid-cols-6">
              <input value={supContactName} onChange={(e) => setSupContactName(e.target.value)} placeholder="Người liên hệ chính (Họ tên)" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
              <input value={supContactPhone} onChange={(e) => setSupContactPhone(e.target.value)} placeholder="SĐT / Zalo" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
              <input type="email" value={supContactEmail} onChange={(e) => setSupContactEmail(e.target.value)} placeholder="Email báo giá / đặt hàng" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
              <button type="submit" disabled={submitting} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
                <Plus className="h-3.5 w-3.5" /> Thêm NCC
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã NCC / MST</th>
                  <th className="px-3 py-2">Nhà cung cấp &amp; Địa chỉ</th>
                  <th className="px-3 py-2">Người liên hệ</th>
                  <th className="px-3 py-2">Mã NVL cung cấp / Gia công</th>
                  <th className="px-3 py-2 text-right">Cấu hình NCC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {suppliers.map((s) => {
                  const contacts = s.contacts ?? [];
                  const items = s.suppliedItems ?? [];
                  return (
                    <tr key={s.id} className="align-top hover:bg-[#f8faf6]">
                      <td className="px-3 py-2">
                        <div className="font-mono font-semibold">{s.code}</div>
                        <div className="font-mono text-[10px] text-[#526071]">{s.taxCode || "—"}</div>
                        <div className="text-[10px] text-[#526071]">Hạn TT: {s.paymentTermDays ?? 30} ngày</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-[#121826]">{s.name}</div>
                        {s.address && <div className="text-[10px] text-[#526071]">{s.address}</div>}
                      </td>
                      <td className="px-3 py-2">
                        {contacts.length === 0 ? (
                          <span className="text-[11px] italic text-[#526071]">Chưa có</span>
                        ) : (
                          <div className="space-y-1">
                            {contacts.map((ct) => (
                              <div key={ct.id} className="flex items-center justify-between gap-1 rounded bg-[#f8faf6] px-1.5 py-0.5 text-[10px]">
                                <div>
                                  <strong>{ct.fullName}</strong>
                                  {ct.position && ` (${ct.position})`}
                                  <div className="text-[#526071]">
                                    {[ct.phone, ct.email].filter(Boolean).join(" • ")}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void apiAction(
                                      `/api/catalog/partners/${s.id}/contacts?contactId=${encodeURIComponent(ct.id)}`,
                                      "DELETE",
                                      {},
                                      `Đã xóa liên hệ ${ct.fullName}.`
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
                      <td className="px-3 py-2">
                        {items.length === 0 ? (
                          <span className="text-[11px] italic text-[#526071]">Chưa khai báo mã NVL / Gia công</span>
                        ) : (
                          <div className="space-y-1">
                            {items.map((m) => (
                              <div key={m.id} className="flex items-center justify-between gap-1.5 rounded bg-[#f8faf6] px-2 py-1 text-[10px]">
                                <div>
                                  <span
                                    className={`mr-1 rounded px-1 py-0.5 font-bold ${
                                      m.supplyMode === "SUBCONTRACT"
                                        ? "bg-blue-100 text-blue-800"
                                        : "bg-emerald-100 text-emerald-800"
                                    }`}
                                  >
                                    {m.supplyMode === "SUBCONTRACT" ? "Gia công" : "Cung cấp"}
                                  </span>
                                  <strong className="font-mono">{m.sku}</strong> — {m.productName}
                                  <div className="text-[#526071]">
                                    Giá: {Number(m.unitPrice).toLocaleString("vi-VN")} đ/{m.unit} • Giao{" "}
                                    {m.leadTimeDays} ngày • MOQ {Number(m.moq)}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void apiAction(
                                      `/api/catalog/partners/${s.id}/products?itemId=${encodeURIComponent(m.id)}`,
                                      "DELETE",
                                      {},
                                      `Đã gỡ mã ${m.sku} khỏi NCC ${s.code}.`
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
                        <div className="inline-flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSupMat(s);
                              setEditingSupContact(null);
                              setMatProdId(products[0]?.id ?? "");
                              setMatMode("SUPPLY_NVL");
                              setMatPrice(products[0]?.defaultPrice ?? "0");
                              setMatLeadDays("7");
                              setMatMoq("1");
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded bg-[#3e5629] px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-[#2f431f]"
                          >
                            <Plus className="h-3 w-3" /> Mã NVL / Gia công
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSupContact(s);
                              setEditingSupMat(null);
                              setCtName("");
                              setCtPos("");
                              setCtPhone("");
                              setCtEmail("");
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[10px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                          >
                            <Plus className="h-3 w-3" /> Người liên hệ
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Inline Add Supplied / Subcontracted Material Panel */}
          {editingSupMat && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiAction(
                  `/api/catalog/partners/${editingSupMat.id}/products`,
                  "POST",
                  {
                    productId: matProdId,
                    supplyMode: matMode,
                    unitPrice: Number(matPrice) || 0,
                    leadTimeDays: Number(matLeadDays) || 7,
                    moq: Number(matMoq) || 1,
                  },
                  `Đã khai báo mã vật tư cho NCC ${editingSupMat.name}.`
                );
                setEditingSupMat(null);
              }}
              className="space-y-2.5 rounded-xl border-2 border-[#3e5629] bg-white p-4"
            >
              <div className="flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Khai báo Mã Nguyên liệu Cung cấp / Gia công — {editingSupMat.code} ({editingSupMat.name})
                </span>
                <button type="button" onClick={() => setEditingSupMat(null)} className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]">
                  Đóng
                </button>
              </div>
              <div className="grid gap-2 md:grid-cols-6">
                <select
                  value={matProdId}
                  onChange={(e) => {
                    setMatProdId(e.target.value);
                    const p = products.find((x) => x.id === e.target.value);
                    if (p?.defaultPrice) setMatPrice(p.defaultPrice);
                  }}
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                  ))}
                </select>
                <select value={matMode} onChange={(e) => setMatMode(e.target.value as "SUPPLY_NVL" | "SUBCONTRACT")} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                  <option value="SUPPLY_NVL">Cung cấp NVL / OEM</option>
                  <option value="SUBCONTRACT">Gia công ngoài (LGC)</option>
                </select>
                <input type="number" min="0" value={matPrice} onChange={(e) => setMatPrice(e.target.value)} placeholder="Đơn giá (VNĐ)" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
                <input type="number" min="0" value={matLeadDays} onChange={(e) => setMatLeadDays(e.target.value)} placeholder="Lead time (ngày)" title="Thời gian giao hàng (ngày)" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
                <button type="submit" disabled={submitting || !matProdId} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
                  Lưu Mã NVL
                </button>
              </div>
            </form>
          )}

          {/* Inline Add Supplier Contact Panel */}
          {editingSupContact && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiAction(
                  `/api/catalog/partners/${editingSupContact.id}/contacts`,
                  "POST",
                  {
                    fullName: ctName,
                    position: ctPos || null,
                    phone: ctPhone || null,
                    email: ctEmail || null,
                    isPrimary: (editingSupContact.contacts?.length ?? 0) === 0,
                  },
                  `Đã thêm người liên hệ "${ctName}" cho NCC ${editingSupContact.name}.`
                );
                setEditingSupContact(null);
              }}
              className="space-y-2.5 rounded-xl border-2 border-[#3e5629] bg-white p-4"
            >
              <div className="flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Thêm Người liên hệ NCC — {editingSupContact.code} ({editingSupContact.name})
                </span>
                <button type="button" onClick={() => setEditingSupContact(null)} className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]">
                  Đóng
                </button>
              </div>
              <div className="grid gap-2 md:grid-cols-5">
                <input required value={ctName} onChange={(e) => setCtName(e.target.value)} placeholder="Họ tên*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <input value={ctPos} onChange={(e) => setCtPos(e.target.value)} placeholder="Chức vụ / Bộ phận" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <input value={ctPhone} onChange={(e) => setCtPhone(e.target.value)} placeholder="SĐT / Zalo" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <input type="email" value={ctEmail} onChange={(e) => setCtEmail(e.target.value)} placeholder="Email" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
                <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
                  Lưu Liên hệ
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
