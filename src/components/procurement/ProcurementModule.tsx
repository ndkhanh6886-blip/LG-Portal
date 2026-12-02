"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Copy, Download, Plus, RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react";

interface PartnerRow {
  id: string;
  code: string;
  name: string;
  taxCode: string | null;
}

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
}

interface ProductRow {
  id: string;
  sku: string;
  name: string;
}

interface PrRow {
  id: string;
  code: string;
  departmentName: string;
  purpose: string;
  status: string;
  version: number;
  items: Array<{ sku: string; productName: string; requestedQty: string }>;
}

interface PoRow {
  id: string;
  code: string;
  supplierName: string;
  purchasePurpose: string;
  expectedDeliveryDate: string | null;
  status: string;
  grandTotal: string;
  version: number;
  items: Array<{ sku: string; productName: string; quantity: string }>;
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

  const [prDeptId, setPrDeptId] = useState("");
  const [prPurpose, setPrPurpose] = useState("PRODUCTION");
  const [prProdId, setPrProdId] = useState("");
  const [prQty, setPrQty] = useState("10");

  const [poSupId, setPoSupId] = useState("");
  const [poPurpose, setPoPurpose] = useState("PRODUCTION");
  const [poProdId, setPoProdId] = useState("");
  const [poQty, setPoQty] = useState("10");
  const [poPrice, setPoPrice] = useState("0");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sRes, lRes, pRes, prRes, poRes] = await Promise.all([
        fetch("/api/catalog/partners?partnerType=SUPPLIER&pageSize=100"),
        fetch("/api/catalog/locations"),
        fetch("/api/catalog/products?pageSize=100"),
        fetch("/api/procurement/requests?pageSize=30"),
        fetch("/api/procurement/orders?pageSize=30"),
      ]);
      const [sData, lData, pData, prData, poData] = await Promise.all([
        sRes.json(),
        lRes.json(),
        pRes.json(),
        prRes.json(),
        poRes.json(),
      ]);
      setSuppliers(sData.items ?? []);
      setDepartments(lData.departments ?? []);
      setProducts(pData.items ?? []);
      setPrs(prData.items ?? []);
      setPos(poData.items ?? []);
      if (sData.items?.[0]) setPoSupId((prev) => prev || sData.items[0].id);
      if (lData.departments?.[0]) setPrDeptId((prev) => prev || lData.departments[0].id);
      if (pData.items?.[0]) {
        setPrProdId((prev) => prev || pData.items[0].id);
        setPoProdId((prev) => prev || pData.items[0].id);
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
            onSubmit={(e) => {
              e.preventDefault();
              void apiAction(
                "/api/procurement/requests",
                "POST",
                {
                  departmentId: prDeptId,
                  purpose: prPurpose,
                  items: [{ productId: prProdId, requestedQty: Number(prQty) }],
                },
                "Đã gửi Phiếu đề xuất (PR) chờ Quản lý duyệt."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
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
            <select value={prProdId} onChange={(e) => setPrProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-2">
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
              ))}
            </select>
            <input type="number" min="1" value={prQty} onChange={(e) => setPrQty(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !prProdId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Lập PR
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã PR</th>
                  <th className="px-3 py-2">Phòng đề xuất</th>
                  <th className="px-3 py-2">Mục đích</th>
                  <th className="px-3 py-2">Hàng hóa</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {prs.map((pr) => (
                  <tr key={pr.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{pr.code}</td>
                    <td className="px-3 py-2">{pr.departmentName}</td>
                    <td className="px-3 py-2">{pr.purpose}</td>
                    <td className="px-3 py-2 text-[11px]">
                      {pr.items.map((i) => `${i.sku} × ${Number(i.requestedQty)}`).join(", ")}
                    </td>
                    <td className="px-3 py-2 font-semibold text-[#3e5629]">{pr.status}</td>
                    <td className="px-3 py-2 text-right">
                      {pr.status === "SUBMITTED" && (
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
                      )}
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
            onSubmit={(e) => {
              e.preventDefault();
              void apiAction(
                "/api/procurement/orders",
                "POST",
                {
                  mode: "create",
                  supplierId: poSupId,
                  purchasePurpose: poPurpose,
                  items: [{ productId: poProdId, quantity: Number(poQty), unitPrice: Number(poPrice) }],
                },
                "Đã lập đơn mua hàng PO mới."
              );
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={poSupId} onChange={(e) => setPoSupId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Chọn NCC --</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
              ))}
            </select>
            <select value={poPurpose} onChange={(e) => setPoPurpose(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="PRODUCTION">Mua cho Sản xuất</option>
              <option value="RD">Mua cho Nghiên cứu</option>
              <option value="OEM">Mua OEM</option>
            </select>
            <select value={poProdId} onChange={(e) => setPoProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
              ))}
            </select>
            <input type="number" min="1" value={poQty} onChange={(e) => setPoQty(e.target.value)} placeholder="SL" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input type="number" min="0" value={poPrice} onChange={(e) => setPoPrice(e.target.value)} placeholder="Đơn giá" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !poSupId || !poProdId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Lập PO
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã PO</th>
                  <th className="px-3 py-2">Nhà cung cấp</th>
                  <th className="px-3 py-2">Mục đích</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Tổng tiền</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {pos.map((po) => (
                  <tr key={po.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{po.code}</td>
                    <td className="px-3 py-2">{po.supplierName}</td>
                    <td className="px-3 py-2">{po.purchasePurpose}</td>
                    <td className="px-3 py-2 font-semibold text-[#3e5629]">{po.status}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(po.grandTotal).toLocaleString("vi-VN")} đ
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1.5">
                        {po.status === "DRAFT" && (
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
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void apiAction(
                              "/api/procurement/orders",
                              "POST",
                              { mode: "duplicate", sourcePurchaseOrderId: po.id },
                              `Đã nhân đôi ${po.code} thành mã PO mới.`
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

      {subTab === "suppliers" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiAction(
                "/api/catalog/partners",
                "POST",
                { code: supCode, name: supName, partnerType: "SUPPLIER" },
                `Đã thêm nhà cung cấp ${supName}.`
              );
              setSupCode("");
              setSupName("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-4"
          >
            <input required value={supCode} onChange={(e) => setSupCode(e.target.value)} placeholder="Mã NCC (VD: NCC001)*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs uppercase" />
            <input required value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Tên Nhà cung cấp*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              Thêm NCC
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã NCC</th>
                  <th className="px-3 py-2">Tên Nhà cung cấp</th>
                  <th className="px-3 py-2">MST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {suppliers.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{s.code}</td>
                    <td className="px-3 py-2">{s.name}</td>
                    <td className="px-3 py-2 font-mono">{s.taxCode || "—"}</td>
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
