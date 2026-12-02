"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Đăng nhập thất bại (HTTP ${res.status}).`);
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối mạng.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f4f7f1] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#dce3d5] bg-white p-8 shadow-sm">
        <div className="flex flex-col items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/logo-green-transparent.png"
            alt="Loc Giang Science Co., Ltd."
            className="h-14 w-auto object-contain"
          />
          <p className="mt-3 text-center text-xs font-medium text-[#526071]">
            Hệ thống Quản lý Hoạt động • Loc Giang Science Co., Ltd.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="lg-username" className="block text-sm font-medium text-[#121826]">
              Tên đăng nhập
            </label>
            <input
              id="lg-username"
              name="username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#dce3d5] px-3 py-2 text-sm focus:border-[#3e5629] focus:outline-none focus:ring-2 focus:ring-[#3e5629]/20"
              placeholder="admin"
            />
          </div>

          <div>
            <label htmlFor="lg-password" className="block text-sm font-medium text-[#121826]">
              Mật khẩu
            </label>
            <input
              id="lg-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#dce3d5] px-3 py-2 text-sm focus:border-[#3e5629] focus:outline-none focus:ring-2 focus:ring-[#3e5629]/20"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#3e5629] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#2f431f] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Đang xác thực..." : "Đăng nhập"}
          </button>
        </form>

        <div className="mt-6 border-t border-[#dce3d5] pt-4 text-center text-[11px] text-[#526071]">
          <div>Head Office: 53 Street 26, An Lac Ward, Ho Chi Minh City</div>
          <div className="mt-0.5">
            Factory: Loc Giang Industrial Park, Tay Ninh • Hotline: (+84) 963 160 771
          </div>
        </div>
      </div>
    </div>
  );
}
