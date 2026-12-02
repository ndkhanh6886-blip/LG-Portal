"use client";

import React, { useRef, useState } from "react";
import {
  FileSpreadsheet,
  Download,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  X,
  ArrowRight,
  Info,
} from "lucide-react";
import {
  IMPORT_DATASETS,
  type ImportDatasetKey,
} from "@/lib/import/import-datasets";

interface PreviewRow {
  rowNo: number;
  status: "VALID" | "ERROR";
  action: "INSERT" | "UPDATE" | "POST";
  summary: string;
  error?: string;
}

interface PreviewResult {
  dataset: ImportDatasetKey;
  datasetLabel: string;
  fileName: string;
  totalRows: number;
  validCount: number;
  errorCount: number;
  previewRows: PreviewRow[];
}

export function ExcelImportPanel() {
  const [selectedKey, setSelectedKey] = useState<ImportDatasetKey>("products");
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showColumns, setShowColumns] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeDataset =
    IMPORT_DATASETS.find((d) => d.key === selectedKey) ?? IMPORT_DATASETS[0]!;

  function resetFileState() {
    setSelectedFile(null);
    setPreview(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function runPreview(file: File, datasetKey: ImportDatasetKey) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setSelectedFile(file);

    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("type", datasetKey);
      fd.append("mode", "preview");

      const res = await fetch("/api/admin/import", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as PreviewResult & {
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? `Không thể kiểm tra file Excel (HTTP ${res.status}).`);
        return;
      }
      setPreview(data);
    } catch {
      setError("Mất kết nối máy chủ khi phân tích file Excel.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!selectedFile || !preview || preview.errorCount > 0 || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("type", selectedKey);
      fd.append("mode", "commit");

      const res = await fetch("/api/admin/import", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        importedCount?: number;
        insertedCount?: number;
        updatedCount?: number;
        datasetLabel?: string;
      };
      if (!res.ok) {
        setError(data.error ?? `Nhập dữ liệu thất bại (HTTP ${res.status}).`);
        return;
      }
      setNotice(
        `Nhập thành công ${data.importedCount ?? 0} dòng vào "${data.datasetLabel ?? activeDataset.label}" (Thêm mới: ${data.insertedCount ?? 0}, Cập nhật/Ghi sổ: ${data.updatedCount ?? 0}). Đã ghi nhận vào Nhật ký Kiểm toán.`
      );
      resetFileState();
    } catch {
      setError("Mất kết nối máy chủ khi ghi dữ liệu vào hệ thống.");
    } finally {
      setBusy(false);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const f = e.dataTransfer.files?.[0];
    if (f) {
      void runPreview(f, selectedKey);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#dce3d5] bg-[#f8faf6] p-3.5 text-xs text-[#3e5629]">
        <div className="font-bold">
          Trung tâm Nhập dữ liệu hàng loạt từ Excel (.xlsx) — Chuẩn vận hành ACID
        </div>
        <p className="mt-1 text-[11px] text-[#526071]">
          Chọn loại dữ liệu bên dưới → Tải biểu mẫu Excel chuẩn (đã có sẵn dòng ví dụ &amp; sheet
          Hướng dẫn) → Điền dữ liệu và <strong>kéo thả file vào khung</strong>. Hệ thống luôn kiểm
          tra toàn bộ lỗi trước (Dry-run) rồi mới ghi giao dịch ACID vào cơ sở dữ liệu.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* STEP 1: Choose Dataset + Download Template */}
      <div>
        <div className="mb-2 text-xs font-bold text-[#3e5629]">
          Bước 1 — Chọn loại dữ liệu &amp; Tải biểu mẫu Excel chuẩn
        </div>
        <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-4">
          {IMPORT_DATASETS.map((ds) => {
            const isSelected = ds.key === selectedKey;
            return (
              <div
                key={ds.key}
                onClick={() => {
                  setSelectedKey(ds.key);
                  resetFileState();
                  setNotice(null);
                }}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  isSelected
                    ? "border-[#3e5629] bg-[#f4f7f1] ring-1 ring-[#3e5629]/30"
                    : "border-[#dce3d5] bg-white hover:bg-[#f8faf6]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#3e5629] border border-[#dce3d5]">
                    {ds.category}
                  </span>
                  <a
                    href={`/api/admin/import/template?type=${ds.key}`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 rounded border border-[#3e5629]/40 bg-white px-2 py-0.5 text-[10px] font-semibold text-[#3e5629] hover:bg-[#3e5629] hover:text-white"
                    title={`Tải biểu mẫu ${ds.fileName}`}
                  >
                    <Download className="h-3 w-3" /> Mẫu .xlsx
                  </a>
                </div>
                <div className="mt-2 text-xs font-bold text-[#121826]">{ds.label}</div>
                <p className="mt-1 line-clamp-2 text-[11px] text-[#526071]">{ds.description}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* STEP 2: Drag & Drop Upload Zone for Active Dataset */}
      <div className="rounded-xl border border-[#dce3d5] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ea] pb-2.5">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-[#3e5629]" />
            <div>
              <div className="text-xs font-bold text-[#121826]">
                Bước 2 — Kéo thả file Excel cho: <span className="text-[#3e5629]">{activeDataset.label}</span>
              </div>
              <div className="text-[11px] text-[#526071]">
                Thứ tự nhập khuyến nghị khi triển khai mới: <strong>Hàng hóa → Khách hàng / NCC → Người liên hệ &amp; Bảng giá NCC → BOM → Tồn kho đầu kỳ</strong>.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowColumns((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1 text-[11px] font-medium text-[#526071] hover:bg-[#f4f7f1]"
            >
              <Info className="h-3.5 w-3.5" />
              {showColumns ? "Ẩn cấu trúc cột" : `Xem ${activeDataset.columns.length} cột biểu mẫu`}
            </button>
            <a
              href={`/api/admin/import/template?type=${activeDataset.key}`}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#3e5629] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#2f431f]"
            >
              <Download className="h-3.5 w-3.5" /> Tải biểu mẫu ({activeDataset.fileName})
            </a>
          </div>
        </div>

        {showColumns && (
          <div className="overflow-x-auto rounded-lg border border-[#eef2ea] bg-[#fafcf8]">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-2.5 py-1.5">Tên cột trong Excel</th>
                  <th className="px-2.5 py-1.5">Bắt buộc</th>
                  <th className="px-2.5 py-1.5">Ví dụ</th>
                  <th className="px-2.5 py-1.5">Quy tắc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {activeDataset.columns.map((c) => (
                  <tr key={c.key}>
                    <td className="px-2.5 py-1.5 font-semibold text-[#121826]">{c.header}</td>
                    <td className="px-2.5 py-1.5">
                      {c.required ? (
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                          Bắt buộc
                        </span>
                      ) : (
                        <span className="text-[#526071]">Tùy chọn</span>
                      )}
                    </td>
                    <td className="px-2.5 py-1.5 font-mono text-[#3e5629]">{c.example}</td>
                    <td className="px-2.5 py-1.5 text-[#526071]">{c.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Drag & Drop Box */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(false);
          }}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
            dragActive
              ? "border-[#3e5629] bg-[#eef5e6]"
              : "border-[#c7d4bc] bg-[#fafcf8] hover:border-[#3e5629] hover:bg-[#f4f7f1]"
          }`}
        >
          <UploadCloud className="h-9 w-9 text-[#3e5629]" />
          <div className="mt-2 text-xs font-bold text-[#121826]">
            {busy
              ? "Đang phân tích & kiểm tra dữ liệu Excel..."
              : "Kéo thả file Excel (.xlsx) vào đây, hoặc bấm để chọn từ máy tính"}
          </div>
          <p className="mt-1 text-[11px] text-[#526071]">
            Hỗ trợ định dạng <span className="font-mono">.xlsx</span> (tối đa 10MB) — tự động đối
            chiếu khóa ngoại &amp; quy tắc ISO trước khi ghi vào hệ thống.
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void runPreview(f, selectedKey);
            }}
          />
        </div>

        {/* STEP 3: Dry-Run Preview & Commit */}
        {preview && (
          <div className="space-y-3 rounded-xl border border-[#dce3d5] bg-[#fafcf8] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-[#121826]">
                  Kết quả kiểm tra file: <span className="font-mono text-[#3e5629]">{preview.fileName}</span>
                </span>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold border border-[#dce3d5]">
                  Tổng: {preview.totalRows} dòng
                </span>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  Hợp lệ: {preview.validCount}
                </span>
                {preview.errorCount > 0 && (
                  <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-700">
                    Lỗi: {preview.errorCount}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetFileState}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-md border border-[#dce3d5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#526071] hover:bg-[#f4f7f1]"
                >
                  <X className="h-3.5 w-3.5" /> Chọn file khác
                </button>
                <button
                  type="button"
                  onClick={() => void handleCommit()}
                  disabled={busy || preview.validCount === 0 || preview.errorCount > 0}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#3e5629] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2f431f] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Xác nhận Nhập {preview.validCount} dòng vào hệ thống
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {preview.errorCount > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
                Phát hiện <strong>{preview.errorCount}</strong> dòng bị lỗi. Hệ thống tạm khóa nút
                Xác nhận nhập để bảo vệ tính toàn vẹn dữ liệu — vui lòng sửa các dòng báo đỏ trong
                file Excel rồi kéo thả lại.
              </div>
            )}

            <div className="max-h-72 overflow-y-auto rounded-lg border border-[#dce3d5] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#f4f7f1] text-[11px] text-[#3e5629]">
                  <tr>
                    <th className="px-3 py-2 w-20">Dòng Excel</th>
                    <th className="px-3 py-2 w-28">Thao tác</th>
                    <th className="px-3 py-2">Tóm tắt dữ liệu</th>
                    <th className="px-3 py-2">Trạng thái / Chi tiết lỗi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2ea]">
                  {preview.previewRows.map((r) => (
                    <tr
                      key={r.rowNo}
                      className={r.status === "ERROR" ? "bg-red-50/70" : "hover:bg-[#f8faf6]"}
                    >
                      <td className="px-3 py-1.5 font-mono text-[11px] text-[#526071]">
                        Dòng {r.rowNo}
                      </td>
                      <td className="px-3 py-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            r.action === "INSERT"
                              ? "bg-emerald-100 text-emerald-800"
                              : r.action === "UPDATE"
                                ? "bg-blue-100 text-blue-800"
                                : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {r.action === "INSERT"
                            ? "Thêm mới"
                            : r.action === "UPDATE"
                              ? "Cập nhật"
                              : "Ghi sổ kho"}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 font-medium text-[#121826]">{r.summary}</td>
                      <td className="px-3 py-1.5 text-[11px]">
                        {r.status === "VALID" ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Hợp lệ
                          </span>
                        ) : (
                          <span className="font-semibold text-red-700">{r.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
