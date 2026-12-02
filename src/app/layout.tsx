import type { Metadata } from "next";
import "./globals.css";
import { ChunkErrorBoundary } from "@/components/ChunkErrorBoundary";

export const metadata: Metadata = {
  title: "Loc Giang Science ERP — Hệ thống Quản lý Hoạt động",
  description:
    "Hệ thống quản lý liên thông 9 phân hệ cho Công ty TNHH Khoa học Lộc Giang (Thiết bị phòng Lab & Y tế).",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body className="antialiased">
        <ChunkErrorBoundary>{children}</ChunkErrorBoundary>
      </body>
    </html>
  );
}
