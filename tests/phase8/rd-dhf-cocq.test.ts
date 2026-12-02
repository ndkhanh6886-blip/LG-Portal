import { describe, it, expect } from "vitest";
import { RD_10_STEPS } from "@/app/api/rd/projects/route";

describe("Phase 8 — ISO 13485 Stage-Gate DHF Requirements & Design Transfer Rules", () => {
  it("requires mandatory DHF file attachments on documentary stages 3, 5, 6, 8, 9", () => {
    const fileRequiredSteps = RD_10_STEPS.filter((s) => s.requiresFile).map((s) => s.stepNo);
    expect(fileRequiredSteps).toEqual([3, 5, 6, 8, 9]);
  });

  it("includes explicit Gate Review #1 at Step 4 (MANAGER) and Design Transfer at Step 10", () => {
    const s4 = RD_10_STEPS.find((s) => s.stepNo === 4);
    const s10 = RD_10_STEPS.find((s) => s.stepNo === 10);
    expect(s4?.ownerRole).toBe("MANAGER");
    expect(s10?.stepName).toContain("Design Transfer");
  });
});
