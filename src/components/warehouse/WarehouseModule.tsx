"use client";

import React, { useCallback, useEffect, useState } from "react";
import { apiJson, firstHttpError, safeJson, withoutForbidden } from "@/lib/client/api";
import { EMPTY_FILTERS, ReportFilterBar, filterQuery, type ReportFilters } from "@/components/shared/ReportFilterBar";
import { DeptStocktakePanel } from "@/components/warehouse/DeptStocktakePanel";
import { Download, Lock, Plus, RefreshCw, CheckCircle2, AlertTriangle, Trash2, Printer } from "lucide-react";
import { DEFAULT_COMPANY_PROFILE, type CompanyProfile } from "@/lib/company-profile";

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  itemGroup: string;
  isStockTracked: boolean;
  requiresLotSerial: boolean;
  unit: string;
  minStockQty: string;
  defaultPrice: string;
  manufacturer?: string | null;
  originCountry?: string | null;
  warrantyMonths?: number;
  specs?: string | null;
  standardAccessories?: string | null;
  version: number;
}

interface LocationRow {
  id: string;
  code: string;
  name: string;
}

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
}

interface StockRow {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  itemGroup: string;
  unit: string;
  locationName: string;
  lotCode: string;
  serialNo: string;
  expiryDate: string | null;
  qtyOnHand: string;
  qtyReserved: string;
}

interface ReceiptRow {
  id: string;
  code: string;
  receiptType: string;
  locationName: string;
  status: string;
  receiptDate: string;
  version: number;
  items: Array<{ sku: string; productName: string; lotCode: string; quantity: string }>;
}

interface SlipRow {
  id: string;
  code: string;
  slipType: string;
  locationName: string;
  targetDepartmentName: string | null;
  status: string;
  isLockedForWarehouse: boolean;
  deliveryDate: string;
  version: number;
  items: Array<{ sku: string; productName: string; lotCode: string; quantity: string }>;
}

interface DeptBalRow {
  id: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  lotCode: string;
  qtyOnHand: string;
}

const ITEM_GROUP_LABELS: Record<string, string> = {
  NVL: "Hàng NVL",
  FINISHED_GOOD: "Hàng sản xuất",
  OEM: "Hàng OEM",
  DEMO: "Hàng Demo (mã riêng)",
  RD_EQUIPMENT: "Thiết bị R&D",
  SERVICE: "Dịch vụ (không tồn kho)",
};

const PN_TYPE_LABELS: Record<string, string> = {
  PO_NVL_OEM: "PN Mua hàng NVL/OEM",
  PRODUCTION_FG: "PN Sản xuất (Đạt QC)",
  PRODUCTION_DEMO: "PN Hàng Demo (Đạt QC)",
  DEPT_NVL_RETURN: "PN Hoàn trả NVL",
  CUSTOMER_RMA: "PN Khách trả (Sau QC)",
};

type SubTab = "catalog" | "stock" | "receipts_slips" | "dept_nvl";

export function WarehouseModule() {
  const [subTab, setSubTab] = useState<SubTab>("catalog");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [receipts, setReceipts] = useState<ReceiptRow[]>([]);
  const [slips, setSlips] = useState<SlipRow[]>([]);
  const [deptBalances, setDeptBalances] = useState<DeptBalRow[]>([]);
  const [openPos, setOpenPos] = useState<
    Array<{
      id: string;
      code: string;
      supplierName: string;
      status: string;
      items?: Array<{ productId: string; quantity: string; receivedQty: string }>;
    }>
  >([]);
  const [openSos, setOpenSos] = useState<
    Array<{ id: string; code: string; partnerName: string; fulfillmentStatus?: string }>
  >([]);
  const [company, setCompany] = useState<CompanyProfile>(DEFAULT_COMPANY_PROFILE);
  const [printDoc, setPrintDoc] = useState<
    | { kind: "PN"; doc: ReceiptRow }
    | { kind: "PG"; doc: SlipRow }
    | null
  >(null);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [pnFilters, setPnFilters] = useState<ReportFilters>(EMPTY_FILTERS);
  const [pgFilters, setPgFilters] = useState<ReportFilters>(EMPTY_FILTERS);

  // Quick-create product form
  const [newSku, setNewSku] = useState("");
  const [newName, setNewName] = useState("");
  const [newGroup, setNewGroup] = useState("NVL");
  const [newUnit, setNewUnit] = useState("Cái");
  const [newPrice, setNewPrice] = useState("0");
  const [newReqLot, setNewReqLot] = useState(false);

  // Equipment Configuration (Specs & Standard Accessories) editor
  const [editingProd, setEditingProd] = useState<ProductRow | null>(null);
  const [cfgMfg, setCfgMfg] = useState("");
  const [cfgOrigin, setCfgOrigin] = useState("");
  const [cfgWarranty, setCfgWarranty] = useState("12");
  const [cfgSpecs, setCfgSpecs] = useState("");
  const [cfgAccessories, setCfgAccessories] = useState("");

  // Services carry no stock: never offer them on PN / PG lines.
  const stockProducts = products.filter((p) => p.isStockTracked);

  // Multi-line PN form
  const [pnType, setPnType] = useState("PO_NVL_OEM");
  const [pnLocId, setPnLocId] = useState("");
  const [pnPoId, setPnPoId] = useState("");
  const [pnLines, setPnLines] = useState<
    Array<{ productId: string; lotCode: string; expiryDate: string; quantity: string }>
  >([{ productId: "", lotCode: "", expiryDate: "", quantity: "10" }]);

  // Multi-line PG form
  const [pgType, setPgType] = useState("PR_DEPT_ISSUE");
  const [pgLocId, setPgLocId] = useState("");
  const [pgDeptId, setPgDeptId] = useState("");
  const [pgSoId, setPgSoId] = useState("");
  const [pgLines, setPgLines] = useState<Array<{ productId: string; lotCode: string; quantity: string }>>([
    { productId: "", lotCode: "", quantity: "5" },
  ]);

  // Debounce search 300ms
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadMeta = useCallback(async () => {
    const [res, compRes] = await Promise.all([
      fetch("/api/catalog/locations"),
      fetch("/api/admin/company"),
    ]);
    if (compRes.ok) {
      const cData = (await compRes.json()) as { profile?: CompanyProfile };
      if (cData.profile) setCompany(cData.profile);
    }
    if (!res.ok) return;
    const data = (await res.json()) as { locations: LocationRow[]; departments: DepartmentRow[] };
    setLocations(data.locations);
    setDepartments(data.departments);
    if (data.locations[0]) {
      setPnLocId((prev) => prev || data.locations[0]!.id);
      setPgLocId((prev) => prev || data.locations[0]!.id);
    }
    const rdDept = data.departments.find((d) => d.code === "RD") ?? data.departments[0];
    if (rdDept) setPgDeptId((prev) => prev || rdDept.id);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qParam = encodeURIComponent(debouncedSearch);
      const locParam = encodeURIComponent(locationFilter);
      const [pRes, sRes, rRes, gRes, dRes, poRes, soRes] = await Promise.all([
        fetch(`/api/catalog/products?q=${qParam}&pageSize=50`),
        fetch(`/api/warehouse/stock?q=${qParam}&locationId=${locParam}&pageSize=50`),
        fetch(`/api/warehouse/receipts?${filterQuery(pnFilters, { pageSize: "25" })}`),
        fetch(`/api/warehouse/slips?${filterQuery(pgFilters, { pageSize: "25" })}`),
        fetch(`/api/warehouse/dept-materials`),
        fetch(`/api/procurement/orders?pageSize=30`),
        fetch(`/api/sales/orders?pageSize=30`),
      ]);
      const httpWarning = firstHttpError(pRes, sRes, rRes, gRes, dRes, ...withoutForbidden(poRes, soRes));
      if (!pRes.ok || !sRes.ok) {
        setError("Không thể tải dữ liệu kho từ máy chủ. Vui lòng kiểm tra phiên đăng nhập.");
        return;
      }
      const [pData, sData, rData, gData, dData, poData, soData] = await Promise.all([
        safeJson(pRes),
        safeJson(sRes),
        safeJson(rRes),
        safeJson(gRes),
        safeJson(dRes),
        safeJson(poRes),
        safeJson(soRes),
      ]);
      if (httpWarning) setError(httpWarning);
      setProducts(pData.items ?? []);
      setStock(sData.items ?? []);
      setReceipts(rData.items ?? []);
      setSlips(gData.items ?? []);
      setDeptBalances(dData.items ?? []);
      // Only documents that can still be received / delivered against.
      setOpenPos(
        ((poData.items ?? []) as typeof openPos).filter((po) =>
          ["APPROVED", "ORDERED", "PARTIAL_RECEIVED"].includes(po.status)
        )
      );
      setOpenSos(
        ((soData.items ?? []) as typeof openSos).filter(
          (so) => !["DELIVERED", "CANCELED"].includes(so.fulfillmentStatus ?? "")
        )
      );
      const firstStock = ((pData.items ?? []) as ProductRow[]).find((p) => p.isStockTracked);
      if (firstStock) {
        const firstPid = firstStock.id;
        setPnLines((prev) =>
          prev.map((l, idx) => (idx === 0 && !l.productId ? { ...l, productId: firstPid } : l))
        );
        setPgLines((prev) =>
          prev.map((l, idx) => (idx === 0 && !l.productId ? { ...l, productId: firstPid } : l))
        );
      }
    } catch {
      setError("Mất kết nối máy chủ khi tải dữ liệu Kho & Danh mục.");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, locationFilter, pnFilters, pgFilters]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/catalog/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: newSku,
          name: newName,
          itemGroup: newGroup,
          unit: newUnit,
          defaultPrice: Number(newPrice) || 0,
          requiresLotSerial: newReqLot,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; item?: ProductRow };
      if (!res.ok) {
        setError(data.error ?? `Lỗi tạo mã hàng (HTTP ${res.status}).`);
        return;
      }
      setNotice(`Đã tạo mã hàng ${data.item?.sku} thành công.`);
      setNewSku("");
      setNewName("");
      await loadData();
    } catch {
      setError("Lỗi kết nối khi lưu mã hàng. Dữ liệu chưa được lưu lên máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
        new Date()
      );
      const validItems = pnLines
        .filter((l) => l.productId && Number(l.quantity) > 0)
        .map((l) => ({
          productId: l.productId,
          lotCode: l.lotCode || null,
          expiryDate: l.expiryDate || null,
          quantity: Number(l.quantity),
        }));
      if (validItems.length === 0) {
        setError("Cần ít nhất 1 dòng hàng hợp lệ để lập phiếu nhập.");
        return;
      }
      const res = await fetch("/api/warehouse/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receiptType: pnType,
          locationId: pnLocId,
          purchaseOrderId: pnType === "PO_NVL_OEM" ? pnPoId || null : null,
          receiptDate: today,
          items: validItems,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; item?: { code: string } };
      if (!res.ok) {
        setError(data.error ?? `Lỗi lập phiếu nhập (HTTP ${res.status}).`);
        return;
      }
      setNotice(
        `Đã lập phiếu nhập ${data.item?.code} (${validItems.length} dòng hàng — Chờ Kho xác nhận để cộng tồn).`
      );
      setPnLines([{ productId: stockProducts[0]?.id ?? "", lotCode: "", expiryDate: "", quantity: "10" }]);
      await loadData();
    } catch {
      setError("Lỗi kết nối khi lập phiếu nhập.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReceipt(r: ReceiptRow) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/warehouse/receipts/${r.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: r.version }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Không thể xác nhận phiếu ${r.code} (HTTP ${res.status}).`);
        return;
      }
      setNotice(`Kho đã xác nhận nhập ${r.code} và cộng dồn tồn kho tập trung.`);
      await loadData();
    } catch {
      setError("Lỗi kết nối khi xác nhận nhập kho.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateSlip(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
        new Date()
      );
      const validItems = pgLines
        .filter((l) => l.productId && Number(l.quantity) > 0)
        .map((l) => ({
          productId: l.productId,
          lotCode: l.lotCode || null,
          quantity: Number(l.quantity),
        }));
      if (validItems.length === 0) {
        setError("Cần ít nhất 1 dòng hàng hợp lệ để xuất kho.");
        return;
      }
      const res = await fetch("/api/warehouse/slips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slipType: pgType,
          locationId: pgLocId,
          targetDepartmentId: pgType === "PR_DEPT_ISSUE" ? pgDeptId : null,
          salesOrderId: pgType === "SO_DELIVERY" ? pgSoId || null : null,
          deliveryDate: today,
          issueImmediately: true,
          items: validItems,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; item?: { code: string } };
      if (!res.ok) {
        setError(data.error ?? `Lỗi xuất kho (HTTP ${res.status}).`);
        return;
      }
      setNotice(
        `Đã phát hành phiếu xuất ${data.item?.code} (${validItems.length} dòng hàng — tự động khóa chỉnh sửa với Kho).`
      );
      setPgLines([{ productId: stockProducts[0]?.id ?? "", lotCode: "", quantity: "5" }]);
      await loadData();
    } catch {
      setError("Lỗi kết nối khi xuất kho.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSlipAction(slip: SlipRow, payload: Record<string, unknown>, successMsg: string) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiJson(`/api/warehouse/slips/${slip.id}`, {
        method: "PATCH",
        json: { ...payload, version: slip.version },
      });
      setNotice(successMsg);
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeptAction(payload: Record<string, unknown>, successMsg: string) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/warehouse/dept-materials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Thao tác NVL bộ phận thất bại (HTTP ${res.status}).`);
        return;
      }
      setNotice(successMsg);
      await loadData();
    } catch {
      setError("Lỗi kết nối khi cập nhật NVL bộ phận.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["catalog", "Danh mục hàng hóa"],
              ["stock", "Tồn kho tập trung"],
              ["receipts_slips", "Phiếu Nhập (5 PN) & Xuất (PG)"],
              ["dept_nvl", "NVL tại Bộ phận (RD/Lắp ráp/QC)"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                subTab === key
                  ? "bg-[#3e5629] text-white"
                  : "bg-white text-[#526071] border border-[#dce3d5] hover:bg-[#f4f7f1]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="search"
            name="lg-warehouse-search"
            autoComplete="off"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Tìm SKU, tên không dấu, Lot..."
            className="w-56 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs focus:border-[#3e5629] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#121826] hover:bg-[#f4f7f1]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Làm mới
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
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

      {/* SUB-TAB 1: MASTER CATALOG */}
      {subTab === "catalog" && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateProduct}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-7"
          >
            <input
              required
              autoComplete="off"
              value={newSku}
              onChange={(e) => setNewSku(e.target.value)}
              placeholder="Mã hàng (SKU)*"
              className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs uppercase"
            />
            <input
              required
              autoComplete="off"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Tên hàng hóa / thiết bị*"
              className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2"
            />
            <select
              value={newGroup}
              onChange={(e) => setNewGroup(e.target.value)}
              className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
            >
              {Object.entries(ITEM_GROUP_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input
              value={newUnit}
              onChange={(e) => setNewUnit(e.target.value)}
              placeholder="ĐVT"
              className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
            />
            <input
              type="number"
              min="0"
              value={newPrice}
              onChange={(e) => setNewPrice(e.target.value)}
              placeholder="Đơn giá (0đ OK)"
              className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm mã
            </button>
            <label className="col-span-full flex items-center gap-2 text-xs text-[#526071]">
              <input
                type="checkbox"
                checked={newReqLot}
                onChange={(e) => setNewReqLot(e.target.checked)}
              />
              Bắt buộc truy xuất Lot/Serial khi nhập/xuất (chặn CB20 nếu thiếu)
            </label>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2">Tên hàng hóa</th>
                  <th className="px-3 py-2">Nhóm</th>
                  <th className="px-3 py-2">ĐVT</th>
                  <th className="px-3 py-2 text-right">Đơn giá</th>
                  <th className="px-3 py-2">Quản lý tồn / Cấu hình KT</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {products.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-[#526071]">
                      Chưa có hàng hóa nào. Hãy thêm mã hàng đầu tiên ở form trên.
                    </td>
                  </tr>
                ) : (
                  products.map((p) => (
                    <tr key={p.id} className="hover:bg-[#f8faf6]">
                      <td className="px-3 py-2 font-mono font-semibold text-[#121826]">{p.sku}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium">{p.name}</div>
                        {p.manufacturer && (
                          <div className="text-[10px] text-[#526071]">
                            {p.manufacturer}
                            {p.originCountry ? ` • ${p.originCountry}` : ""} • BH{" "}
                            {p.warrantyMonths ?? 12} tháng
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded bg-[#f4f7f1] px-2 py-0.5 text-[11px] font-medium text-[#3e5629]">
                          {ITEM_GROUP_LABELS[p.itemGroup] ?? p.itemGroup}
                        </span>
                      </td>
                      <td className="px-3 py-2">{p.unit}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {Number(p.defaultPrice).toLocaleString("vi-VN")} đ
                      </td>
                      <td className="px-3 py-2 text-[11px] text-[#526071]">
                        <div>
                          {p.isStockTracked ? "Theo dõi tồn kho" : "Dịch vụ (không quản lý tồn kho)"}
                          {p.requiresLotSerial ? " • Bắt buộc Lot/SN" : ""}
                        </div>
                        <div className="text-[10px]">
                          {p.specs ? (
                            <span className="text-emerald-700 font-semibold">Đã có Thông số KT &amp; Phụ kiện</span>
                          ) : (
                            <span className="text-amber-700">Chưa khai báo Thông số KT</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingProd(p);
                            setCfgMfg(p.manufacturer ?? "");
                            setCfgOrigin(p.originCountry ?? "");
                            setCfgWarranty(String(p.warrantyMonths ?? 12));
                            setCfgSpecs(p.specs ?? "");
                            setCfgAccessories(p.standardAccessories ?? "");
                          }}
                          className="rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                        >
                          Cấu hình KT
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Equipment Specs & Standard Accessories Editor */}
          {editingProd && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (submitting) return;
                setSubmitting(true);
                setError(null);
                setNotice(null);
                try {
                  const res = await fetch(`/api/catalog/products/${editingProd.id}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      version: editingProd.version,
                      manufacturer: cfgMfg || null,
                      originCountry: cfgOrigin || null,
                      warrantyMonths: Number(cfgWarranty) || 12,
                      specs: cfgSpecs || null,
                      standardAccessories: cfgAccessories || null,
                    }),
                  });
                  const data = (await res.json().catch(() => ({}))) as { error?: string };
                  if (!res.ok) {
                    setError(data.error ?? "Lưu cấu hình thiết bị thất bại.");
                    return;
                  }
                  setNotice(
                    `Đã lưu Thông số kỹ thuật & Phụ kiện tiêu chuẩn cho ${editingProd.sku} (tự động hiển thị trên Báo giá A4).`
                  );
                  setEditingProd(null);
                  await loadData();
                } catch {
                  setError("Lỗi kết nối khi lưu cấu hình thiết bị.");
                } finally {
                  setSubmitting(false);
                }
              }}
              className="space-y-3 rounded-xl border-2 border-[#3e5629] bg-white p-4"
            >
              <div className="flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <div className="text-xs font-bold text-[#3e5629]">
                  Cấu hình Thiết bị &amp; Phụ kiện cho Báo giá — {editingProd.sku} ({editingProd.name})
                </div>
                <button
                  type="button"
                  onClick={() => setEditingProd(null)}
                  className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]"
                >
                  Đóng
                </button>
              </div>
              <div className="grid gap-2 md:grid-cols-3">
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Hãng sản xuất
                  </label>
                  <input
                    value={cfgMfg}
                    onChange={(e) => setCfgMfg(e.target.value)}
                    placeholder="VD: Loc Giang Science Co., Ltd."
                    className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Xuất xứ
                  </label>
                  <input
                    value={cfgOrigin}
                    onChange={(e) => setCfgOrigin(e.target.value)}
                    placeholder="VD: Việt Nam / Đức"
                    className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Thời hạn bảo hành (tháng)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="120"
                    value={cfgWarranty}
                    onChange={(e) => setCfgWarranty(e.target.value)}
                    className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Thông số kỹ thuật chi tiết (mỗi ý 1 dòng — tự in lên Báo giá A4)
                  </label>
                  <textarea
                    rows={5}
                    value={cfgSpecs}
                    onChange={(e) => setCfgSpecs(e.target.value)}
                    placeholder="- Công suất block: 96 giếng × 0.2 ml&#10;- Dải nhiệt độ: 4°C – 99.9°C&#10;- Độ chính xác: ±0.2°C..."
                    className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">
                    Cấu hình cung cấp &amp; Phụ kiện tiêu chuẩn kèm theo
                  </label>
                  <textarea
                    rows={5}
                    value={cfgAccessories}
                    onChange={(e) => setCfgAccessories(e.target.value)}
                    placeholder="- 01 Máy chính&#10;- 01 Dây nguồn chuẩn EU&#10;- 01 Bộ chứng nhận CO/CQ & HDSD..."
                    className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingProd(null)}
                  className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
                >
                  Lưu Cấu hình Thiết bị
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* SUB-TAB 2: CENTRAL WAREHOUSE STOCK */}
      {subTab === "stock" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Tất cả địa điểm kho (HCMC &amp; Tây Ninh)</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <a
              href={`/api/warehouse/stock?format=xlsx&q=${encodeURIComponent(debouncedSearch)}&locationId=${encodeURIComponent(locationFilter)}`}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất Excel tồn kho theo Lot
            </a>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2">Tên hàng</th>
                  <th className="px-3 py-2">Địa điểm kho</th>
                  <th className="px-3 py-2">Lot / Serial</th>
                  <th className="px-3 py-2 text-right">Tồn thực tế</th>
                  <th className="px-3 py-2 text-right">Khả dụng (ATP)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {stock.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-[#526071]">
                      Chưa có tồn kho tập trung. Hãy lập và xác nhận Phiếu Nhập (PN).
                    </td>
                  </tr>
                ) : (
                  stock.map((s) => {
                    const onHand = Number(s.qtyOnHand);
                    const atp = onHand - Number(s.qtyReserved);
                    return (
                      <tr key={s.id} className="hover:bg-[#f8faf6]">
                        <td className="px-3 py-2 font-mono font-semibold">{s.sku}</td>
                        <td className="px-3 py-2">{s.productName}</td>
                        <td className="px-3 py-2">{s.locationName}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">
                          {[s.lotCode, s.serialNo].filter(Boolean).join(" / ") || "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {onHand} {s.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700">
                          {atp} {s.unit}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: RECEIPTS (5 PN TYPES) & SLIPS (LOCKED PG) */}
      {subTab === "receipts_slips" && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Left: PN */}
          <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4">
            <h3 className="text-sm font-bold text-[#3e5629]">Phiếu Nhập Kho (5 loại PN)</h3>
            <ReportFilterBar
              value={pnFilters}
              onChange={setPnFilters}
              partnerType="SUPPLIER"
              partnerLabel="Tất cả nhà cung cấp"
              excelHref={`/api/warehouse/receipts?${filterQuery(pnFilters)}`}
            />
            <form onSubmit={handleCreateReceipt} className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  value={pnType}
                  onChange={(e) => setPnType(e.target.value)}
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  {Object.entries(PN_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <select
                  value={pnLocId}
                  onChange={(e) => setPnLocId(e.target.value)}
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              {pnType === "PO_NVL_OEM" && (
                <select
                  value={pnPoId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setPnPoId(id);
                    // Pre-fill the PN with what is still outstanding on the PO.
                    const po = openPos.find((p) => p.id === id);
                    const remaining = (po?.items ?? [])
                      .map((i) => ({ productId: i.productId, left: Number(i.quantity) - Number(i.receivedQty) }))
                      .filter((i) => i.left > 0);
                    if (remaining.length > 0) {
                      setPnLines(
                        remaining.map((i) => ({ productId: i.productId, lotCode: "", expiryDate: "", quantity: String(i.left) }))
                      );
                    }
                  }}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="">-- Liên kết Đơn mua hàng PO (tùy chọn) --</option>
                  {openPos.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.code} — {po.supplierName}
                    </option>
                  ))}
                </select>
              )}
              <div className="space-y-1.5">
                {pnLines.map((line, idx) => (
                  <div key={idx} className="grid gap-1.5 sm:grid-cols-12">
                    <select
                      value={line.productId}
                      onChange={(e) =>
                        setPnLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, productId: e.target.value } : x))
                        )
                      }
                      className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs sm:col-span-5"
                    >
                      {stockProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={line.lotCode}
                      onChange={(e) =>
                        setPnLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, lotCode: e.target.value } : x))
                        )
                      }
                      placeholder="Số Lot"
                      className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase sm:col-span-2"
                    />
                    <input
                      type="date"
                      value={line.expiryDate}
                      onChange={(e) =>
                        setPnLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, expiryDate: e.target.value } : x))
                        )
                      }
                      title="Hạn dùng (Expiry)"
                      className="rounded-md border border-[#dce3d5] px-1.5 py-1.5 text-[11px] sm:col-span-2"
                    />
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={line.quantity}
                      onChange={(e) =>
                        setPnLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x))
                        )
                      }
                      placeholder="SL"
                      className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs sm:col-span-2"
                    />
                    <button
                      type="button"
                      disabled={pnLines.length <= 1}
                      onClick={() => setPnLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex items-center justify-center rounded-md border border-[#dce3d5] text-[#526071] hover:bg-red-50 hover:text-red-700 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPnLines((prev) => [
                      ...prev,
                      { productId: stockProducts[0]?.id ?? "", lotCode: "", expiryDate: "", quantity: "1" },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                >
                  <Plus className="h-3 w-3" /> Thêm dòng
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                >
                  Lập PN ({pnLines.length} dòng)
                </button>
              </div>
            </form>

            <div className="divide-y divide-[#eef2ea] border-t border-[#dce3d5] pt-2">
              {receipts.map((r) => (
                <div key={r.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <div className="font-mono font-semibold text-[#121826]">
                      {r.code}{" "}
                      <span className="font-sans text-[11px] font-normal text-[#526071]">
                        ({PN_TYPE_LABELS[r.receiptType] ?? r.receiptType})
                      </span>
                    </div>
                    <div className="text-[11px] text-[#526071]">
                      {r.items.map((i) => `${i.sku} × ${Number(i.quantity)}`).join(", ")}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPrintDoc({ kind: "PN", doc: r })}
                      className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                    >
                      <Printer className="h-3 w-3" /> In A4
                    </button>
                    {r.status === "PENDING_CONFIRM" ? (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleConfirmReceipt(r)}
                        className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                      >
                        Kho xác nhận nhập
                      </button>
                    ) : (
                      <span className="rounded bg-[#f4f7f1] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629]">
                        {r.status}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right: PG */}
          <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4">
            <h3 className="text-sm font-bold text-[#3e5629]">
              Phiếu Xuất Kho (PG — Kho khóa sửa sau phát hành)
            </h3>
            <ReportFilterBar
              value={pgFilters}
              onChange={setPgFilters}
              partnerType="CUSTOMER"
              partnerLabel="Tất cả khách hàng"
              excelHref={`/api/warehouse/slips?${filterQuery(pgFilters)}`}
            />
            <form onSubmit={handleCreateSlip} className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  value={pgType}
                  onChange={(e) => setPgType(e.target.value)}
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="PR_DEPT_ISSUE">Xuất NVL cho Bộ phận (PR)</option>
                  <option value="SO_DELIVERY">Xuất giao hàng (SO / PGH)</option>
                </select>
                <select
                  value={pgLocId}
                  onChange={(e) => setPgLocId(e.target.value)}
                  className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              {pgType === "PR_DEPT_ISSUE" && (
                <select
                  value={pgDeptId}
                  onChange={(e) => setPgDeptId(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  {departments
                    .filter((d) => ["ASSEMBLY", "RD", "QC"].includes(d.code))
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        Phòng nhận: {d.name}
                      </option>
                    ))}
                </select>
              )}
              {pgType === "SO_DELIVERY" && (
                <select
                  value={pgSoId}
                  onChange={(e) => setPgSoId(e.target.value)}
                  className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs"
                >
                  <option value="">-- Liên kết Đơn hàng SO (tùy chọn) --</option>
                  {openSos.map((so) => (
                    <option key={so.id} value={so.id}>
                      {so.code} — {so.partnerName}
                    </option>
                  ))}
                </select>
              )}
              <div className="space-y-1.5">
                {pgLines.map((line, idx) => (
                  <div key={idx} className="grid gap-1.5 sm:grid-cols-12">
                    <select
                      value={line.productId}
                      onChange={(e) =>
                        setPgLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, productId: e.target.value } : x))
                        )
                      }
                      className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs sm:col-span-6"
                    >
                      {stockProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={line.lotCode}
                      onChange={(e) =>
                        setPgLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, lotCode: e.target.value } : x))
                        )
                      }
                      placeholder="Số Lot xuất"
                      className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase sm:col-span-3"
                    />
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={line.quantity}
                      onChange={(e) =>
                        setPgLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x))
                        )
                      }
                      placeholder="SL"
                      className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs sm:col-span-2"
                    />
                    <button
                      type="button"
                      disabled={pgLines.length <= 1}
                      onClick={() => setPgLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex items-center justify-center rounded-md border border-[#dce3d5] text-[#526071] hover:bg-red-50 hover:text-red-700 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPgLines((prev) => [
                      ...prev,
                      { productId: stockProducts[0]?.id ?? "", lotCode: "", quantity: "1" },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#3e5629] px-2 py-1 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                >
                  <Plus className="h-3 w-3" /> Thêm dòng
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:opacity-50"
                >
                  Xuất PG ({pgLines.length} dòng)
                </button>
              </div>
            </form>

            <div className="divide-y divide-[#eef2ea] border-t border-[#dce3d5] pt-2">
              {slips.map((s) => (
                <div key={s.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 font-mono font-semibold">
                      {s.code}
                      {s.isLockedForWarehouse && (
                        <span
                          title="Kho không được sửa PG sau phát hành"
                          className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-800"
                        >
                          <Lock className="h-3 w-3" /> Khóa Kho
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#526071]">
                      {s.targetDepartmentName ? `→ ${s.targetDepartmentName} • ` : ""}
                      {s.items.map((i) => `${i.sku} × ${Number(i.quantity)}`).join(", ")}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                  {s.status === "PREPARING" && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSlipAction(s, { action: "issue" }, `Đã phát hành ${s.code} và trừ tồn kho.`)}
                      className="rounded bg-[#3e5629] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                    >
                      Phát hành
                    </button>
                  )}
                  {(s.status === "PREPARING" || s.status === "ISSUED") && (
                    <button
                      type="button"
                      disabled={submitting}
                      title="Chỉ Quản lý có quyền hủy PG; PG đã phát hành sẽ được đảo bút toán tồn kho."
                      onClick={() => {
                        const reason = window.prompt(`Lý do hủy ${s.code} (bắt buộc):`);
                        if (!reason || reason.trim().length < 3) return;
                        void handleSlipAction(s, { action: "cancel", reason: reason.trim() }, `Đã hủy ${s.code}.`);
                      }}
                      className="rounded border border-red-300 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                    >
                      Hủy PG
                    </button>
                  )}
                    <button
                      type="button"
                      onClick={() => setPrintDoc({ kind: "PG", doc: s })}
                      className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                    >
                      <Printer className="h-3 w-3" /> In PGH A4
                    </button>
                    {s.slipType === "PR_DEPT_ISSUE" && s.status === "ISSUED" ? (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          void handleDeptAction(
                            { action: "receive_pg", deliverySlipId: s.id },
                            `Bộ phận đã xác nhận nhận NVL từ ${s.code}.`
                          )
                        }
                        className="rounded bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-800"
                      >
                        Phòng xác nhận nhận
                      </button>
                    ) : (
                      <span className="rounded bg-[#f4f7f1] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629]">
                        {s.status}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Official A4 Print Preview for PN / PGH */}
          {printDoc && (
            <div className="col-span-full rounded-xl border-2 border-[#3e5629] bg-white p-6 shadow-sm">
              <div className="no-print mb-4 flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Bản xem trước In A4 — {printDoc.kind === "PG" ? "Phiếu Giao Hàng (PGH)" : "Phiếu Nhập Kho (PN)"}{" "}
                  {printDoc.doc.code}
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
                    onClick={() => setPrintDoc(null)}
                    className="rounded border border-[#dce3d5] px-3 py-1 text-xs"
                  >
                    Đóng
                  </button>
                </div>
              </div>

              <div className="space-y-4 text-xs text-[#121826]">
                <div className="flex items-start justify-between border-b-2 border-[#3e5629] pb-3">
                  <div>
                    <div className="text-base font-bold text-[#3e5629]">{company.companyNameVi}</div>
                    <div className="text-[11px] text-[#526071]">
                      MST: {company.taxCode} • Trụ sở: {company.headOfficeAddress}
                    </div>
                    <div className="text-[11px] text-[#526071]">
                      Nhà máy: {company.factoryAddress} • Hotline: {company.hotline}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-bold text-[#3e5629]">
                      {printDoc.kind === "PG" ? "PHIẾU GIAO HÀNG (PGH)" : "PHIẾU NHẬP KHO (PN)"}
                    </div>
                    <div className="font-mono font-semibold">Số: {printDoc.doc.code}</div>
                    <div className="text-[11px] text-[#526071]">
                      Ngày:{" "}
                      {printDoc.kind === "PG"
                        ? printDoc.doc.deliveryDate
                        : printDoc.doc.receiptDate}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <strong>Kho thực hiện:</strong> {printDoc.doc.locationName}
                  </div>
                  <div>
                    <strong>Loại phiếu:</strong>{" "}
                    {printDoc.kind === "PG"
                      ? printDoc.doc.targetDepartmentName
                        ? `Xuất nội bộ → ${printDoc.doc.targetDepartmentName}`
                        : "Phiếu giao hàng khách hàng (SO)"
                      : (PN_TYPE_LABELS[printDoc.doc.receiptType] ?? printDoc.doc.receiptType)}
                  </div>
                </div>

                <table className="w-full border-collapse border border-[#dce3d5] text-xs">
                  <thead className="bg-[#f4f7f1] text-[#3e5629]">
                    <tr>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-center">STT</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5">Mã hàng (SKU)</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5">Tên thiết bị / Vật tư</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5">Số Lô (Lot)</th>
                      <th className="border border-[#dce3d5] px-2 py-1.5 text-right">Số lượng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printDoc.doc.items.map((it, i) => (
                      <tr key={i}>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-center">{i + 1}</td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 font-mono">{it.sku}</td>
                        <td className="border border-[#dce3d5] px-2 py-1.5">{it.productName}</td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 font-mono">
                          {it.lotCode || "—"}
                        </td>
                        <td className="border border-[#dce3d5] px-2 py-1.5 text-right font-mono font-semibold">
                          {Number(it.quantity)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="grid grid-cols-3 gap-4 pt-6 text-center">
                  <div>
                    <div className="font-bold">Người lập phiếu</div>
                    <div className="text-[10px] italic text-[#526071]">(Ký, ghi rõ họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="font-bold">Thủ kho</div>
                    <div className="text-[10px] italic text-[#526071]">(Ký, ghi rõ họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="font-bold">
                      {printDoc.kind === "PG" ? "Người nhận hàng / KH" : "Người giao hàng"}
                    </div>
                    <div className="text-[10px] italic text-[#526071]">(Ký, ghi rõ họ tên)</div>
                    <div className="h-14" />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: DEPT NVL BALANCES */}
      {subTab === "dept_nvl" && (
        <div className="space-y-4">
        <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] bg-[#f4f7f1] px-3 py-2 text-xs text-[#3e5629]">
            <span>
              <strong>Nguyên tắc vàng:</strong> Tồn NVL tại bộ phận tách biệt hoàn toàn với Kho tập
              trung. Ghi nhận sử dụng tại đây <strong>KHÔNG</strong> trừ tồn Kho tập trung lần thứ hai;
              khi hoàn trả cuối tháng được Kho xác nhận PN nhập lại mới cộng dồn vào Kho tập trung.
            </span>
            <a
              href="/api/warehouse/dept-materials?format=xlsx"
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#3e5629] px-2.5 py-1 font-semibold text-white hover:bg-[#2f431f]"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất Excel tồn tại bộ phận
            </a>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#dce3d5] bg-[#f8faf6] text-[#526071]">
              <tr>
                <th className="px-3 py-2">Bộ phận</th>
                <th className="px-3 py-2">SKU</th>
                <th className="px-3 py-2">Tên NVL</th>
                <th className="px-3 py-2">Lot</th>
                <th className="px-3 py-2 text-right">Tồn tại phòng</th>
                <th className="px-3 py-2 text-right">Thao tác nhanh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2ea]">
              {deptBalances.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-[#526071]">
                    Chưa có NVL nào tại bộ phận. Hãy xuất PG cấp NVL và bấm &quot;Phòng xác nhận
                    nhận&quot;.
                  </td>
                </tr>
              ) : (
                deptBalances.map((b) => (
                  <tr key={b.id} className="hover:bg-[#f8faf6]">
                    <td className="px-3 py-2 font-semibold">{b.departmentName}</td>
                    <td className="px-3 py-2 font-mono">{b.sku}</td>
                    <td className="px-3 py-2">{b.productName}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{b.lotCode || "—"}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {Number(b.qtyOnHand)} {b.unit}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          disabled={submitting || Number(b.qtyOnHand) <= 0}
                          onClick={() => {
                            const raw = window.prompt(
                              `Số lượng ${b.sku} đã sử dụng thực tế (tối đa ${Number(b.qtyOnHand)} ${b.unit}):`,
                              "1"
                            );
                            const qty = Number((raw ?? "").replace(",", "."));
                            if (!raw || !Number.isFinite(qty) || qty <= 0) return;
                            const projectRef = window.prompt("Dự án / công việc sử dụng (có thể để trống):", "") ?? "";
                            void handleDeptAction(
                              {
                                action: "consume",
                                departmentId: b.departmentId,
                                productId: b.productId,
                                lotCode: b.lotCode,
                                quantity: qty,
                                purpose: b.departmentCode === "RD" ? "RD" : b.departmentCode === "QC" ? "QC" : "PRODUCTION",
                                projectRef: projectRef.trim() || null,
                              },
                              `Đã ghi nhận sử dụng ${qty} ${b.unit} ${b.sku} tại ${b.departmentName} (không giảm tồn Kho tập trung).`
                            );
                          }}
                          className="rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-medium text-[#3e5629] hover:bg-[#f4f7f1] disabled:opacity-40"
                        >
                          Ghi nhận sử dụng
                        </button>
                        <button
                          type="button"
                          disabled={submitting || Number(b.qtyOnHand) <= 0 || !locations[0]}
                          onClick={() =>
                            void handleDeptAction(
                              {
                                action: "return_surplus",
                                departmentId: b.departmentId,
                                locationId: locations[0]!.id,
                                productId: b.productId,
                                lotCode: b.lotCode,
                                quantity: Number(b.qtyOnHand),
                              },
                              `Đã lập phiếu hoàn trả ${Number(b.qtyOnHand)} ${b.unit} ${b.sku} — chờ Kho xác nhận nhập lại.`
                            )
                          }
                          className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
                        >
                          Hoàn trả dư
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <DeptStocktakePanel departments={departments} onChanged={loadData} />
        </div>
      )}
    </div>
  );
}
