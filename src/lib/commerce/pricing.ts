export interface PricedLineInput {
  quantity: number;
  unitPrice: number;
}

export interface ComputedDocumentTotals {
  lines: Array<{
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  grandTotal: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * 100% server-side calculation for QT, SO, PO.
 * - Supports 0-VND items (Demo / Compensation / Free gift) without division or validation errors.
 * - Explicitly distinguishes taxInclusive = true vs false so screen, PDF, and Excel never drift.
 */
export function computeDocumentTotals(
  items: PricedLineInput[],
  vatRate: number,
  taxInclusive: boolean
): ComputedDocumentTotals {
  const safeVat = Math.max(0, Math.min(100, Number.isFinite(vatRate) ? vatRate : 0));
  const computedLines = items.map((item) => {
    const qty = Number(item.quantity);
    const price = Math.max(0, Number(item.unitPrice));
    const lineTotal = round2(qty * price);
    return { quantity: qty, unitPrice: price, lineTotal };
  });

  const rawSum = round2(computedLines.reduce((acc, l) => acc + l.lineTotal, 0));

  if (taxInclusive) {
    const grandTotal = rawSum;
    const subtotal = safeVat === 0 ? grandTotal : round2(grandTotal / (1 + safeVat / 100));
    const vatAmount = round2(grandTotal - subtotal);
    return { lines: computedLines, subtotal, vatRate: safeVat, vatAmount, grandTotal };
  }

  const subtotal = rawSum;
  const vatAmount = round2((subtotal * safeVat) / 100);
  const grandTotal = round2(subtotal + vatAmount);
  return { lines: computedLines, subtotal, vatRate: safeVat, vatAmount, grandTotal };
}
