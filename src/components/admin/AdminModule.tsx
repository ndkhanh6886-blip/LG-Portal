"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Building2,
  Users,
  ShieldCheck,
  Bell,
  History,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Lock,
  Unlock,
  KeyRound,
  Trash2,
  FileSpreadsheet,
  Gauge,
} from "lucide-react";
import { DEFAULT_COMPANY_PROFILE, type CompanyProfile } from "@/lib/company-profile";
import { ExcelImportPanel } from "@/components/admin/ExcelImportPanel";
import { AlertThresholdsPanel } from "@/components/admin/AlertThresholdsPanel";

interface RoleOpt {
  id: string;
  code: string;
  name: string;
}

interface DeptOpt {
  id: string;
  code: string;
  name: string;
}

interface PermOpt {
  id: string;
  code: string;
  module: string;
  description: string | null;
}

interface UserAssignment {
  roleId: string;
  roleCode: string;
  roleName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  isPrimary: boolean;
}

interface AdminUserRow {
  id: string;
  username: string;
  email: string;
  fullName: string;
  phone: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  version: number;
  assignments: UserAssignment[];
  inheritedPermissionIds: string[];
  overrides: Record<string, "GRANT" | "DENY">;
}

interface NotifPrefRow {
  alertCode: string;
  module: string;
  label: string;
  enabledInApp: boolean;
  enabledEmail: boolean;
  minSeverity: "INFO" | "WARNING" | "CRITICAL";
}

interface AuditRow {
  id: string;
  actorName: string | null;
  actorUsername: string | null;
  action: string;
  entityType: string;
  entityId: string;
  reason: string | null;
  createdAt: string;
}

type AdminSubTab =
  | "company"
  | "users"
  | "perm_matrix"
  | "notif_matrix"
  | "alert_thresholds"
  | "excel_import"
  | "audit";

export function AdminModule() {
  const [subTab, setSubTab] = useState<AdminSubTab>("company");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Company profile
  const [company, setCompany] = useState<CompanyProfile>(DEFAULT_COMPANY_PROFILE);

  // Users, roles, depts, perms
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [roles, setRoles] = useState<RoleOpt[]>([]);
  const [depts, setDepts] = useState<DeptOpt[]>([]);
  const [perms, setPerms] = useState<PermOpt[]>([]);

  // Create user form
  const [newUsername, setNewUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRoleId, setNewRoleId] = useState("");
  const [newDeptId, setNewDeptId] = useState("");

  // Edit user concurrent roles
  const [editingRolesUser, setEditingRolesUser] = useState<AdminUserRow | null>(null);
  const [draftAssignments, setDraftAssignments] = useState<
    Array<{ roleId: string; departmentId: string; isPrimary: boolean }>
  >([]);

  // Permission matrix user
  const [permUserId, setPermUserId] = useState("");
  const [draftOverrides, setDraftOverrides] = useState<Record<string, "INHERIT" | "GRANT" | "DENY">>({});

  // Notification matrix user
  const [notifUserId, setNotifUserId] = useState("");
  const [notifPrefs, setNotifPrefs] = useState<NotifPrefRow[]>([]);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [auditSearch, setAuditSearch] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, uRes, aRes] = await Promise.all([
        fetch("/api/admin/company"),
        fetch("/api/admin/users"),
        fetch(`/api/admin/audit-logs?q=${encodeURIComponent(auditSearch)}`),
      ]);
      const [cData, uData, aData] = await Promise.all([
        cRes.ok ? cRes.json() : { profile: DEFAULT_COMPANY_PROFILE },
        uRes.ok ? uRes.json() : { users: [], roles: [], departments: [], permissions: [] },
        aRes.ok ? aRes.json() : { items: [] },
      ]);
      if (cData.profile) setCompany(cData.profile);
      const userItems: AdminUserRow[] = uData.users ?? [];
      setUsers(userItems);
      setRoles(uData.roles ?? []);
      setDepts(uData.departments ?? []);
      setPerms(uData.permissions ?? []);
      setAuditLogs(aData.items ?? []);

      if (uData.roles?.[0]) setNewRoleId((prev) => prev || uData.roles[0].id);
      if (uData.departments?.[0]) setNewDeptId((prev) => prev || uData.departments[0].id);
      if (userItems[0]) {
        const firstUid = userItems[0].id;
        setPermUserId((prev) => (prev && userItems.some((u) => u.id === prev) ? prev : firstUid));
        setNotifUserId((prev) => (prev && userItems.some((u) => u.id === prev) ? prev : firstUid));
      }
    } catch {
      setError("Không thể tải dữ liệu Quản trị Hệ thống.");
    } finally {
      setLoading(false);
    }
  }, [auditSearch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Sync permission overrides when selected user changes
  const selectedPermUser = users.find((u) => u.id === permUserId) ?? null;
  useEffect(() => {
    if (!selectedPermUser) return;
    const map: Record<string, "INHERIT" | "GRANT" | "DENY"> = {};
    for (const p of perms) {
      map[p.id] = selectedPermUser.overrides[p.id] ?? "INHERIT";
    }
    setDraftOverrides(map);
  }, [selectedPermUser?.id, users, perms]);

  // Load notification matrix when notifUserId changes
  useEffect(() => {
    if (!notifUserId) return;
    void (async () => {
      try {
        const res = await fetch(`/api/admin/notifications?userId=${encodeURIComponent(notifUserId)}`);
        if (res.ok) {
          const data = (await res.json()) as { items: NotifPrefRow[] };
          setNotifPrefs(data.items ?? []);
        }
      } catch {
        setError("Không thể tải ma trận thông báo.");
      }
    })();
  }, [notifUserId]);

  async function apiRequest(url: string, method: string, payload: unknown, okMsg: string): Promise<boolean> {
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

  // Group permissions by module for matrix display
  const permsByModule = perms.reduce<Record<string, PermOpt[]>>((acc, p) => {
    const arr = acc[p.module] ?? [];
    arr.push(p);
    acc[p.module] = arr;
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["company", "Thông tin Công ty", Building2],
              ["users", "Nhân sự & Vai trò kiêm nhiệm", Users],
              ["perm_matrix", "Ma trận Phân quyền riêng", ShieldCheck],
              ["notif_matrix", "Ma trận Thông báo cá nhân", Bell],
              ["alert_thresholds", "Ngưỡng cảnh báo", Gauge],
              ["excel_import", "Nhập dữ liệu Excel", FileSpreadsheet],
              ["audit", "Nhật ký Kiểm toán", History],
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

      {/* SUB-TAB 1: COMPANY PROFILE */}
      {subTab === "company" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void apiRequest(
              "/api/admin/company",
              "PUT",
              company,
              "Đã cập nhật Thông tin Công ty (tự động áp dụng cho toàn bộ Báo giá, SO, PGH, Hợp đồng & CO/CQ/COA)."
            );
          }}
          className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4"
        >
          <div className="text-xs font-bold text-[#3e5629]">
            Hồ sơ Pháp nhân &amp; Tài khoản Ngân hàng (Tự động đổ vào tất cả Biểu mẫu in A4)
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Tên Công ty (Tiếng Việt) *</label>
              <input required value={company.companyNameVi} onChange={(e) => setCompany({ ...company, companyNameVi: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Tên Công ty (Tiếng Anh) *</label>
              <input required value={company.companyNameEn} onChange={(e) => setCompany({ ...company, companyNameEn: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Mã số thuế (MST) *</label>
              <input required value={company.taxCode} onChange={(e) => setCompany({ ...company, taxCode: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 font-mono text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Hotline *</label>
              <input required value={company.hotline} onChange={(e) => setCompany({ ...company, hotline: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Địa chỉ Trụ sở chính *</label>
              <input required value={company.headOfficeAddress} onChange={(e) => setCompany({ ...company, headOfficeAddress: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Địa chỉ Nhà máy sản xuất *</label>
              <input required value={company.factoryAddress} onChange={(e) => setCompany({ ...company, factoryAddress: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Email liên hệ *</label>
              <input required type="email" value={company.email} onChange={(e) => setCompany({ ...company, email: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Website</label>
              <input value={company.website} onChange={(e) => setCompany({ ...company, website: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Số tài khoản ngân hàng</label>
              <input value={company.bankAccount} onChange={(e) => setCompany({ ...company, bankAccount: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 font-mono text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Tên Ngân hàng &amp; Chi nhánh</label>
              <input value={company.bankName} onChange={(e) => setCompany({ ...company, bankName: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Người đại diện pháp luật *</label>
              <input required value={company.legalRepresentative} onChange={(e) => setCompany({ ...company, legalRepresentative: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-[#526071]">Chức danh đại diện *</label>
              <input required value={company.representativeTitle} onChange={(e) => setCompany({ ...company, representativeTitle: e.target.value })} className="w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs" />
            </div>
          </div>
          <div className="flex justify-end pt-1">
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]">
              Lưu Thông tin Công ty
            </button>
          </div>
        </form>
      )}

      {/* SUB-TAB 2: USERS & CONCURRENT ROLES */}
      {subTab === "users" && (
        <div className="space-y-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await apiRequest(
                "/api/admin/users",
                "POST",
                {
                  username: newUsername,
                  email: newEmail,
                  fullName: newFullName,
                  phone: newPhone || null,
                  password: newPassword,
                  assignments: [{ roleId: newRoleId, departmentId: newDeptId, isPrimary: true }],
                },
                `Đã tạo tài khoản nhân sự "${newUsername}".`
              );
              if (!ok) return; // keep what the admin typed so they can fix the error
              setNewUsername("");
              setNewEmail("");
              setNewFullName("");
              setNewPhone("");
              setNewPassword("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-7"
          >
            <input required value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="Username*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input required value={newFullName} onChange={(e) => setNewFullName(e.target.value)} placeholder="Họ và tên*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input required type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Email*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Mật khẩu tạm* (≥10, chữ + số)" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <select value={newRoleId} onChange={(e) => setNewRoleId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <select value={newDeptId} onChange={(e) => setNewDeptId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {depts.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <button type="submit" disabled={submitting} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Tạo NV
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Tài khoản / Họ tên</th>
                  <th className="px-3 py-2">Vai trò &amp; Phòng ban kiêm nhiệm</th>
                  <th className="px-3 py-2">Quyền riêng</th>
                  <th className="px-3 py-2">Trạng thái</th>
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {users.map((u) => {
                  const ovCount = Object.keys(u.overrides).length;
                  return (
                    <tr key={u.id}>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-[#121826]">{u.fullName}</div>
                        <div className="font-mono text-[10px] text-[#526071]">{u.username} • {u.email}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {u.assignments.map((a, idx) => (
                            <span key={idx} className="rounded bg-[#f4f7f1] px-1.5 py-0.5 text-[10px] font-semibold text-[#3e5629]">
                              {a.roleName} ({a.departmentName})
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-[#526071]">
                        {ovCount > 0 ? `${ovCount} tùy chỉnh riêng` : "Theo vai trò"}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${u.isActive ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-700"}`}>
                          {u.isActive ? "Đang hoạt động" : "Đã khóa"}
                        </span>
                        {u.lockedUntil && new Date(u.lockedUntil) > new Date() && (
                          <div className="mt-0.5 text-[10px] font-semibold text-amber-700">Tạm khóa do đăng nhập sai</div>
                        )}
                        {u.mustChangePassword && (
                          <div className="mt-0.5 text-[10px] text-[#526071]">Chờ đổi mật khẩu lần đầu</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRolesUser(u);
                              setDraftAssignments(
                                u.assignments.map((a) => ({
                                  roleId: a.roleId,
                                  departmentId: a.departmentId,
                                  isPrimary: a.isPrimary,
                                }))
                              );
                            }}
                            className="rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                          >
                            Vai trò kiêm nhiệm
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const pw = window.prompt(
                                `Nhập mật khẩu tạm cho ${u.username} (≥ 10 ký tự, có chữ và số; người dùng phải đổi khi đăng nhập):`
                              );
                              if (!pw || pw.length < 10) return;
                              void apiRequest(
                                `/api/admin/users/${u.id}`,
                                "PATCH",
                                { mode: "reset_password", version: u.version, newPassword: pw },
                                `Đã đặt lại mật khẩu và thu hồi phiên cũ của ${u.username}.`
                              );
                            }}
                            className="inline-flex items-center gap-0.5 rounded border border-[#dce3d5] px-2 py-0.5 text-[11px] hover:bg-[#f4f7f1]"
                          >
                            <KeyRound className="h-3 w-3" /> Đổi MK
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void apiRequest(
                                `/api/admin/users/${u.id}`,
                                "PATCH",
                                { mode: "toggle_active", version: u.version, isActive: !u.isActive },
                                u.isActive ? `Đã khóa tài khoản ${u.username}.` : `Đã mở khóa ${u.username}.`
                              )
                            }
                            className="inline-flex items-center gap-0.5 rounded border border-[#dce3d5] px-2 py-0.5 text-[11px] hover:bg-[#f4f7f1]"
                          >
                            {u.isActive ? <Lock className="h-3 w-3 text-red-600" /> : <Unlock className="h-3 w-3 text-emerald-700" />}
                            {u.isActive ? "Khóa" : "Mở"}
                          </button>
                          {u.lockedUntil && new Date(u.lockedUntil) > new Date() && (
                            <button
                              type="button"
                              onClick={() =>
                                void apiRequest(
                                  `/api/admin/users/${u.id}`,
                                  "PATCH",
                                  { mode: "unlock", version: u.version },
                                  `Đã gỡ tạm khóa đăng nhập của ${u.username}.`
                                )
                              }
                              className="inline-flex items-center gap-0.5 rounded border border-amber-300 px-2 py-0.5 text-[11px] text-amber-800 hover:bg-amber-50"
                            >
                              <Unlock className="h-3 w-3" /> Gỡ tạm khóa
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

          {/* Concurrent Roles Editor */}
          {editingRolesUser && (
            <div className="space-y-2.5 rounded-xl border-2 border-[#3e5629] bg-white p-4">
              <div className="flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Phân công Vai trò &amp; Phòng ban kiêm nhiệm — {editingRolesUser.fullName} ({editingRolesUser.username})
                </span>
                <button type="button" onClick={() => setEditingRolesUser(null)} className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]">
                  Đóng
                </button>
              </div>
              {draftAssignments.map((a, idx) => (
                <div key={idx} className="grid gap-2 md:grid-cols-12">
                  <select
                    value={a.roleId}
                    onChange={(e) =>
                      setDraftAssignments((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, roleId: e.target.value } : x))
                      )
                    }
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-5"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                  <select
                    value={a.departmentId}
                    onChange={(e) =>
                      setDraftAssignments((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, departmentId: e.target.value } : x))
                      )
                    }
                    className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs md:col-span-6"
                  >
                    {depts.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={draftAssignments.length <= 1}
                    onClick={() => setDraftAssignments((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex items-center justify-center rounded-md border border-[#dce3d5] text-[#526071] hover:bg-red-50 hover:text-red-700 disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setDraftAssignments((prev) => [
                      ...prev,
                      { roleId: roles[0]?.id ?? "", departmentId: depts[0]?.id ?? "", isPrimary: false },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2.5 py-1 text-xs font-semibold text-[#3e5629]"
                >
                  <Plus className="h-3.5 w-3.5" /> Thêm vai trò kiêm nhiệm
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    const ok = await apiRequest(
                      `/api/admin/users/${editingRolesUser.id}`,
                      "PATCH",
                      { mode: "set_roles", version: editingRolesUser.version, assignments: draftAssignments },
                      `Đã cập nhật vai trò kiêm nhiệm cho ${editingRolesUser.fullName}.`
                    );
                    if (ok) setEditingRolesUser(null);
                  }}
                  className="rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Lưu Vai trò kiêm nhiệm
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: PER-USER PERMISSION OVERRIDE MATRIX */}
      {subTab === "perm_matrix" && (
        <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ea] pb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#3e5629]">Chọn tài khoản cần phân quyền riêng:</span>
              <select
                value={permUserId}
                onChange={(e) => setPermUserId(e.target.value)}
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs font-semibold"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.username})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={submitting || !permUserId}
              onClick={() => {
                const overrides = Object.entries(draftOverrides)
                  .filter(([, eff]) => eff === "GRANT" || eff === "DENY")
                  .map(([permissionId, effect]) => ({
                    permissionId,
                    effect: effect as "GRANT" | "DENY",
                  }));
                void apiRequest(
                  `/api/admin/users/${permUserId}`,
                  "PATCH",
                  { mode: "set_permission_overrides", version: selectedPermUser?.version ?? 0, overrides },
                  "Đã lưu Ma trận Phân quyền riêng (có hiệu lực ngay trên toàn bộ API)."
                );
              }}
              className="rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
            >
              Lưu Ma trận Phân quyền
            </button>
          </div>

          <p className="text-[11px] text-[#526071]">
            Quyền thực tế = <strong>(Hợp quyền các Vai trò kiêm nhiệm ∪ Cấp thêm riêng GRANT) \ Chặn riêng DENY</strong>.
          </p>

          <div className="space-y-3">
            {Object.entries(permsByModule).map(([mod, list]) => (
              <div key={mod} className="overflow-hidden rounded-lg border border-[#dce3d5]">
                <div className="bg-[#f4f7f1] px-3 py-1.5 text-xs font-bold uppercase text-[#3e5629]">
                  Phân hệ: {mod}
                </div>
                <table className="w-full text-left text-xs">
                  <tbody className="divide-y divide-[#eef2ea]">
                    {list.map((p) => {
                      const inherited = selectedPermUser?.inheritedPermissionIds.includes(p.id) ?? false;
                      const current = draftOverrides[p.id] ?? "INHERIT";
                      return (
                        <tr key={p.id}>
                          <td className="px-3 py-1.5 font-mono text-[11px] font-semibold">{p.code}</td>
                          <td className="px-3 py-1.5 text-[#526071]">{p.description || p.code}</td>
                          <td className="px-3 py-1.5 text-center">
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${inherited ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                              {inherited ? "Vai trò có" : "Vai trò không có"}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            <select
                              value={current}
                              onChange={(e) =>
                                setDraftOverrides((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.value as "INHERIT" | "GRANT" | "DENY",
                                }))
                              }
                              className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                                current === "GRANT"
                                  ? "border-emerald-400 bg-emerald-50 text-emerald-800"
                                  : current === "DENY"
                                    ? "border-red-400 bg-red-50 text-red-700"
                                    : "border-[#dce3d5] bg-white text-[#526071]"
                              }`}
                            >
                              <option value="INHERIT">Kế thừa vai trò</option>
                              <option value="GRANT">+ Cấp thêm riêng (GRANT)</option>
                              <option value="DENY">− Chặn riêng (DENY)</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: PER-USER NOTIFICATION PREFERENCES MATRIX */}
      {subTab === "notif_matrix" && (
        <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ea] pb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#3e5629]">Cài đặt nhận thông báo cho:</span>
              <select
                value={notifUserId}
                onChange={(e) => setNotifUserId(e.target.value)}
                className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs font-semibold"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.username})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={submitting || !notifUserId}
              onClick={() =>
                void apiRequest(
                  "/api/admin/notifications",
                  "PUT",
                  {
                    userId: notifUserId,
                    preferences: notifPrefs.map((p) => ({
                      alertCode: p.alertCode,
                      enabledInApp: p.enabledInApp,
                      enabledEmail: p.enabledEmail,
                      minSeverity: p.minSeverity,
                    })),
                  },
                  "Đã lưu Ma trận Cài đặt Nhận Thông báo (áp dụng ngay cho chuông thông báo)."
                )
              }
              className="rounded-md bg-[#3e5629] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f]"
            >
              Lưu Ma trận Thông báo
            </button>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#dce3d5]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Phân hệ</th>
                  <th className="px-3 py-2">Loại cảnh báo / Thông báo</th>
                  <th className="px-3 py-2 text-center">Nhận trên Web App</th>
                  <th className="px-3 py-2 text-center">Nhận qua Email</th>
                  <th className="px-3 py-2">Mức độ tối thiểu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {notifPrefs.map((p, idx) => (
                  <tr key={p.alertCode}>
                    <td className="px-3 py-2 font-semibold text-[#3e5629]">{p.module}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{p.label}</div>
                      <div className="font-mono text-[10px] text-[#526071]">{p.alertCode}</div>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={p.enabledInApp}
                        onChange={(e) =>
                          setNotifPrefs((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, enabledInApp: e.target.checked } : x))
                          )
                        }
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={p.enabledEmail}
                        onChange={(e) =>
                          setNotifPrefs((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, enabledEmail: e.target.checked } : x))
                          )
                        }
                      />
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={p.minSeverity}
                        onChange={(e) =>
                          setNotifPrefs((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, minSeverity: e.target.value as "INFO" | "WARNING" | "CRITICAL" }
                                : x
                            )
                          )
                        }
                        className="rounded border border-[#dce3d5] px-2 py-1 text-[11px]"
                      >
                        <option value="INFO">Tất cả (INFO+)</option>
                        <option value="WARNING">Cảnh báo (WARNING+)</option>
                        <option value="CRITICAL">Chỉ khẩn cấp (CRITICAL)</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: BULK EXCEL IMPORT */}
      {/* SUB-TAB: ALERT THRESHOLDS (CB rules) */}
      {subTab === "alert_thresholds" && <AlertThresholdsPanel />}

      {subTab === "excel_import" && <ExcelImportPanel />}

      {/* SUB-TAB 6: AUDIT LOGS */}
      {subTab === "audit" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Tìm theo hành động (VD: APPROVE, REJECT, USER_CREATE) hoặc phân hệ..."
              className="w-full max-w-md rounded-md border border-[#dce3d5] bg-white px-3 py-1.5 text-xs"
            />
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Thời gian</th>
                  <th className="px-3 py-2">Nhân sự</th>
                  <th className="px-3 py-2">Hành động</th>
                  <th className="px-3 py-2">Đối tượng</th>
                  <th className="px-3 py-2">Lý do / Ghi chú</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="px-3 py-1.5 font-mono text-[10px] text-[#526071]">
                      {new Date(a.createdAt).toLocaleString("vi-VN")}
                    </td>
                    <td className="px-3 py-1.5 font-medium">{a.actorName || a.actorUsername || "Hệ thống"}</td>
                    <td className="px-3 py-1.5 font-mono text-[11px] font-semibold text-[#3e5629]">{a.action}</td>
                    <td className="px-3 py-1.5 font-mono text-[10px] text-[#526071]">{a.entityType}</td>
                    <td className="px-3 py-1.5 text-[11px] text-[#526071]">{a.reason || "—"}</td>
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
