import { sql } from "drizzle-orm";
import type { DbTransaction } from "@/db";

export type DocumentPrefix =
  | "QT"
  | "SO"
  | "PO"
  | "PR"
  | "PN"
  | "PG"
  | "LSX"
  | "QC"
  | "RMA"
  | "RET"
  | "INV"
  | "PAY"
  | "LEG"
  | "APP"
  | "LOT"
  | "LGC"
  | "CQ"
  | "CO"
  | "COA"
  | "OPP"
  | "IQC"
  | "NCR"
  | "CAL"
  | "DOC"
  | "MNT";

/**
 * Formats current period YYMM in Asia/Ho_Chi_Minh (UTC+7).
 */
export function getVietnamPeriodYymm(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "2-digit",
    month: "2-digit",
  }).formatToParts(date);
  const yy = parts.find((p) => p.type === "year")?.value ?? "26";
  const mm = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${yy}${mm}`;
}

/**
 * Atomic PostgreSQL sequence generator (no timestamp/client collisions).
 * Example output: SO-2612-0001
 */
export async function nextDocumentCode(
  tx: DbTransaction,
  prefix: DocumentPrefix,
  date: Date = new Date()
): Promise<string> {
  const periodYymm = getVietnamPeriodYymm(date);
  const res = await tx.execute<{ current_seq: number }>(sql`
    INSERT INTO document_sequences (prefix, period_yymm, current_seq, updated_at)
    VALUES (${prefix}, ${periodYymm}, 1, NOW())
    ON CONFLICT (prefix, period_yymm)
    DO UPDATE SET
      current_seq = document_sequences.current_seq + 1,
      updated_at = NOW()
    RETURNING current_seq
  `);
  const seq = res.rows[0]?.current_seq;
  if (!seq) {
    throw new Error(`Failed to allocate atomic sequence for ${prefix}-${periodYymm}`);
  }
  return `${prefix}-${periodYymm}-${String(seq).padStart(4, "0")}`;
}
