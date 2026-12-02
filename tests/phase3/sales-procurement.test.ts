import { describe, it, expect } from "vitest";
import { computeDocumentTotals } from "@/lib/commerce/pricing";

describe("Phase 3 — Server-Side Pricing & VAT Engine (Exclusive, Inclusive, 0-VND Demo/Bù)", () => {
  it("computes tax-exclusive totals accurately without floating-point drift", () => {
    const res = computeDocumentTotals(
      [
        { quantity: 3, unitPrice: 1_500_000 },
        { quantity: 2, unitPrice: 250_000 },
      ],
      10,
      false
    );
    expect(res.subtotal).toBe(5_000_000);
    expect(res.vatAmount).toBe(500_000);
    expect(res.grandTotal).toBe(5_500_000);
  });

  it("computes tax-inclusive totals accurately", () => {
    const res = computeDocumentTotals([{ quantity: 1, unitPrice: 11_000_000 }], 10, true);
    expect(res.grandTotal).toBe(11_000_000);
    expect(res.subtotal).toBe(10_000_000);
    expect(res.vatAmount).toBe(1_000_000);
  });

  it("supports 0-VND Demo / Compensation / Free Gift lines cleanly", () => {
    const res = computeDocumentTotals(
      [
        { quantity: 2, unitPrice: 0 },
        { quantity: 1, unitPrice: 0 },
      ],
      10,
      false
    );
    expect(res.subtotal).toBe(0);
    expect(res.vatAmount).toBe(0);
    expect(res.grandTotal).toBe(0);
  });
});
