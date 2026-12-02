"use client";

import React, { useCallback, useEffect, useState } from "react";
import { apiJson } from "@/lib/client/api";
import { AlertThresholdsPanel } from "@/components/admin/AlertThresholdsPanel";

interface RoleRef {
  roleCode: string;
  roleName: string;
  departmentCode: string;
  departmentName: string;
  isPrimary: boolean;
}

interface UserRow {
  id: string;
  username: string;
  email: string;
  fullName: string;
  phone: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  version: number;
  roles: RoleRef[];
}

interface CodeName {
  id: string;
  code: string;
  name: string;
}

const inputCls = "w-full rounded-md border border-[#dce3d5] px-2 py-1 text-xs";

/** Administrator screen: create users, assign roles per department, reset / lock / unlock accounts. */
export function AdminUsersModule({ currentUserId }: { currentUserId: string }) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<CodeName[]>([]);
  const [depts, setDepts] = useState<CodeName[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    username: "",
    fullName: "",
    email: "",
    phone: "",
    temporaryPassword: "",
    roleCode: "",
    departmentCode: "",
  });
  const [roleEdit, setRoleEdit] = useState<{ user: UserRow; roleCode: string; departmentCode: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [u, r] = await Promise.all([
        apiJson<{ items: UserRow[] }>("/api/admin/users"),
        apiJson<{ roles: CodeName[]; departments: CodeName[] }>("/api/admin/roles"),
      ]);
      setUsers(u.items);
      setRoles(r.roles);
      setDepts(r.departments);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(ok);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function patchUser(u: UserRow, body: Record<string, unknown>, ok: string) {
    return run(
      () => apiJson(`/api/admin/users/${u.id}`, { method: "PATCH", json: { ...body, version: u.version } }),
      ok
    );
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    await run(
      () =>
        apiJson("/api/admin/users", {
          method: "POST",
          json: {
            username: form.username,
            fullName: form.fullName,
            email: form.email,
            phone: form.phone || null,
            temporaryPassword: form.temporaryPassword,
            roles: [{ roleCode: form.roleCode, departmentCode: form.departmentCode, isPrimary: true }],
          },
        }),
      `Đã tạo tài khoản ${form.username}. Người dùng phải đổi mật khẩu tạm khi đăng nhập lần đầu.`
    );
    setForm({ username: "", fullName: "", email: "", phone: "", temporaryPassword: "", roleCode: "", departmentCode: "" });
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      {notice && <div className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</div>}

      <form onSubmit={createUser} className="rounded-xl border border-[#dce3d5] bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold text-[#3e5629]">Tạo tài khoản mới</h2>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
          <input className={inputCls} placeholder="Tên đăng nhập" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
          <input className={inputCls} placeholder="Họ tên" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
          <input className={inputCls} type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          <input className={inputCls} placeholder="Điện thoại" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <input className={inputCls} type="password" autoComplete="new-password" placeholder="Mật khẩu tạm (≥10, chữ + số)" value={form.temporaryPassword} onChange={(e) => setForm({ ...form, temporaryPassword: e.target.value })} required />
          <select className={inputCls} value={form.roleCode} onChange={(e) => setForm({ ...form, roleCode: e.target.value })} required>
            <option value="">— Vai trò —</option>
            {roles.map((r) => (
              <option key={r.id} value={r.code}>{r.name}</option>
            ))}
          </select>
          <select className={inputCls} value={form.departmentCode} onChange={(e) => setForm({ ...form, departmentCode: e.target.value })} required>
            <option value="">— Bộ phận —</option>
            {depts.map((d) => (
              <option key={d.id} value={d.code}>{d.name}</option>
            ))}
          </select>
          <button type="submit" disabled={busy} className="rounded-md bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
            Tạo tài khoản
          </button>
        </div>
      </form>

      <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
        <table className="w-full text-xs">
          <thead className="bg-[#f4f7f1] text-left text-[#526071]">
            <tr>
              <th className="px-3 py-2">Tài khoản</th>
              <th className="px-3 py-2">Vai trò / Bộ phận</th>
              <th className="px-3 py-2">Trạng thái</th>
              <th className="px-3 py-2 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
              const isSelf = u.id === currentUserId;
              return (
                <tr key={u.id} className="border-t border-[#eef2ea]">
                  <td className="px-3 py-2">
                    <div className="font-semibold">{u.fullName}</div>
                    <div className="text-[10px] text-[#526071]">{u.username} • {u.email}</div>
                  </td>
                  <td className="px-3 py-2">
                    {u.roles.map((r) => `${r.roleName} (${r.departmentName})`).join(", ") || "—"}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${u.isActive ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-600"}`}>
                        {u.isActive ? "Hoạt động" : "Đã khóa"}
                      </span>
                      {locked && <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">Tạm khóa do sai mật khẩu</span>}
                      {u.mustChangePassword && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Chờ đổi MK</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      {!isSelf && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (u.isActive && !window.confirm(`Khóa tài khoản ${u.username}? Mọi phiên đăng nhập sẽ bị thu hồi.`)) return;
                            void patchUser(u, { action: "set_active", isActive: !u.isActive }, u.isActive ? "Đã khóa tài khoản." : "Đã mở lại tài khoản.");
                          }}
                          className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]"
                        >
                          {u.isActive ? "Khóa" : "Mở khóa TK"}
                        </button>
                      )}
                      {locked && (
                        <button type="button" disabled={busy} onClick={() => void patchUser(u, { action: "unlock" }, "Đã gỡ tạm khóa đăng nhập.")} className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]">
                          Gỡ tạm khóa
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const pw = window.prompt(`Mật khẩu tạm mới cho ${u.username} (≥10 ký tự, có chữ và số):`);
                          if (!pw) return;
                          void patchUser(u, { action: "reset_password", temporaryPassword: pw }, "Đã đặt lại mật khẩu tạm. Người dùng phải đổi khi đăng nhập.");
                        }}
                        className="rounded border border-[#dce3d5] px-2 py-0.5 text-[11px]"
                      >
                        Đặt lại MK
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setRoleEdit({
                            user: u,
                            roleCode: u.roles[0]?.roleCode ?? "",
                            departmentCode: u.roles[0]?.departmentCode ?? "",
                          })
                        }
                        className="rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629]"
                      >
                        Phân quyền
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <AlertThresholdsPanel />

      {roleEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-sm font-semibold text-[#3e5629]">Phân quyền: {roleEdit.user.fullName}</h3>
            <p className="mb-2 text-[11px] text-[#526071]">Vai trò chính sẽ thay thế toàn bộ vai trò hiện có.</p>
            <select className={`${inputCls} mb-2`} value={roleEdit.roleCode} onChange={(e) => setRoleEdit({ ...roleEdit, roleCode: e.target.value })}>
              <option value="">— Vai trò —</option>
              {roles.map((r) => (
                <option key={r.id} value={r.code}>{r.name}</option>
              ))}
            </select>
            <select className={`${inputCls} mb-3`} value={roleEdit.departmentCode} onChange={(e) => setRoleEdit({ ...roleEdit, departmentCode: e.target.value })}>
              <option value="">— Bộ phận —</option>
              {depts.map((d) => (
                <option key={d.id} value={d.code}>{d.name}</option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRoleEdit(null)} className="rounded-md border border-[#dce3d5] px-3 py-1 text-xs">Hủy</button>
              <button
                type="button"
                disabled={busy || !roleEdit.roleCode || !roleEdit.departmentCode}
                onClick={async () => {
                  const edit = roleEdit;
                  setRoleEdit(null);
                  await patchUser(
                    edit.user,
                    { action: "set_roles", roles: [{ roleCode: edit.roleCode, departmentCode: edit.departmentCode, isPrimary: true }] },
                    "Đã cập nhật phân quyền."
                  );
                }}
                className="rounded-md bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
              >
                Lưu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
