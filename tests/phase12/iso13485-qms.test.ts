import { describe, expect, it } from "vitest";
import { computeCalibrationStatus, validateNcrClosure } from "@/lib/qms/iso13485-rules";

describe("Phase 12 — ISO 13485:2016 QMS Rules (Calibration & NCR/CAPA Closure Gate)", () => {
  it("computes calibration status accurately (VALID, DUE_SOON <= 30d, OVERDUE < 0d)", () => {
    expect(computeCalibrationStatus("2027-06-15", "2026-12-02")).toBe("VALID");
    expect(computeCalibrationStatus("2026-12-20", "2026-12-02")).toBe("DUE_SOON");
    expect(computeCalibrationStatus("2026-11-30", "2026-12-02")).toBe("OVERDUE");
  });

  it("blocks closing NCR/CAPA when disposition, root cause, corrective action, or effectiveness verification is missing", () => {
    expect(validateNcrClosure({ disposition: "PENDING" }).ok).toBe(false);
    expect(
      validateNcrClosure({
        disposition: "REWORK",
        rootCause: "OK",
        correctiveAction: "Thay cảm biến PT100 mới",
        effectivenessCheck: "Kiểm tra 5 máy đạt",
      }).ok
    ).toBe(false);
    expect(
      validateNcrClosure({
        disposition: "REWORK",
        rootCause: "Sai lệch cảm biến nhiệt PT100 lô NCC",
        correctiveAction: "Thay cảm biến PT100 chuẩn và hiệu chuẩn lại block",
        effectivenessCheck: "",
      }).ok
    ).toBe(false);
  });

  it("allows closing NCR/CAPA when all ISO 13485 Clause 8.3 & 8.5.2 fields are complete", () => {
    expect(
      validateNcrClosure({
        disposition: "REWORK",
        rootCause: "Sai lệch cảm biến nhiệt PT100 từ lô nhập NVL-2611",
        correctiveAction: "Cách ly lô cảm biến lỗi, thay mới và hiệu chuẩn 15 điểm",
        effectivenessCheck: "Đã kiểm tra 10 máy liên tiếp đạt sai số <= 0.15°C",
      })
    ).toEqual({ ok: true });
  });
});
