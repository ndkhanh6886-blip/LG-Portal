import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";
import { ChunkErrorBoundary } from "@/components/ChunkErrorBoundary";

export const metadata: Metadata = {
  title: "Loc Giang Science ERP — Hệ thống Quản lý Hoạt động",
  description:
    "Hệ thống quản lý liên thông 9 phân hệ cho Công ty TNHH Khoa học Lộc Giang (Thiết bị phòng Lab & Y tế).",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every page is rendered per request so Next.js can stamp the per-request CSP nonce
  // (set in src/proxy.ts) on its scripts. Static prerendering would ship nonce-less scripts.
  await connection();
  return (
    <html lang="vi">
      <body className="antialiased">
        <ChunkErrorBoundary>{children}</ChunkErrorBoundary>
      </body>
    </html>
  );
}
