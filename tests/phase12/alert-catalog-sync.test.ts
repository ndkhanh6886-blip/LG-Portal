import { describe, expect, it } from "vitest";
import { SYSTEM_ALERT_CATALOG } from "@/lib/company-profile";
import { SWEEP_ALERT_CODES } from "@/lib/alerts/alert-engine";

/**
 * Personal notification preferences are matched by exact alert code. If the catalog shown in
 * "Ma trận Thông báo cá nhân" drifts from the codes the engine emits, user settings silently stop
 * working — so both lists are compared here.
 */
describe("Alert catalog ↔ alert engine codes", () => {
  const engineCodes = new Set<string>(SWEEP_ALERT_CODES);

  it("lists every code the engine can emit", () => {
    const catalogCodes = new Set(SYSTEM_ALERT_CATALOG.map((c) => c.code as string));
    const missing = [...engineCodes].filter((c) => !catalogCodes.has(c));
    expect(missing).toEqual([]);
  });

  it("contains no code the engine never emits", () => {
    const unknown = SYSTEM_ALERT_CATALOG.map((c) => c.code as string).filter((c) => !engineCodes.has(c));
    expect(unknown).toEqual([]);
  });

  it("has unique codes", () => {
    const codes = SYSTEM_ALERT_CATALOG.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
  });
});
