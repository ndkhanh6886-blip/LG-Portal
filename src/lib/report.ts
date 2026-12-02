import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { optionalDateQuery } from "@/lib/http";

/** Hard cap on rows written to one Excel export. */
export const XLSX_MAX_ROWS = 5000;

export interface DateRange {
  fromDate: string | null;
  toDate: string | null;
  /** Inclusive start of `fromDate` in Vietnam time (UTC+7). */
  from: Date | null;
  /** Inclusive end of `toDate` in Vietnam time (UTC+7). */
  to: Date | null;
}

/** Reads `fromDate` / `toDate` (YYYY-MM-DD, Vietnam calendar days); 400 on malformed input or from > to. */
export function parseDateRange(searchParams: URLSearchParams): DateRange {
  const fromDate = optionalDateQuery(searchParams, "fromDate");
  const toDate = optionalDateQuery(searchParams, "toDate");
  if (fromDate && toDate && fromDate > toDate) {
    return { fromDate: toDate, toDate: fromDate, from: vnDayStart(toDate), to: vnDayEnd(fromDate) };
  }
  return {
    fromDate,
    toDate,
    from: fromDate ? vnDayStart(fromDate) : null,
    to: toDate ? vnDayEnd(toDate) : null,
  };
}

export function vnDayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000+07:00`);
}

export function vnDayEnd(day: string): Date {
  return new Date(`${day}T23:59:59.999+07:00`);
}

export function todayVnStr(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);
}

export function isXlsxRequest(searchParams: URLSearchParams): boolean {
  return (searchParams.get("format") ?? "").toLowerCase() === "xlsx";
}

export type XlsxCell = string | number | null | undefined | Date;

/** Builds a one-sheet .xlsx download (bold header row, auto column widths). */
export async function xlsxResponse(
  sheetName: string,
  headers: string[],
  rows: XlsxCell[][],
  filePrefix: string
): Promise<NextResponse> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  for (const r of rows.slice(0, XLSX_MAX_ROWS)) ws.addRow(r.map((c) => (c === undefined ? null : c)));
  ws.columns.forEach((col, i) => {
    const longest = Math.max(
      headers[i]?.length ?? 8,
      ...rows.slice(0, 200).map((r) => String(r[i] ?? "").length)
    );
    col.width = Math.min(60, Math.max(10, longest + 2));
  });
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buf as ArrayBuffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="LocGiang_${filePrefix}_${todayVnStr()}.xlsx"`,
    },
  });
}

/** Numeric string from the DB → number for spreadsheet cells. */
export function num(v: string | number | null | undefined): number {
  return v === null || v === undefined ? 0 : Number(v);
}
