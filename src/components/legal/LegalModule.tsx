"use client";

import React, { useCallback, useEffect, useState } from "react";
import { firstHttpError, safeJson, withoutForbidden } from "@/lib/client/api";
import { Plus, RefreshCw, CheckCircle2, AlertTriangle, Lock, Upload, FileText, RotateCcw, Printer } from "lucide-react";
import { DEFAULT_COMPANY_PROFILE, type CompanyProfile } from "@/lib/company-profile";

interface AttachedFile {
  id: string;
  originalName: string;
  sizeBytes: number;
}

interface ProductOpt {
  id: string;
  sku: string;
  name: string;
}

interface PartnerOpt {
  id: string;
  code: string;
  name: string;
}

interface RegRow {
  id: string;
  code: string;
  sku: string;
  productName: string;
  regType: string;
  deviceClass: string;
  licenseNumber: string;
  expiryDate: string | null;
  status: string;
  files?: AttachedFile[];
}

interface ContractRow {
  id: string;
  code: string;
  contractType: string;
  title: string;
  partnerName: string | null;
  expiryDate: string | null;
  reviewStatus: string;
  isConfidential: boolean;
  notes: string | null;
  version: number;
  files?: AttachedFile[];
}

const REG_TYPE_LABELS: Record<string, string> = {
  CLASSIFICATION_ABCD: "Phân loại TBYT (NĐ 98)",
  CIRCULATION_LICENSE: "Đăng ký lưu hành TBYT",
  STANDARD_DECLARATION: "Công bố tiêu chuẩn áp dụng",
  ISO_13485: "Chứng nhận ISO 13485",
  ISO_9001: "Chứng nhận ISO 9001",
  CFS: "Lưu hành tự do (CFS)",
  CO_CQ: "CO / CQ",
  CALIBRATION: "Kiểm định / Hiệu chuẩn",
};

const CONTRACT_TYPE_LABELS: Record<string, string> = {
  SALES_CONTRACT: "Hợp đồng Kinh tế (KH)",
  SUPPLIER_CONTRACT: "Hợp đồng Mua hàng (NCC)",
  FRAMEWORK: "Hợp đồng Nguyên tắc",
  NDA: "Thỏa thuận bảo mật (NDA)",
  BID_DOSSIER: "Hồ sơ Đấu thầu (HSMT/HSDT)",
  GUARANTEE: "Bảo lãnh dự thầu / thực hiện",
  CORPORATE_LICENSE: "Giấy phép Doanh nghiệp / ĐĐK TBYT",
};

export function LegalModule() {
  const [subTab, setSubTab] = useState<"registrations" | "contracts">("registrations");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [partners, setPartners] = useState<PartnerOpt[]>([]);
  const [regs, setRegs] = useState<RegRow[]>([]);
  const [contracts, setContracts] = useState<ContractRow[]>([]);

  const [prodId, setProdId] = useState("");
  const [regType, setRegType] = useState("CIRCULATION_LICENSE");
  const [deviceClass, setDeviceClass] = useState("B");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");

  const [ctType, setCtType] = useState("SALES_CONTRACT");
  const [ctTitle, setCtTitle] = useState("");
  const [ctPartnerId, setCtPartnerId] = useState("");
  const [ctExpiry, setCtExpiry] = useState("");
  const [company, setCompany] = useState<CompanyProfile>(DEFAULT_COMPANY_PROFILE);
  const [printContract, setPrintContract] = useState<ContractRow | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, partRes, rRes, cRes, compRes] = await Promise.all([
        fetch("/api/catalog/products?lookup=1"),
        fetch("/api/catalog/partners?lookup=1"),
        fetch("/api/legal/registrations"),
        fetch("/api/legal/contracts"),
        fetch("/api/admin/company"),
      ]);
      // Contracts / NDA are confidential: users without legal.contract.read just do not see them.
      const httpWarning = firstHttpError(pRes, partRes, rRes, ...withoutForbidden(cRes));
      const [pData, partData, rData, cData, compData] = await Promise.all([
        safeJson(pRes),
        safeJson(partRes),
        safeJson(rRes),
        safeJson(cRes),
        compRes.ok ? safeJson(compRes) : { profile: DEFAULT_COMPANY_PROFILE },
      ]);
      if (httpWarning) setError(httpWarning);
      if (compData.profile) setCompany(compData.profile);
      setProducts(pData.items ?? []);
      setPartners(partData.items ?? []);
      setRegs(rData.items ?? []);
      setContracts(cData.items ?? []);
      if (pData.items?.[0]) setProdId((prev) => prev || pData.items[0].id);
    } catch {
      setError("Không thể tải dữ liệu Pháp chế.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function apiCall(url: string, method: string, payload: unknown, okMsg: string) {
    if (submitting) return;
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
        setError(data.error ?? `Thao tác Pháp chế thất bại (HTTP ${res.status}).`);
        return;
      }
      setNotice(okMsg);
      await loadAll();
    } catch {
      setError("Mất kết nối máy chủ.");
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadLegalFile(entityType: "LEGAL_REG" | "LEGAL_CONTRACT", entityId: string, file: File) {
    setUploadingId(entityId);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", entityType);
      fd.append("entityId", entityId);
      fd.append("accessScope", entityType === "LEGAL_CONTRACT" ? "LEGAL_CONFIDENTIAL" : "DEPT_ONLY");
      const res = await fetch("/api/files/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Tải tệp hồ sơ pháp lý thất bại.");
        return;
      }
      setNotice(`Đã đính kèm hồ sơ bảo mật "${file.name}".`);
      await loadAll();
    } catch {
      setError("Lỗi kết nối khi tải tệp pháp lý.");
    } finally {
      setUploadingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce3d5] pb-2">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab("registrations")}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
              subTab === "registrations"
                ? "bg-[#3e5629] text-white"
                : "border border-[#dce3d5] bg-white text-[#526071]"
            }`}
          >
            Hồ sơ Pháp lý TBYT &amp; Lab (NĐ 98 / ISO / CO-CQ)
          </button>
          <button
            type="button"
            onClick={() => setSubTab("contracts")}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
              subTab === "contracts"
                ? "bg-[#3e5629] text-white"
                : "border border-[#dce3d5] bg-white text-[#526071]"
            }`}
          >
            Hợp đồng, NDA &amp; Hồ sơ Đấu thầu (Bảo mật)
          </button>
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

      {subTab === "registrations" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiCall(
                "/api/legal/registrations",
                "POST",
                {
                  productId: prodId,
                  regType,
                  deviceClass,
                  licenseNumber,
                  expiryDate: expiryDate || null,
                },
                `Đã lưu hồ sơ pháp lý ${licenseNumber}.`
              );
              setLicenseNumber("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={prodId} onChange={(e) => setProdId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
              ))}
            </select>
            <select value={regType} onChange={(e) => setRegType(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {Object.entries(REG_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select value={deviceClass} onChange={(e) => setDeviceClass(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="A">TBYT Loại A</option>
              <option value="B">TBYT Loại B</option>
              <option value="C">TBYT Loại C</option>
              <option value="D">TBYT Loại D</option>
              <option value="NA">Không áp dụng</option>
            </select>
            <input required value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} placeholder="Số lưu hành / ISO*" className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting || !prodId} className="inline-flex items-center justify-center gap-1 rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Thêm hồ sơ
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã</th>
                  <th className="px-3 py-2">Sản phẩm</th>
                  <th className="px-3 py-2">Loại hồ sơ / Số GP</th>
                  <th className="px-3 py-2">Hết hạn / Hiệu lực</th>
                  <th className="px-3 py-2">Bản scan PDF đính kèm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {regs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{r.code}</td>
                    <td className="px-3 py-2">{r.sku} — {r.productName}</td>
                    <td className="px-3 py-2">
                      <div>{REG_TYPE_LABELS[r.regType] ?? r.regType} ({r.deviceClass})</div>
                      <div className="font-mono text-[11px] font-semibold text-[#3e5629]">{r.licenseNumber}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-mono text-[11px]">{r.expiryDate || "Vô thời hạn"}</div>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          r.status === "EXPIRED"
                            ? "bg-red-100 text-red-700"
                            : r.status === "EXPIRING_SOON"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(r.files ?? []).map((f) => (
                          <a
                            key={f.id}
                            href={`/api/files/${f.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#dce3d5] bg-[#f8faf6] px-2 py-0.5 text-[10px] text-blue-700 hover:underline"
                          >
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[10px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                          <Upload className="h-3 w-3" />
                          {uploadingId === r.id ? "Đang tải..." : "Tải PDF"}
                          <input
                            type="file"
                            className="hidden"
                            disabled={uploadingId === r.id}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void uploadLegalFile("LEGAL_REG", r.id, file);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === "contracts" && (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apiCall(
                "/api/legal/contracts",
                "POST",
                {
                  contractType: ctType,
                  title: ctTitle,
                  partnerId: ctPartnerId || null,
                  expiryDate: ctExpiry || null,
                  isConfidential: true,
                },
                "Đã tạo hồ sơ hợp đồng / đấu thầu (bảo mật LEGAL_CONFIDENTIAL)."
              );
              setCtTitle("");
            }}
            className="grid gap-2 rounded-xl border border-[#dce3d5] bg-white p-3.5 md:grid-cols-6"
          >
            <select value={ctType} onChange={(e) => setCtType(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              {Object.entries(CONTRACT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <input required value={ctTitle} onChange={(e) => setCtTitle(e.target.value)} placeholder="Tên hợp đồng / gói thầu*" className="rounded-md border border-[#dce3d5] px-2.5 py-1.5 text-xs md:col-span-2" />
            <select value={ctPartnerId} onChange={(e) => setCtPartnerId(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs">
              <option value="">-- Đối tác (nếu có) --</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
              ))}
            </select>
            <input type="date" value={ctExpiry} onChange={(e) => setCtExpiry(e.target.value)} className="rounded-md border border-[#dce3d5] px-2 py-1.5 text-xs" />
            <button type="submit" disabled={submitting} className="rounded-md bg-[#3e5629] px-3 py-1.5 text-xs font-semibold text-white">
              Trình Pháp chế
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#dce3d5] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#dce3d5] bg-[#f4f7f1] text-[#3e5629]">
                <tr>
                  <th className="px-3 py-2">Mã</th>
                  <th className="px-3 py-2">Hợp đồng / Hồ sơ thầu</th>
                  <th className="px-3 py-2">Hồ sơ đính kèm (Bảo mật)</th>
                  <th className="px-3 py-2">Trạng thái rà soát</th>
                  <th className="px-3 py-2 text-right">Phê duyệt Pháp chế</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ea]">
                {contracts.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{c.code}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5 font-medium">
                        {c.isConfidential && <Lock className="h-3 w-3 text-amber-700" />}
                        {c.title}
                      </div>
                      <div className="text-[11px] text-[#526071]">
                        {CONTRACT_TYPE_LABELS[c.contractType]} • {c.partnerName || "Nội bộ"}
                        {c.expiryDate && ` • Hết hạn: ${c.expiryDate}`}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(c.files ?? []).map((f) => (
                          <a
                            key={f.id}
                            href={`/api/files/${f.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#dce3d5] bg-[#f8faf6] px-2 py-0.5 text-[10px] text-blue-700 hover:underline"
                          >
                            <FileText className="h-3 w-3" /> {f.originalName}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[10px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]">
                          <Upload className="h-3 w-3" />
                          {uploadingId === c.id ? "Đang tải..." : "Tải bản scan"}
                          <input
                            type="file"
                            className="hidden"
                            disabled={uploadingId === c.id}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void uploadLegalFile("LEGAL_CONTRACT", c.id, file);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          c.reviewStatus === "REVISION_REQUIRED"
                            ? "bg-red-100 text-red-700"
                            : c.reviewStatus === "SIGNED"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-[#f4f7f1] text-[#3e5629]"
                        }`}
                      >
                        {c.reviewStatus}
                      </span>
                      {c.notes && (
                        <div className="mt-0.5 text-[10px] text-[#526071]">Ghi chú PC: {c.notes}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintContract(c)}
                          className="inline-flex items-center gap-1 rounded border border-[#3e5629] px-2 py-0.5 text-[11px] font-semibold text-[#3e5629] hover:bg-[#f4f7f1]"
                        >
                          <Printer className="h-3 w-3" /> In HĐ A4
                        </button>
                        {(c.reviewStatus === "PENDING_LEGAL" || c.reviewStatus === "REVISION_REQUIRED") && (
                          <>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void apiCall(
                                  `/api/legal/contracts/${c.id}`,
                                  "PATCH",
                                  { action: "approve_legal", version: c.version },
                                  `Pháp chế đã duyệt ${c.code}.`
                                )
                              }
                              className="rounded bg-emerald-700 px-2.5 py-0.5 text-[11px] font-semibold text-white"
                            >
                              Duyệt pháp lý
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => {
                                const reason = window.prompt(
                                  `Nhập ý kiến pháp lý yêu cầu chỉnh sửa ${c.code}:`
                                );
                                if (!reason || reason.trim().length < 3) return;
                                void apiCall(
                                  `/api/legal/contracts/${c.id}`,
                                  "PATCH",
                                  {
                                    action: "request_revision",
                                    version: c.version,
                                    notes: reason.trim(),
                                  },
                                  `Đã trả sửa pháp lý cho ${c.code}.`
                                );
                              }}
                              className="inline-flex items-center gap-0.5 rounded border border-red-300 px-2 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              <RotateCcw className="h-3 w-3" /> Trả sửa
                            </button>
                          </>
                        )}
                        {c.reviewStatus === "LEGAL_APPROVED" && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              void apiCall(
                                `/api/legal/contracts/${c.id}`,
                                "PATCH",
                                { action: "mark_signed", version: c.version },
                                `Đã xác nhận ký kết ${c.code}.`
                              )
                            }
                            className="rounded bg-[#3e5629] px-2.5 py-0.5 text-[11px] font-semibold text-white"
                          >
                            Đánh dấu Đã ký
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Official A4 Economic Contract Template Preview */}
          {printContract && (
            <div className="rounded-xl border-2 border-[#3e5629] bg-white p-6 shadow-sm">
              <div className="no-print mb-4 flex items-center justify-between border-b border-[#eef2ea] pb-2">
                <span className="text-xs font-bold text-[#3e5629]">
                  Bản xem trước In A4 — {CONTRACT_TYPE_LABELS[printContract.contractType]} ({printContract.code})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 rounded bg-[#3e5629] px-3 py-1 text-xs font-semibold text-white"
                  >
                    <Printer className="h-3.5 w-3.5" /> In / Lưu PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintContract(null)}
                    className="rounded border border-[#dce3d5] px-3 py-1 text-xs"
                  >
                    Đóng
                  </button>
                </div>
              </div>

              <div className="space-y-4 text-xs leading-relaxed text-[#121826]">
                <div className="text-center">
                  <div className="font-bold uppercase">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
                  <div className="font-semibold underline">Độc lập – Tự do – Hạnh phúc</div>
                  <h2 className="mt-3 text-base font-bold uppercase text-[#3e5629]">
                    {CONTRACT_TYPE_LABELS[printContract.contractType] ?? "HỢP ĐỒNG KINH TẾ"}
                  </h2>
                  <div className="font-mono font-semibold">Số: {printContract.code}</div>
                  <div className="mt-1 font-semibold">{printContract.title}</div>
                </div>

                <div className="grid gap-3 rounded-lg border border-[#dce3d5] bg-[#f8faf6] p-3 md:grid-cols-2">
                  <div>
                    <div className="font-bold text-[#3e5629]">BÊN A (BÊN MUA / ĐỐI TÁC):</div>
                    <div><strong>Đơn vị:</strong> {printContract.partnerName || "................................................"}</div>
                    <div><strong>Địa chỉ:</strong> ................................................</div>
                    <div><strong>Đại diện:</strong> ................................................</div>
                  </div>
                  <div>
                    <div className="font-bold text-[#3e5629]">BÊN B (BÊN BÁN / CUNG CẤP):</div>
                    <div><strong>Đơn vị:</strong> {company.companyNameVi}</div>
                    <div><strong>MST:</strong> {company.taxCode}</div>
                    <div><strong>Trụ sở:</strong> {company.headOfficeAddress}</div>
                    <div><strong>Tài khoản:</strong> {company.bankAccount} — {company.bankName}</div>
                    <div>
                      <strong>Đại diện:</strong> {company.legalRepresentative} ({company.representativeTitle})
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div>
                    <strong>Điều 1. Nội dung hợp đồng:</strong> Bên B đồng ý cung cấp thiết bị, vật
                    tư phòng thí nghiệm / y tế và dịch vụ kỹ thuật kèm theo đúng cấu hình, thông số
                    kỹ thuật, chứng nhận CO/CQ/COA theo Phụ lục báo giá đính kèm.
                  </div>
                  <div>
                    <strong>Điều 2. Bảo hành &amp; Nghiệm thu:</strong> Thiết bị mới 100%, đạt tiêu
                    chuẩn quản lý chất lượng ISO 13485:2016; bảo hành chính hãng 12–24 tháng kể từ
                    ngày ký Biên bản bàn giao, lắp đặt và hướng dẫn vận hành.
                  </div>
                  <div>
                    <strong>Điều 3. Hiệu lực hợp đồng:</strong> Hợp đồng có hiệu lực kể từ ngày ký
                    {printContract.expiryDate ? ` đến hết ngày ${printContract.expiryDate}` : ""} và
                    được lập thành 02 (hai) bản có giá trị pháp lý như nhau, mỗi bên giữ 01 (một)
                    bản.
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6 pt-6 text-center">
                  <div>
                    <div className="font-bold uppercase">ĐẠI DIỆN BÊN A</div>
                    <div className="text-[10px] italic text-[#526071]">(Ký, ghi rõ họ tên và đóng dấu)</div>
                    <div className="h-16" />
                  </div>
                  <div>
                    <div className="font-bold uppercase">ĐẠI DIỆN BÊN B</div>
                    <div className="text-[10px] italic text-[#526071]">(Ký, ghi rõ họ tên và đóng dấu)</div>
                    <div className="h-16" />
                    <div className="font-semibold">{company.legalRepresentative}</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
