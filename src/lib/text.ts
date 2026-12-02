/**
 * Strips Vietnamese diacritics for accent-insensitive search (e.g., "Công ty Lộc Giang" -> "cong ty loc giang").
 */
export function removeVietnameseTones(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalizes SKU, Lot, and Serial codes consistently (UPPER + TRIM) to prevent case-mismatch stock drift.
 */
export function normalizeCode(code: string | null | undefined): string {
  return (code ?? "").trim().toUpperCase();
}
