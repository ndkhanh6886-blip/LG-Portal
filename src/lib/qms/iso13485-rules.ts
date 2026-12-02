import { getTodayVietnamDateStr } from "@/lib/accounting/debt-calc";

export function computeCalibrationStatus(
  nextCalibrationDate: string,
  todayStr: string = getTodayVietnamDateStr()
): "VALID" | "DUE_SOON" | "OVERDUE" {
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const nextMs = Date.parse(`${nextCalibrationDate}T00:00:00Z`);
  const daysLeft = Math.floor((nextMs - todayMs) / (24 * 60 * 60 * 1000));
  if (daysLeft < 0) return "OVERDUE";
  if (daysLeft <= 30) return "DUE_SOON";
  return "VALID";
}

export function validateNcrClosure(input: {
  disposition?: string | null;
  rootCause?: string | null;
  correctiveAction?: string | null;
  effectivenessCheck?: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (!input.disposition || input.disposition === "PENDING") {
    return {
      ok: false,
      error: "ISO 13485 (8.3): Bắt buộc chọn hướng xử lý sản phẩm không phù hợp (Disposition) trước khi đóng NCR.",
    };
  }
  if (!input.rootCause || input.rootCause.trim().length < 5) {
    return {
      ok: false,
      error: "ISO 13485 (8.5.2): Bắt buộc ghi nhận phân tích Nguyên nhân gốc rễ (Root Cause ≥ 5 ký tự).",
    };
  }
  if (!input.correctiveAction || input.correctiveAction.trim().length < 5) {
    return {
      ok: false,
      error: "ISO 13485 (8.5.2): Bắt buộc ghi nhận Hành động khắc phục (Corrective Action ≥ 5 ký tự).",
    };
  }
  if (!input.effectivenessCheck || input.effectivenessCheck.trim().length < 5) {
    return {
      ok: false,
      error: "ISO 13485 (8.5.2): Bắt buộc xác minh hiệu lực CAPA (Effectiveness Verification ≥ 5 ký tự) trước khi đóng phiếu.",
    };
  }
  return { ok: true };
}
