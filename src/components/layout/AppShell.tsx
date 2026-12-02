"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  ShoppingCart,
  Warehouse,
  Wrench,
  FlaskConical,
  ShieldCheck,
  Calculator,
  Scale,
  Cpu,
  Bell,
  LogOut,
  Building2,
  PanelLeftClose,
  PanelLeftOpen,
  KeyRound,
  Settings,
  Cog,
} from "lucide-react";
import { WarehouseModule } from "@/components/warehouse/WarehouseModule";
import { SalesModule } from "@/components/sales/SalesModule";
import { ProcurementModule } from "@/components/procurement/ProcurementModule";
import { AssemblyModule } from "@/components/production/AssemblyModule";
import { RdModule } from "@/components/rd/RdModule";
import { QcModule } from "@/components/qc/QcModule";
import { AccountingModule } from "@/components/accounting/AccountingModule";
import { LegalModule } from "@/components/legal/LegalModule";
import { ApplicationModule } from "@/components/app/ApplicationModule";
import { EquipmentMaintenanceModule } from "@/components/equipment/EquipmentMaintenanceModule";
import { ChangePasswordModal } from "@/components/layout/ChangePasswordModal";
import { AdminModule } from "@/components/admin/AdminModule";

export interface NavUserSummary {
  id: string;
  username: string;
  fullName: string;
  isAdmin: boolean;
  mustChangePassword: boolean;
  /** Department of the primary role; decides which module opens first. */
  primaryDepartmentCode?: string | null;
  permissions: string[];
  roles: Array<{ roleName: string; departmentName: string }>;
}

interface ModuleTab {
  key: string;
  label: string;
  requiredPermission: string;
  icon: React.ComponentType<{ className?: string }>;
  phaseNote: string;
}

const MODULE_TABS: ModuleTab[] = [
  {
    key: "sales",
    label: "Kinh doanh",
    requiredPermission: "sales.so.read",
    icon: Briefcase,
    phaseNote: "Phase 3 — QT, SO (đặt/demo/trả/bù), Pipeline 8 bước",
  },
  {
    key: "procurement",
    label: "Cung ứng",
    requiredPermission: "procurement.po.read",
    icon: ShoppingCart,
    phaseNote: "Phase 3 — PR → PO (Sản xuất / R&D / OEM)",
  },
  {
    key: "warehouse",
    label: "Kho & NVL",
    requiredPermission: "warehouse.stock.read",
    icon: Warehouse,
    phaseNote: "Phase 2 — 5 loại PN, PG khóa sửa, Sổ cái tồn kho kép",
  },
  {
    key: "assembly",
    label: "Lắp ráp",
    requiredPermission: "assembly.lsx.read",
    icon: Wrench,
    phaseNote: "Phase 4 — Lệnh SX, tự sinh Lot/Serial, Cơ khí/Điện/Hoàn chỉnh",
  },
  {
    key: "rd",
    label: "R&D",
    requiredPermission: "rd.project.read",
    icon: FlaskConical,
    phaseNote: "Phase 4 — Quy trình nghiên cứu 10 bước & NVL phòng R&D",
  },
  {
    key: "qc",
    label: "QC",
    requiredPermission: "qc.inspection.read",
    icon: ShieldCheck,
    phaseNote: "Phase 4 — QC Phần cứng/Phần mềm/Hiệu năng & QC Hàng khách trả trước nhập kho",
  },
  {
    key: "accounting",
    label: "Kế toán",
    requiredPermission: "accounting.debt.read",
    icon: Calculator,
    phaseNote: "Phase 5 — Hóa đơn PGH, Công nợ KH/NCC, Thanh toán nhiều lần",
  },
  {
    key: "legal",
    label: "Pháp chế",
    requiredPermission: "legal.registry.read",
    icon: Scale,
    phaseNote: "Phase 6 — Hồ sơ TBYT NĐ 98, ISO 13485/9001, Hợp đồng & Đấu thầu",
  },
  {
    key: "app",
    label: "Application (APP)",
    requiredPermission: "app.ticket.read",
    icon: Cpu,
    phaseNote: "Phase 6 — Demo 6 bước, Đánh giá khả thi R&D, Xử lý sự cố 6 bước",
  },
  {
    key: "equipment",
    label: "Thiết bị & Bảo trì",
    requiredPermission: "catalog.product.read",
    icon: Cog,
    phaseNote: "ISO 13485 6.3 — Sổ Thiết bị nội bộ R&D/SX, Bảo trì PM/CM nội bộ & Thiết bị tại KH",
  },
  {
    key: "admin",
    label: "Quản trị & Nhân sự",
    requiredPermission: "admin.users.manage",
    icon: Settings,
    phaseNote: "Thông tin Công ty, Tài khoản, Vai trò kiêm nhiệm, Ma trận Phân quyền & Thông báo cá nhân",
  },
];

interface AlertItem {
  id: string;
  alertCode: string;
  severity: string;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  status?: string;
  escalatedAt?: string | null;
  isRead: boolean;
}

function resolveModuleKeyForEntity(entityType: string): string {
  switch (entityType) {
    case "PRODUCT":
    case "STOCK_BALANCE":
    case "GOODS_RECEIPT":
    case "DELIVERY_SLIP":
    case "DEPARTMENT":
    case "DEPT_STOCKTAKE":
    case "DEPT_RETURN_REQUEST":
      return "warehouse";
    case "PURCHASE_ORDER":
    case "PURCHASE_REQUEST":
      return "procurement";
    case "PRODUCTION_ORDER":
      return "assembly";
    case "QC_RECORD":
    case "RMA_QC_INSPECTION":
      return "qc";
    case "RD_PROJECT":
      return "rd";
    case "DEBT_LEDGER":
    case "INVOICE":
    case "PAYMENT":
      return "accounting";
    case "LEGAL_PRODUCT_REGISTRATION":
    case "LEGAL_CONTRACT":
      return "legal";
    case "APP_TICKET":
      return "app";
    default:
      return "sales";
  }
}

/** Landing module per primary department (BOD / others fall back to the first visible module). */
const DEPT_HOME_TAB: Record<string, string> = {
  SALES: "sales",
  PROCUREMENT: "procurement",
  WAREHOUSE: "warehouse",
  ASSEMBLY: "assembly",
  RD: "rd",
  QC: "qc",
  ACCOUNTING: "accounting",
  LEGAL: "legal",
  APP: "app",
};

export function AppShell({ user }: { user: NavUserSummary }) {
  const router = useRouter();
  const visibleTabs = MODULE_TABS.filter(
    (t) => user.isAdmin || user.permissions.includes(t.requiredPermission)
  );
  const homeKey = user.primaryDepartmentCode ? DEPT_HOME_TAB[user.primaryDepartmentCode] : undefined;
  const [activeKey, setActiveKey] = useState<string>(
    (homeKey && visibleTabs.some((t) => t.key === homeKey) ? homeKey : visibleTabs[0]?.key) ?? "warehouse"
  );
  const [loggingOut, setLoggingOut] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertsList, setAlertsList] = useState<AlertItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [canSweep, setCanSweep] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [pwOpen, setPwOpen] = useState(false);

  async function fetchAlerts() {
    const r = await fetch("/api/alerts");
    if (!r.ok) {
      setAlertsError(r.status === 401 ? "Phiên đăng nhập đã hết hạn." : "Không tải được cảnh báo.");
      return;
    }
    const d = (await r.json()) as { items?: AlertItem[]; unreadCount?: number; canSweep?: boolean };
    setAlertsList(d.items ?? []);
    setUnreadCount(d.unreadCount ?? 0);
    setCanSweep(Boolean(d.canSweep));
    setAlertsError(null);
  }

  useEffect(() => {
    if (user.mustChangePassword) return;
    void fetchAlerts();
  }, [user.mustChangePassword]);

  async function refreshAlertsSweep() {
    const res = await fetch("/api/alerts", { method: "POST" });
    if (res.ok) {
      await fetchAlerts();
    } else {
      setAlertsError("Không thể quét cảnh báo (thiếu quyền hoặc lỗi máy chủ).");
    }
  }

  async function markAlertRead(alertId: string) {
    const res = await fetch("/api/alerts/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "single", alertId }),
    });
    if (res.ok) {
      await fetchAlerts();
    }
  }

  async function markAllAlertsRead() {
    const res = await fetch("/api/alerts/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "all" }),
    });
    if (res.ok) {
      await fetchAlerts();
    }
  }

  async function openAlertTarget(a: AlertItem) {
    if (!a.isRead) {
      await markAlertRead(a.id);
    }
    const targetTab = resolveModuleKeyForEntity(a.entityType);
    if (visibleTabs.some((t) => t.key === targetTab)) {
      setActiveKey(targetTab);
    }
    setAlertsOpen(false);
  }

  useEffect(() => {
    try {
      if (localStorage.getItem("lg_sidebar_collapsed") === "1") {
        setCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("lg_sidebar_collapsed", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  const activeTab = visibleTabs.find((t) => t.key === activeKey) ?? visibleTabs[0];

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  if (user.mustChangePassword) {
    return (
      <div className="min-h-screen bg-[#f8faf6]">
        <ChangePasswordModal forced onDone={() => router.refresh()} />
        <div className="fixed bottom-4 right-4 z-[110]">
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-md border border-[#dce3d5] bg-white px-3 py-1.5 text-xs text-[#526071]"
          >
            Đăng xuất
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f8faf6] text-[#121826]">
      {pwOpen && (
        <ChangePasswordModal
          forced={false}
          onDone={() => {
            // Other sessions were revoked; this one stays valid.
            setPwOpen(false);
            window.alert("Đã đổi mật khẩu thành công.");
          }}
          onCancel={() => setPwOpen(false)}
        />
      )}
      {/* Compact Collapsible Olive Sidebar */}
      <aside
        className={`no-print flex shrink-0 flex-col bg-[#384e25] text-white transition-all duration-150 ${
          collapsed ? "w-14" : "w-48"
        }`}
      >
        <div
          className={`flex items-center border-b border-white/10 ${
            collapsed ? "justify-center px-1.5 py-2.5" : "justify-between px-2.5 py-2.5"
          }`}
        >
          {!collapsed && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src="/brand/logo-white.png"
              alt="Loc Giang Science"
              className="h-8 w-auto object-contain"
            />
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? "Mở rộng menu" : "Thu gọn menu"}
            aria-label={collapsed ? "Mở rộng menu" : "Thu gọn menu"}
            className="rounded-md p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-1.5 py-2">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = tab.key === activeKey;
            return (
              <button
                key={tab.key}
                type="button"
                title={tab.label}
                onClick={() => setActiveKey(tab.key)}
                className={`flex w-full items-center rounded-md text-left text-[13px] font-medium transition ${
                  collapsed ? "justify-center px-1.5 py-2" : "gap-2 px-2.5 py-1.5"
                } ${
                  active
                    ? "bg-white text-[#2b3c1c] shadow-xs"
                    : "text-white/85 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{tab.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-2 text-[11px] text-white/80">
          {!collapsed && (
            <div className="mb-2 px-1">
              <div className="truncate font-semibold text-white">{user.fullName}</div>
              <div className="truncate text-[10px] text-white/70">
                {user.roles.map((r) => r.roleName).join(" • ") || user.username}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setPwOpen(true)}
            title="Đổi mật khẩu"
            className={`mb-1.5 flex w-full items-center justify-center rounded-md border border-white/20 py-1.5 text-xs font-medium text-white hover:bg-white/10 ${
              collapsed ? "px-1" : "gap-1.5 px-2"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>Đổi mật khẩu</span>}
          </button>
          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            title="Đăng xuất"
            className={`flex w-full items-center justify-center rounded-md border border-white/20 py-1.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 ${
              collapsed ? "px-1" : "gap-1.5 px-2"
            }`}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>{loggingOut ? "Đang thoát..." : "Đăng xuất"}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col">
        <header className="no-print flex items-center justify-between border-b border-[#dce3d5] bg-white px-6 py-3.5">
          <div>
            <h1 className="text-lg font-semibold text-[#121826]">
              {activeTab?.label ?? "Tổng quan hệ thống"}
            </h1>
            <p className="text-xs text-[#526071]">
              Loc Giang Science Co., Ltd. • 9 Phân hệ Liên thông • PostgreSQL 3NF Single Source of
              Truth
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f4f7f1] px-3 py-1 text-xs font-medium text-[#3e5629]">
              <Building2 className="h-3.5 w-3.5" />
              HCMC Head Office &amp; Tay Ninh Factory
            </span>
            <div className="relative">
              <button
                type="button"
                aria-label="Thông báo cảnh báo"
                onClick={() => setAlertsOpen((v) => !v)}
                className="relative rounded-lg border border-[#dce3d5] p-2 text-[#526071] hover:bg-[#f4f7f1]"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
              {alertsOpen && (
                <div className="absolute right-0 z-50 mt-2 w-96 rounded-xl border border-[#dce3d5] bg-white p-3 shadow-lg">
                  <div className="flex items-center justify-between border-b border-[#eef2ea] pb-2">
                    <span className="text-xs font-bold text-[#3e5629]">
                      Cảnh báo ({unreadCount} chưa đọc / {alertsList.length})
                    </span>
                    <div className="flex items-center gap-2.5">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void markAllAlertsRead()}
                          className="text-[11px] font-medium text-[#526071] hover:text-[#3e5629] hover:underline"
                        >
                          Đọc tất cả
                        </button>
                      )}
                      {canSweep && (
                        <button
                          type="button"
                          onClick={() => void refreshAlertsSweep()}
                          className="text-[11px] font-semibold text-[#3e5629] hover:underline"
                        >
                          Quét ngay
                        </button>
                      )}
                    </div>
                  </div>
                  {alertsError && (
                    <div className="mt-2 rounded bg-red-50 px-2 py-1 text-[11px] text-red-700">{alertsError}</div>
                  )}
                  <div className="mt-2 max-h-80 space-y-2 overflow-y-auto">
                    {alertsList.length === 0 ? (
                      <div className="py-4 text-center text-xs text-[#526071]">
                        Không có cảnh báo tồn đọng.
                      </div>
                    ) : (
                      alertsList.map((a) => (
                        <div
                          key={a.id}
                          className={`rounded-lg border p-2.5 text-xs transition ${
                            a.isRead
                              ? "border-[#eef2ea] bg-white opacity-70"
                              : "border-[#dce3d5] bg-[#f4f7f1]"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="font-semibold text-[#121826]">
                              {a.status === "ESCALATED" && (
                                <span className="mr-1 rounded bg-red-600 px-1 py-0.5 text-[10px] font-bold text-white">
                                  Đã chuyển cấp
                                </span>
                              )}
                              {a.severity === "CRITICAL" && a.status !== "ESCALATED" && (
                                <span className="mr-1 rounded bg-red-50 px-1 py-0.5 text-[10px] font-bold text-red-700">
                                  Khẩn
                                </span>
                              )}
                              {a.title}
                            </div>
                            {!a.isRead && (
                              <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-red-500" />
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#526071]">{a.message}</div>
                          <div className="mt-2 flex items-center justify-end gap-2">
                            {!a.isRead && (
                              <button
                                type="button"
                                onClick={() => void markAlertRead(a.id)}
                                className="rounded border border-[#dce3d5] bg-white px-2 py-0.5 text-[11px] font-medium text-[#526071] hover:bg-[#f8faf6]"
                              >
                                Đã đọc
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void openAlertTarget(a)}
                              className="rounded bg-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
                            >
                              Đi tới xem →
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-5">
          {activeTab?.key === "warehouse" ? (
            <WarehouseModule />
          ) : activeTab?.key === "sales" ? (
            <SalesModule />
          ) : activeTab?.key === "procurement" ? (
            <ProcurementModule />
          ) : activeTab?.key === "assembly" ? (
            <AssemblyModule />
          ) : activeTab?.key === "rd" ? (
            <RdModule />
          ) : activeTab?.key === "qc" ? (
            <QcModule />
          ) : activeTab?.key === "accounting" ? (
            <AccountingModule />
          ) : activeTab?.key === "legal" ? (
            <LegalModule />
          ) : activeTab?.key === "app" ? (
            <ApplicationModule />
          ) : activeTab?.key === "equipment" ? (
            <EquipmentMaintenanceModule />
          ) : activeTab?.key === "admin" ? (
            <AdminModule />
          ) : (
            <WarehouseModule />
          )}
        </main>
      </div>
    </div>
  );
}
