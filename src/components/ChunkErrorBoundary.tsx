"use client";

import React from "react";

interface State {
  hasError: boolean;
  isChunkError: boolean;
}

export class ChunkErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    const isChunk =
      error?.name === "ChunkLoadError" ||
      /Loading chunk [\d]+ failed|Failed to fetch dynamically imported module/i.test(
        error?.message ?? ""
      );
    return { hasError: true, isChunkError: isChunk };
  }

  componentDidCatch(error: Error) {
    if (this.state.isChunkError && typeof window !== "undefined") {
      const key = "lg_chunk_reloaded";
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1");
        window.location.reload();
      }
    } else {
      console.error("UI ErrorBoundary caught:", error);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#f8faf6] p-6">
          <div className="max-w-md rounded-xl border border-[#dce3d5] bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-[#3e5629]">
              Hệ thống vừa cập nhật phiên bản mới
            </h2>
            <p className="mt-2 text-sm text-[#526071]">
              Vui lòng tải lại trang để đồng bộ giao diện mới nhất. Dữ liệu đã lưu trên máy chủ vẫn
              an toàn.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-[#3e5629] px-4 py-2 text-sm font-medium text-white hover:bg-[#2f431f]"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
