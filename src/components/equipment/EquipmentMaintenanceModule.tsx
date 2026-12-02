"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Cog,
  Wrench,
  CalendarClock,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock,
  Upload,
  FileText,
  Play,
  Check,
  XCircle,
} from "lucide-react";

interface DeptOpt {
  id: string;
  code: string;
  name: string;
}

interface UserOpt {
  id: string;
  fullName: string;
  username: string;
}

interface PartnerOpt {
  id: string;
  code: string;
  name: string;
}

interface ProductOpt {
  id: string;
  sku: string;
  name: string;
}

interface AssetRow {
  id: string;
  assetCode: string;
  name: string;
  category: string;
  model: string | null;
  serialNo: string | null;
  manufacturer: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  custodianId: string | null;
  custodianName: string | null;
  locationName: string | null;
  maintenanceCycleMonths: number;
  lastMaintenanceDate: string | null;
  nextMaintenanceDate: string | null;
  status: string;
  notes: string | null;
  version: number;
}

interface MaintenanceFile {
  id: string;
  originalName: string;
  sizeBytes: number;
}

interface MaintenanceRow {
  id: string;
  code: string;
  targetScope: string;
  maintenanceType: string;
  internalAssetId: string | null;
  assetCode: string | null;
  assetName: string | null;
  partnerId: string | null;
  partnerName: string | null;
  productId: string | null;
  productSku: string | null;
  productName: string | null;
  deviceSerialNo: string | null;
  title: string;
  issueDescription: string | null;
  workPerformed: string | null;
  partsReplaced: string | null;
  qualityImpactAssessment: string | null;
  costVnd: string;
  scheduledDate: string;
  completedDate: string | null;
  nextScheduledDate: string | null;
  status: string;
  assignedToName: string | null;
  version: number;
  files?: MaintenanceFile[];
}

const CATEGORY_VI: Record<string, string> = {
  RD_EQUIPMENT: "Thiết bị R&D",
  PRODUCTION_MACHINE: "Máy Sản xuất",
  JIG_TOOLING: "Đồ gá / Dụng cụ",
  LAB_INSTRUMENT: "Thiết bị phòng Lab",
  FACILITY: "Hạ tầng nhà xưởng",
};

const ASSET_STATUS_VI: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: "Đang hoạt động", cls: "bg-emerald-100 text-emerald-800" },
  UNDER_MAINTENANCE: { label: "Đang bảo trì", cls: "bg-amber-100 text-amber-800" },
  BROKEN_LOCKED: { label: "Khóa hỏng (Ngừng dùng)", cls: "bg-red-100 text-red-700" },
  RETIRED: { label: "Đã thanh lý", cls: "bg-slate-100 text-slate-600" },
};

const MNT_TYPE_VI: Record<string, string> = {
  PREVENTIVE_PM: "Bảo trì định kỳ (PM)",
  CORRECTIVE_CM: "Sửa chữa đột xuất (CM)",
  CALIBRATION_CHECK: "Kiểm tra / Hiệu chuẩn",
};

const MNT_STATUS_VI: Record<string, { label: string; cls: string }> = {
  SCHEDULED: { label: "Đã lên lịch", cls: "bg-blue-100 text-blue-800" },
  IN_PROGRESS: { label: "Đang thực hiện", cls: "bg-amber-100 text-amber-800" },
  COMPLETED: { label: "Hoàn tất", cls: "bg-emerald-100 text-emerald-800" },
  CANCELED: { label: "Đã hủy", cls: "bg-slate-100 text-slate-600" },
};

function todayIso(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
}

export function EquipmentMaintenanceModule() {
  const [subTab, setSubTab] = useState<"assets" | "internal_mnt" | "customer_mnt">("assets");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [orders, setOrders] = useState<MaintenanceRow[]>([]);
  const [depts, setDepts] = useState<DeptOpt[]>([]);
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [customers, setCustomers] = useState<PartnerOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);

  // Asset filter & create form
  const [catFilter, setCatFilter] = useState<string>("ALL");
  const [assetCode, setAssetCode] = useState("");
  const [assetName, setAssetName] = useState("");
  const [assetCat, setAssetCat] = useState("RD_EQUIPMENT");
  const [assetModel, setAssetModel] = useState("");
  const [assetSerial, setAssetSerial] = useState("");
  const [assetDeptId, setAssetDeptId] = useState("");
  const [assetCustodianId, setAssetCustodianId] = useState("");
  const [assetLocation, setAssetLocation] = useState("");
  const [assetCycle, setAssetCycle] = useState("6");
  const [assetNextPm, setAssetNextPm] = useState("");

  // Internal Maintenance form
  const [mntAssetId, setMntAssetId] = useState("");
  const [mntType, setMntType] = useState<"PREVENTIVE_PM" | "CORRECTIVE_CM" | "CALIBRATION_CHECK">("PREVENTIVE_PM");
  const [mntTitle, setMntTitle] = useState("");
  const [mntScheduled, setMntScheduled] = useState(todayIso());
  const [mntIssue, setMntIssue] = useState("");
  const [mntParts, setMntParts] = useState("");
  const [mntImpact, setMntImpact] = useState("");
  const [mntCost, setMntCost] = useState("0");

  // Customer Equipment Maintenance form
  const [custPartnerId, setCustPartnerId] = useState("");
  const [custProdId, setCustProdId] = useState("");
  const [custSerial, setCustSerial] = useState("");
  const [custType, setCustType] = useState<"PREVENTIVE_PM" | "CORRECTIVE_CM" | "CALIBRATION_CHECK">("PREVENTIVE_PM");
  const [custTitle, setCustTitle] = useState("");
  const [custScheduled, setCustScheduled] = useState(todayIso());
  const [custParts, setCustParts] = useState("");
  const [custCost, setCustCost] = useState("0");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aRes, mRes, cRes, pRes] = await Promise.all([
        fetch("/api/equipment/assets"),
        fetch("/api/equipment/maintenance"),
        fetch("/api/catalog/partners?partnerType=CUSTOMER&pageSize=100"),
        fetch("/api/catalog/products?pageSize=100"),
      ]);
      const [aData, mData, cData, pData] = await Promise.all([
        aRes.json(),
        mRes.json(),
        cRes.ok ? cRes.json() : { items: [] },
        pRes.ok ? pRes.json() : { items: [] },
      ]);
      setAssets(aData.items ?? []);
      setDepts(aData.departments ?? []);
      setUsers(aData.users ?? []);
      setOrders(mData.items ?? []);
      setCustomers(cData.items ?? []);
      setProducts(pData.items ?? []);
      if (aData.items?.[0]) setMntAssetId((prev) => prev || aData.items[0].id);
      if (cData.items?.[0]) setCustPartnerId((prev) => prev || cData.items[0].id);
    } catch {
      setError("Không thể tải dữ liệu Thiết bị & Bảo trì.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function apiReq(
    url: string,
    method: "POST" | "PATCH",
    payload: unknown,
    okMsg: string
  ): Promise<boolean> {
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
      setError("Mất kết nối máy chủ.");
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadEvidence(orderId: string, file: File) {
    setUploadingId(orderId);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", "MAINTENANCE_ORDER");
      fd.append("entityId", orderId);
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Tải lên biên bản bảo trì thất bại.");
        return;
      }
      setNotice(`Đã đính kèm biên bản "${file.name}".`);
      await loadAll();
    } catch {
      setError("Lỗi kết nối khi tải tệp.");
    } finally {
      setUploadingId(null);
    }
  }

  const today = todayIso();
  const in30Days = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const dueSoonAssets = assets.filter(
    (a) => a.status !== "RETIRED" && a.nextMaintenanceDate && a.nextMaintenanceDate <= in30Days
  );
  const lockedAssets = assets.filter(
    (a) => a.status === "BROKEN_LOCKED" || a.status === "UNDER_MAINTENANCE"
  );

  const filteredAssets = assets.filter((a) => {
    if (catFilter === "ALL") return true;
    if (catFilter === "LOCKED") return a.status === "BROKEN_LOCKED" || a.status === "UNDER_MAINTENANCE";
    return a.category === catFilter;
  });

  const internalOrders = orders.filter((o) => o.targetScope === "INTERNAL_ASSET");
  const customerOrders = orders.filter((o) => o.targetScope === "CUSTOMER_EQUIPMENT");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["assets", "Sổ Thiết bị & Dụng cụ Nội bộ (R&D / SX)", Cog],
              ["internal_mnt", "Bảo trì & Sửa chữa Nội bộ (PM / CM)", Wrench],
              ["customer_mnt", "Bảo trì Định kỳ Thiết bị Kinh doanh (Tại KH)", CalendarClock],
            ] as const
          ).map(([k, label, Icon]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                subTab === k
                  ? "bg-[#3e5629] text-white"
                  : "border border-[#dce3d5] bg-white text-[#526071] hover:bg-[#f4f7f1]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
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

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#dce3d5] bg-white p-3">
          <div className="text-[11px] text-[#526071]">Tổng thiết bị nội bộ (R&amp;D / SX)</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#3e5629]">{assets.length}</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
          <div className="text-[11px] text-amber-800">Đang bảo trì / Khóa hỏng</div>
          <div className="mt-1 font-mono text-lg font-bold text-amber-800">{lockedAssets.length}</div>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50/50 p-3">
          <div className="text-[11px] text-red-700">Đến hạn PM (≤ 30 ngày)</div>
          <div className="mt-1 font-mono text-lg font-bold text-red-700">{dueSoonAssets.length}</div>
        </div>
        <div className="rounded-xl border border-[#dce3d5] bg-white p-3">
          <div className="text-[11px] text-[#526071]">Lịch bảo trì tại Khách hàng</div>
          <div className="mt-1 font-mono text-lg font-bold text-[#121826]">{customerOrders.length}</div>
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

      {/* TAB 1: INTERNAL ASSETS */}
      {subTab === "assets" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-[#dce3d5] bg-[#f8faf6] px-3 py-2 text-[11px] text-[#3e5629]">
            <strong>ISO 13485 Điều khoản 6.3 (Cơ sở hạ tầng):</strong> Quản lý toàn bộ máy móc, thiết bị R&amp;D, dây chuyền sản xuất và đồ gá theo Mã tài sản &amp; chu kỳ bảo trì. Khi phát sinh sửa chữa đột xuất (CM), hệ thống tự động <strong>khóa trạng thái máy</strong> cho đến khi nghiệm thu đạt.
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await apiReq(
                "/api/equipment/assets",
                "POST",
                {
                  assetCode,
                  name: assetName,
                  category: assetCat,
                  model: assetModel || null,
                  serialNo: assetSerial || null,
                  departmentId: assetDeptId || null,
                  custodianId: assetCustodianId || null,
                  locationName: assetLocation || null,
                  maintenanceCycleMonths: Number(assetCycle),
                  nextMaintenanceDate: assetNextPm || null,
                },
                `Đã thêm thiết bị nội bộ "${assetCode.toUpperCase()}".`
              );
              if (ok) {
                setAssetCode("");
                setAssetName("");
                setAssetModel("");
                setAssetSerial("");
                setAssetLocation("");
              }
            }}
            className="grid gap-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-5"
          >
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Mã tài sản*</label>
              <input required value={assetCode} onChange={(e) => setAssetCode(e.target.value)} placeholder="VD: AST-RD-001" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Tên thiết bị / máy móc / đồ gá*</label>
              <input required value={assetName} onChange={(e) => setAssetName(e.target.value)} placeholder="VD: Máy hiện sóng số 4 kênh Tektronix / Lò hàn SMD" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Phân loại*</label>
              <select value={assetCat} onChange={(e) => setAssetCat(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                {Object.entries(CATEGORY_VI).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Số Serial</label>
              <input value={assetSerial} onChange={(e) => setAssetSerial(e.target.value)} placeholder="Serial nhà SX" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Phòng ban quản lý</label>
              <select value={assetDeptId} onChange={(e) => setAssetDeptId(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="">-- Phòng ban --</option>
                {depts.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Người phụ trách</label>
              <select value={assetCustodianId} onChange={(e) => setAssetCustodianId(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="">-- Nhân sự --</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>{u.fullName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Vị trí đặt máy</label>
              <input value={assetLocation} onChange={(e) => setAssetLocation(e.target.value)} placeholder="VD: Lab R&D / Xưởng Tây Ninh" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Chu kỳ PM (tháng) &amp; Hạn tới</label>
              <div className="flex gap-1.5">
                <input type="number" min="0" value={assetCycle} onChange={(e) => setAssetCycle(e.target.value)} className="w-16 rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" title="Chu kỳ bảo trì (tháng)" />
                <input type="date" value={assetNextPm} onChange={(e) => setAssetNextPm(e.target.value)} className="flex-1 rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
              </div>
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={submitting} className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
                <Plus className="h-3.5 w-3.5" /> Thêm Thiết bị
              </button>
            </div>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", "Tất cả"],
                ["RD_EQUIPMENT", "Thiết bị R&D"],
                ["PRODUCTION_MACHINE", "Máy Sản xuất"],
                ["JIG_TOOLING", "Đồ gá / Dụng cụ"],
                ["LOCKED", "Đang bảo trì / Khóa hỏng"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCatFilter(k)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                  catFilter === k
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
                  <th className="px-3 py-2">Mã / Thiết bị</th>
                  <th className="px-3 py-2">Phân loại / Serial</th>
                  <th className="px-3 py-2">Phòng ban / Phụ trách</th>
                  <th className="px-3 py-2">Hạn bảo trì kế tiếp</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {filteredAssets.map((a) => {
                  const st = ASSET_STATUS_VI[a.status] ?? { label: a.status, cls: "bg-slate-100" };
                  const isOverdue = a.nextMaintenanceDate && a.nextMaintenanceDate < today && a.status !== "RETIRED";
                  return (
                    <tr key={a.id} className="hover:bg-[#fafcf8]">
                      <td className="px-3 py-2">
                        <div className="font-mono font-bold text-[#3e5629]">{a.assetCode}</div>
                        <div className="font-semibold text-[#121826]">{a.name}</div>
                        {a.locationName && <div className="text-[10px] text-[#526071]">{a.locationName}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded bg-[#f4f7f1] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629]">
                          {CATEGORY_VI[a.category] ?? a.category}
                        </span>
                        <div className="mt-0.5 font-mono text-[10px] text-[#526071]">
                          {a.serialNo ? `SN: ${a.serialNo}` : "—"}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <div>{a.departmentName || "—"}</div>
                        <div className="text-[10px] text-[#526071]">{a.custodianName || "Chưa gán"}</div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        <div className={isOverdue ? "font-bold text-red-700" : ""}>
                          {a.nextMaintenanceDate || "Chưa đặt lịch"}
                        </div>
                        <div className="text-[10px] text-[#526071]">Chu kỳ: {a.maintenanceCycleMonths} tháng</div>
                      </td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setMntAssetId(a.id);
                              setMntTitle(`Bảo trì / Sửa chữa ${a.assetCode} — ${a.name}`);
                              setSubTab("internal_mnt");
                            }}
                            className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#2f431f]"
                          >
                            <Wrench className="h-3 w-3" /> Lập phiếu BT
                          </button>
                          {a.status === "ACTIVE" ? (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiReq(
                                  `/api/equipment/assets/${a.id}`,
                                  "PATCH",
                                  { version: a.version, status: "BROKEN_LOCKED" },
                                  `Đã khóa ngừng sử dụng thiết bị ${a.assetCode}.`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded border border-red-300 px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              <Lock className="h-3 w-3" /> Khóa hỏng
                            </button>
                          ) : a.status !== "RETIRED" ? (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiReq(
                                  `/api/equipment/assets/${a.id}`,
                                  "PATCH",
                                  { version: a.version, status: "ACTIVE" },
                                  `Đã mở lại hoạt động cho thiết bị ${a.assetCode}.`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded border border-emerald-400 px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50"
                            >
                              <Unlock className="h-3 w-3" /> Mở lại
                            </button>
                          ) : null}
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

      {/* TAB 2: INTERNAL MAINTENANCE (PM / CM) */}
      {subTab === "internal_mnt" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await apiReq(
                "/api/equipment/maintenance",
                "POST",
                {
                  targetScope: "INTERNAL_ASSET",
                  maintenanceType: mntType,
                  internalAssetId: mntAssetId,
                  title: mntTitle,
                  scheduledDate: mntScheduled,
                  issueDescription: mntIssue || null,
                  partsReplaced: mntParts || null,
                  qualityImpactAssessment: mntImpact || null,
                  costVnd: Number(mntCost),
                },
                `Đã lập phiếu ${MNT_TYPE_VI[mntType]} cho thiết bị nội bộ.`
              );
              if (ok) {
                setMntTitle("");
                setMntIssue("");
                setMntParts("");
                setMntImpact("");
                setMntCost("0");
              }
            }}
            className="grid gap-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-4"
          >
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Thiết bị nội bộ (R&amp;D / SX)*</label>
              <select required value={mntAssetId} onChange={(e) => setMntAssetId(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="">-- Chọn thiết bị --</option>
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>{a.assetCode} — {a.name} ({ASSET_STATUS_VI[a.status]?.label ?? a.status})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Loại bảo trì / sửa chữa*</label>
              <select value={mntType} onChange={(e) => setMntType(e.target.value as "PREVENTIVE_PM" | "CORRECTIVE_CM" | "CALIBRATION_CHECK")} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="PREVENTIVE_PM">Bảo trì định kỳ (PM)</option>
                <option value="CORRECTIVE_CM">Sửa chữa đột xuất (CM — Tự khóa máy)</option>
                <option value="CALIBRATION_CHECK">Kiểm tra / Hiệu chuẩn định kỳ</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Ngày kế hoạch*</label>
              <input required type="date" value={mntScheduled} onChange={(e) => setMntScheduled(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Tiêu đề công việc*</label>
              <input required value={mntTitle} onChange={(e) => setMntTitle(e.target.value)} placeholder="VD: Bảo trì định kỳ 6 tháng vệ sinh đầu gia nhiệt & kiểm tra cảm biến" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Linh kiện dự kiến thay thế</label>
              <input value={mntParts} onChange={(e) => setMntParts(e.target.value)} placeholder="VD: Quạt tản nhiệt 24V, dây nguồn..." className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Chi phí (VNĐ)</label>
              <input type="number" min="0" value={mntCost} onChange={(e) => setMntCost(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-mono" />
            </div>
            <div className="md:col-span-3">
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Đánh giá ảnh hưởng chất lượng SP / R&amp;D (ISO 13485 6.3)</label>
              <input value={mntImpact} onChange={(e) => setMntImpact(e.target.value)} placeholder="VD: Không ảnh hưởng lô SX trước đó / Cần kiểm định lại lô LSX-2612-0005..." className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={submitting || !mntAssetId} className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
                <Plus className="h-3.5 w-3.5" /> Tạo Phiếu Bảo trì
              </button>
            </div>
          </form>

          <MaintenanceOrdersTable
            rows={internalOrders}
            submitting={submitting}
            uploadingId={uploadingId}
            onUpload={uploadEvidence}
            onStart={(o) =>
              void apiReq(
                `/api/equipment/maintenance/${o.id}`,
                "PATCH",
                { version: o.version, status: "IN_PROGRESS" },
                `Đã chuyển phiếu ${o.code} sang Đang thực hiện.`
              )
            }
            onComplete={(o) => {
              const work = window.prompt(`Nhập kết quả bảo trì / sửa chữa cho ${o.code}:`, o.workPerformed || "Đã hoàn tất bảo trì & chạy thử đạt yêu cầu.");
              if (!work) return;
              void apiReq(
                `/api/equipment/maintenance/${o.id}`,
                "PATCH",
                { version: o.version, status: "COMPLETED", workPerformed: work },
                `Đã hoàn tất ${o.code}, tự động mở khóa thiết bị & cập nhật lịch PM kế tiếp.`
              );
            }}
            onCancel={(o) =>
              void apiReq(
                `/api/equipment/maintenance/${o.id}`,
                "PATCH",
                { version: o.version, status: "CANCELED" },
                `Đã hủy phiếu ${o.code}.`
              )
            }
          />
        </div>
      )}

      {/* TAB 3: CUSTOMER EQUIPMENT MAINTENANCE */}
      {subTab === "customer_mnt" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-[#dce3d5] bg-[#f8faf6] px-3 py-2 text-[11px] text-[#3e5629]">
            Lịch bảo trì định kỳ (PM) và thay thế linh kiện cho <strong>thiết bị kinh doanh đã bàn giao tại Bệnh viện / Phòng Lab</strong>. Toàn bộ lịch sử theo <strong>Số Serial</strong> được đồng bộ tự động vào <strong>QC → Truy xuất Lot/Serial (7.5.9)</strong>.
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await apiReq(
                "/api/equipment/maintenance",
                "POST",
                {
                  targetScope: "CUSTOMER_EQUIPMENT",
                  maintenanceType: custType,
                  partnerId: custPartnerId,
                  productId: custProdId || null,
                  deviceSerialNo: custSerial || null,
                  title: custTitle,
                  scheduledDate: custScheduled,
                  partsReplaced: custParts || null,
                  costVnd: Number(custCost),
                },
                "Đã tạo lịch bảo trì thiết bị kinh doanh tại Khách hàng."
              );
              if (ok) {
                setCustSerial("");
                setCustTitle("");
                setCustParts("");
                setCustCost("0");
              }
            }}
            className="grid gap-2.5 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-4"
          >
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Khách hàng*</label>
              <select required value={custPartnerId} onChange={(e) => setCustPartnerId(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="">-- Khách hàng --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Thiết bị kinh doanh</label>
              <select value={custProdId} onChange={(e) => setCustProdId(e.target.value)} className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
                <option value="">-- Chọn thiết bị --</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Số Serial máy*</label>
              <input required value={custSerial} onChange={(e) => setCustSerial(e.target.value)} placeholder="VD: SN-PCR96-2612-001" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs uppercase" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Loại dịch vụ &amp; Ngày hẹn*</label>
              <div className="flex gap-1.5">
                <select value={custType} onChange={(e) => setCustType(e.target.value as "PREVENTIVE_PM" | "CORRECTIVE_CM" | "CALIBRATION_CHECK")} className="w-1/2 rounded-md border border-[#dce3d5] px-1.5 py-1.5 text-xs">
                  <option value="PREVENTIVE_PM">PM Định kỳ</option>
                  <option value="CORRECTIVE_CM">Sửa chữa CM</option>
                  <option value="CALIBRATION_CHECK">Hiệu chuẩn</option>
                </select>
                <input required type="date" value={custScheduled} onChange={(e) => setCustScheduled(e.target.value)} className="w-1/2 rounded-md border border-[#dce3d5] px-1.5 py-1.5 text-xs" />
              </div>
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Nội dung bảo trì / hợp đồng*</label>
              <input required value={custTitle} onChange={(e) => setCustTitle(e.target.value)} placeholder="VD: Bảo trì định kỳ 6 tháng theo HĐBT — vệ sinh Block nhiệt & đo chuẩn" className="w-full rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526071]">Linh kiện thay thế &amp; Chi phí</label>
              <div className="flex gap-1.5">
                <input value={custParts} onChange={(e) => setCustParts(e.target.value)} placeholder="Linh kiện..." className="flex-1 rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
                <input type="number" min="0" value={custCost} onChange={(e) => setCustCost(e.target.value)} className="w-24 rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs font-mono" />
              </div>
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={submitting || !custPartnerId} className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
                <Plus className="h-3.5 w-3.5" /> Lập Lịch Bảo trì KH
              </button>
            </div>
          </form>

          <MaintenanceOrdersTable
            rows={customerOrders}
            submitting={submitting}
            uploadingId={uploadingId}
            onUpload={uploadEvidence}
            onStart={(o) =>
              void apiReq(
                `/api/equipment/maintenance/${o.id}`,
                "PATCH",
                { version: o.version, status: "IN_PROGRESS" },
                `Đã chuyển phiếu ${o.code} sang Đang thực hiện.`
              )
            }
            onComplete={(o) => {
              const work = window.prompt(`Nhập kết quả bảo trì tại KH cho ${o.code}:`, o.workPerformed || "Đã hoàn tất bảo trì định kỳ, máy vận hành ổn định.");
              if (!work) return;
              void apiReq(
                `/api/equipment/maintenance/${o.id}`,
                "PATCH",
                { version: o.version, status: "COMPLETED", workPerformed: work },
                `Đã hoàn tất phiếu bảo trì ${o.code}.`
              );
            }}
            onCancel={(o) =>
              void apiReq(
                `/api/equipment/maintenance/${o.id}`,
                "PATCH",
                { version: o.version, status: "CANCELED" },
                `Đã hủy phiếu ${o.code}.`
              )
            }
          />
        </div>
      )}
    </div>
  );
}

function MaintenanceOrdersTable({
  rows,
  submitting,
  uploadingId,
  onUpload,
  onStart,
  onComplete,
  onCancel,
}: {
  rows: MaintenanceRow[];
  submitting: boolean;
  uploadingId: string | null;
  onUpload: (id: string, file: File) => void;
  onStart: (o: MaintenanceRow) => void;
  onComplete: (o: MaintenanceRow) => void;
  onCancel: (o: MaintenanceRow) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
      <table className="w-full text-left text-xs">
        <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
          <tr>
            <th className="px-3 py-2">Mã / Loại</th>
            <th className="px-3 py-2">Đối tượng / Serial</th>
            <th className="px-3 py-2">Nội dung / Linh kiện / ISO 6.3</th>
            <th className="px-3 py-2">Ngày hẹn / Hoàn tất</th>
            <th className="px-3 py-2">Biên bản</th>
            <th className="px-3 py-2">Trạng thái</th>
            <th className="px-3 py-2 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#eef2ea]">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-3 py-6 text-center text-[#526071]">
                Chưa có phiếu bảo trì / sửa chữa nào.
              </td>
            </tr>
          ) : (
            rows.map((o) => {
              const st = MNT_STATUS_VI[o.status] ?? { label: o.status, cls: "bg-slate-100" };
              return (
                <tr key={o.id} className="hover:bg-[#fafcf8]">
                  <td className="px-3 py-2">
                    <div className="font-mono font-bold text-[#3e5629]">{o.code}</div>
                    <div className="text-[10px] text-[#526071]">
                      {MNT_TYPE_VI[o.maintenanceType] ?? o.maintenanceType}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-[#121826]">
                      {o.targetScope === "INTERNAL_ASSET"
                        ? `${o.assetCode ?? ""} — ${o.assetName ?? ""}`
                        : o.partnerName ?? "—"}
                    </div>
                    <div className="font-mono text-[10px] text-[#526071]">
                      {o.productSku ? `${o.productSku} • ` : ""}
                      {o.deviceSerialNo ? `SN: ${o.deviceSerialNo}` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2 max-w-xs">
                    <div className="font-medium text-[#121826]">{o.title}</div>
                    {o.partsReplaced && (
                      <div className="text-[10px] text-[#526071]">Linh kiện: {o.partsReplaced}</div>
                    )}
                    {o.workPerformed && (
                      <div className="text-[10px] text-emerald-700">KQ: {o.workPerformed}</div>
                    )}
                    {o.qualityImpactAssessment && (
                      <div className="text-[10px] text-amber-800">ISO 6.3: {o.qualityImpactAssessment}</div>
                    )}
                    {Number(o.costVnd) > 0 && (
                      <div className="font-mono text-[10px] font-semibold">
                        Chi phí: {Number(o.costVnd).toLocaleString("vi-VN")} đ
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">
                    <div>Hẹn: {o.scheduledDate}</div>
                    {o.completedDate && (
                      <div className="text-[10px] text-emerald-700">Xong: {o.completedDate}</div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {(o.files ?? []).map((f) => (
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
                        {uploadingId === o.id ? "..." : "Tải BB"}
                        <input
                          type="file"
                          className="hidden"
                          disabled={uploadingId === o.id}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) onUpload(o.id, f);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                      {st.label}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1">
                      {o.status === "SCHEDULED" && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => onStart(o)}
                          className="inline-flex items-center gap-0.5 rounded bg-amber-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-amber-700"
                        >
                          <Play className="h-3 w-3" /> Bắt đầu
                        </button>
                      )}
                      {(o.status === "SCHEDULED" || o.status === "IN_PROGRESS") && (
                        <>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onComplete(o)}
                            className="inline-flex items-center gap-0.5 rounded bg-emerald-700 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-800"
                          >
                            <Check className="h-3 w-3" /> Hoàn tất
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onCancel(o)}
                            className="inline-flex items-center gap-0.5 rounded border border-red-300 px-1.5 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50"
                          >
                            <XCircle className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
