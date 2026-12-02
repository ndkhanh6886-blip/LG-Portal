import { describe, expect, it } from "vitest";
import { resolveEffectivePermissions } from "@/lib/auth/effective-permissions";

describe("Phase 11 — Per-Account Permission Override Matrix (GRANT / DENY)", () => {
  it("inherits role permissions when no overrides exist", () => {
    const eff = resolveEffectivePermissions(["sales.so.read", "sales.so.write"], []);
    expect(eff.has("sales.so.read")).toBe(true);
    expect(eff.has("sales.so.write")).toBe(true);
    expect(eff.has("sales.so.approve")).toBe(false);
  });

  it("extends role permissions with explicit GRANT overrides", () => {
    const eff = resolveEffectivePermissions(["sales.so.read"], [
      { code: "qc.inspection.read", effect: "GRANT" },
    ]);
    expect(eff.has("sales.so.read")).toBe(true);
    expect(eff.has("qc.inspection.read")).toBe(true);
  });

  it("revokes inherited role permissions with explicit DENY overrides (DENY wins)", () => {
    const eff = resolveEffectivePermissions(
      ["sales.so.read", "sales.so.write", "sales.so.approve"],
      [
        { code: "sales.so.approve", effect: "DENY" },
        { code: "procurement.po.read", effect: "GRANT" },
      ]
    );
    expect(eff.has("sales.so.approve")).toBe(false);
    expect(eff.has("sales.so.write")).toBe(true);
    expect(eff.has("procurement.po.read")).toBe(true);
  });
});
