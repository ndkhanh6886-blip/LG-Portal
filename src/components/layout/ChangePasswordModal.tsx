"use client";

import React, { useState } from "react";
import { KeyRound } from "lucide-react";
import { apiJson } from "@/lib/client/api";

/**
 * Change-password dialog. In `forced` mode (temporary / reset password) it cannot be dismissed:
 * the server refuses every other API call until the password is changed.
 */
export function ChangePasswordModal({
  forced,
  onDone,
  onCancel,
}: {
  forced: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    if (newPassword !== confirm) {
      setError("Mật khẩu nhập lại không khớp.");
      return;
    }
    setSaving(true);
    try {
      await apiJson("/api/auth/change-password", {
        method: "POST",
        json: { currentPassword, newPassword },
      });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
        <div className="mb-3 flex items-center gap-2 text-[#3e5629]">
          <KeyRound className="h-5 w-5" />
          <h2 className="text-base font-semibold">Đổi mật khẩu</h2>
        </div>
        {forced && (
          <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Tài khoản đang dùng mật khẩu tạm. Vui lòng đặt mật khẩu mới trước khi sử dụng hệ thống.
          </p>
        )}
        <label className="mb-2 block text-xs font-medium text-[#526071]">
          Mật khẩu hiện tại
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="mt-1 w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-sm"
            required
          />
        </label>
        <label className="mb-2 block text-xs font-medium text-[#526071]">
          Mật khẩu mới (≥ 10 ký tự, có chữ và số)
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="mt-1 w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-sm"
            required
          />
        </label>
        <label className="mb-3 block text-xs font-medium text-[#526071]">
          Nhập lại mật khẩu mới
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="mt-1 w-full rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-sm"
            required
          />
        </label>
        {error && <div className="mb-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        <div className="flex justify-end gap-2">
          {!forced && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-md border border-[#dce3d5] px-3 py-1.5 text-xs font-medium text-[#526071]"
            >
              Hủy
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {saving ? "Đang lưu..." : "Đổi mật khẩu"}
          </button>
        </div>
      </form>
    </div>
  );
}
