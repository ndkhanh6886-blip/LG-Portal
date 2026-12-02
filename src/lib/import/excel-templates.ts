import ExcelJS from "exceljs";
import {
  getImportDataset,
  IMPORT_DATASETS,
  type ImportColumnDef,
  type ImportDatasetDef,
  type ImportDatasetKey,
} from "./import-datasets";

export {
  getImportDataset,
  IMPORT_DATASETS,
  type ImportColumnDef,
  type ImportDatasetDef,
  type ImportDatasetKey,
};

/**
 * Generates a styled .xlsx template workbook with:
 * - Sheet 1 ("DuLieuNhap"): Styled header row + sample rows
 * - Sheet 2 ("HuongDan"): Column-by-column instructions & valid values
 */
export async function buildExcelTemplateBuffer(key: ImportDatasetKey): Promise<Buffer> {
  const def = getImportDataset(key);
  if (!def) {
    throw new Error(`Không tìm thấy định nghĩa biểu mẫu: ${key}`);
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "Loc Giang Science ERP";
  wb.created = new Date();

  const dataSheet = wb.addWorksheet("DuLieuNhap", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  dataSheet.columns = def.columns.map((col) => ({
    header: col.header,
    key: col.key,
    width: col.width ?? 22,
  }));

  const headerRow = dataSheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF3E5629" },
    };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: "FFDCE3D5" } },
      bottom: { style: "medium", color: { argb: "FF2F431F" } },
      left: { style: "thin", color: { argb: "FFDCE3D5" } },
      right: { style: "thin", color: { argb: "FFDCE3D5" } },
    };
  });

  for (const sample of def.sampleRows) {
    const row = dataSheet.addRow(sample);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.alignment = { vertical: "middle", wrapText: true };
      cell.border = {
        top: { style: "thin", color: { argb: "FFE5EBE0" } },
        bottom: { style: "thin", color: { argb: "FFE5EBE0" } },
        left: { style: "thin", color: { argb: "FFE5EBE0" } },
        right: { style: "thin", color: { argb: "FFE5EBE0" } },
      };
    });
  }

  const guideSheet = wb.addWorksheet("HuongDan", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  guideSheet.columns = [
    { header: "Tên cột trên Sheet DuLieuNhap", key: "header", width: 32 },
    { header: "Bắt buộc", key: "required", width: 14 },
    { header: "Ví dụ hợp lệ", key: "example", width: 28 },
    { header: "Quy tắc & Lưu ý nhập liệu", key: "notes", width: 56 },
  ];
  const guideHeader = guideSheet.getRow(1);
  guideHeader.height = 26;
  guideHeader.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF3E5629" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  });

  for (const col of def.columns) {
    guideSheet.addRow({
      header: col.header,
      required: col.required ? "Bắt buộc" : "Tùy chọn",
      example: col.example,
      notes: col.notes,
    });
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

function normalizeHeader(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) {
    const yyyy = val.getUTCFullYear();
    const mm = String(val.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(val.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof val === "object") {
    if ("text" in val && typeof val.text === "string") return val.text.trim();
    if ("result" in val && val.result !== undefined && val.result !== null) {
      return cellToString(val.result as ExcelJS.CellValue);
    }
    if ("richText" in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join("").trim();
    }
    return String(val).trim();
  }
  return String(val).trim();
}

export interface ParsedExcelRow {
  rowNo: number;
  data: Record<string, string>;
}

/**
 * Parses Sheet 1 (or "DuLieuNhap") of an uploaded .xlsx workbook into keyed records.
 */
export async function parseExcelRows(
  buffer: Buffer,
  key: ImportDatasetKey
): Promise<{ rows: ParsedExcelRow[]; missingRequiredHeaders: string[] }> {
  const def = getImportDataset(key);
  if (!def) {
    throw new Error(`Loại dữ liệu không hợp lệ: ${key}`);
  }

  const wb = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await wb.xlsx.load(buffer as any);

  const sheet = wb.getWorksheet("DuLieuNhap") ?? wb.worksheets[0];
  if (!sheet) {
    throw new Error("File Excel không có trang tính (sheet) nào.");
  }

  const headerLookup = new Map<string, string>();
  for (const col of def.columns) {
    headerLookup.set(normalizeHeader(col.header), col.key);
    headerLookup.set(normalizeHeader(col.key), col.key);
  }

  const colIndexToKey = new Map<number, string>();
  const matchedKeys = new Set<string>();
  const firstRow = sheet.getRow(1);
  firstRow.eachCell((cell, colNumber) => {
    const raw = cellToString(cell.value);
    const mapped = headerLookup.get(normalizeHeader(raw));
    if (mapped) {
      colIndexToKey.set(colNumber, mapped);
      matchedKeys.add(mapped);
    }
  });

  const missingRequiredHeaders = def.columns
    .filter((c) => c.required && !matchedKeys.has(c.key))
    .map((c) => c.header);

  if (missingRequiredHeaders.length > 0) {
    return { rows: [], missingRequiredHeaders };
  }

  const rows: ParsedExcelRow[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const record: Record<string, string> = {};
    let hasAnyValue = false;
    colIndexToKey.forEach((fieldKey, colIdx) => {
      const val = cellToString(row.getCell(colIdx).value);
      record[fieldKey] = val;
      if (val !== "") hasAnyValue = true;
    });
    if (hasAnyValue) {
      rows.push({ rowNo: rowNumber, data: record });
    }
  });

  return { rows, missingRequiredHeaders: [] };
}
