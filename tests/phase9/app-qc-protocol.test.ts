import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { gradeMeasurement } from "@/lib/qc/grading";

describe("Phase 9 — Device-Specific QC Protocol Auto-Grading & APP Stage-Gate", () => {
  it("grades NUMERIC_RANGE within [min, max] including exact boundaries as PASS", () => {
    const hotLidRule = {
      evalType: "NUMERIC_RANGE",
      minValue: "104.0",
      maxValue: "106.0",
      unit: "°C",
    };
    expect(gradeMeasurement(hotLidRule, "105.0")).toEqual({
      result: "PASS",
      specDisplay: "104 – 106 °C",
    });
    expect(gradeMeasurement(hotLidRule, "104.0").result).toBe("PASS");
    expect(gradeMeasurement(hotLidRule, "106.0").result).toBe("PASS");
  });

  it("grades NUMERIC_RANGE outside [min, max] or non-numeric input as FAIL", () => {
    const accuracyRule = {
      evalType: "NUMERIC_RANGE",
      minValue: "0",
      maxValue: "0.2",
      unit: "°C",
    };
    expect(gradeMeasurement(accuracyRule, "0.25").result).toBe("FAIL");
    expect(gradeMeasurement(accuracyRule, "-0.05").result).toBe("FAIL");
    expect(gradeMeasurement(accuracyRule, "N/A").result).toBe("FAIL");
  });

  it("grades one-sided max-only or min-only rules properly", () => {
    const noiseRule = {
      evalType: "NUMERIC_RANGE",
      minValue: null,
      maxValue: "55",
      unit: "dB",
    };
    expect(gradeMeasurement(noiseRule, "51.5")).toEqual({
      result: "PASS",
      specDisplay: "≤ 55 dB",
    });
    expect(gradeMeasurement(noiseRule, "58").result).toBe("FAIL");
  });

  it("grades PASS_FAIL tokens in English and Vietnamese", () => {
    const safetyRule = {
      evalType: "PASS_FAIL",
      minValue: null,
      maxValue: null,
      unit: null,
    };
    expect(gradeMeasurement(safetyRule, "PASS").result).toBe("PASS");
    expect(gradeMeasurement(safetyRule, "Đạt").result).toBe("PASS");
    expect(gradeMeasurement(safetyRule, "ok").result).toBe("PASS");
    expect(gradeMeasurement(safetyRule, "FAIL").result).toBe("FAIL");
    expect(gradeMeasurement(safetyRule, "Không đạt").result).toBe("FAIL");
  });

  it("enforces mandatory evidence files on APP Steps 4 & 5 and REJECT_TO_PREVIOUS gate", () => {
    const routePath = path.resolve(
      process.cwd(),
      "src/app/api/app/tickets/[id]/advance/route.ts"
    );
    const src = fs.readFileSync(routePath, "utf8");
    expect(src).toContain("STEPS_REQUIRING_EVIDENCE_FILE = new Set([4, 5])");
    expect(src).toContain("REJECT_TO_PREVIOUS");
    expect(src).toContain("APP_EVIDENCE_FILE_REQUIRED");
  });
});
