import { describe, expect, it } from "vitest";
import {
  buildExcelTemplateBuffer,
  IMPORT_DATASETS,
  parseExcelRows,
} from "@/lib/import/excel-templates";

describe("Bulk Excel Import Templates & Parser", () => {
  it("generates valid .xlsx templates and parses sample rows back for all 8 datasets", async () => {
    expect(IMPORT_DATASETS.length).toBe(8);

    for (const ds of IMPORT_DATASETS) {
      const buf = await buildExcelTemplateBuffer(ds.key);
      expect(buf.length).toBeGreaterThan(1000);

      const parsed = await parseExcelRows(buf, ds.key);
      expect(parsed.missingRequiredHeaders).toEqual([]);
      expect(parsed.rows.length).toBe(ds.sampleRows.length);

      // Verify first sample row's required fields survived round-trip
      const firstRow = parsed.rows[0];
      expect(firstRow).toBeDefined();
      if (!firstRow) continue;
      expect(firstRow.rowNo).toBe(2);
      for (const col of ds.columns.filter((c) => c.required)) {
        expect(firstRow.data[col.key]).toBeTruthy();
      }
    }
  });

  it("reports missing required headers when parsing mismatched template", async () => {
    const customersBuf = await buildExcelTemplateBuffer("customers");
    const parsedAsBom = await parseExcelRows(customersBuf, "bom");
    expect(parsedAsBom.missingRequiredHeaders.length).toBeGreaterThan(0);
    expect(parsedAsBom.rows).toEqual([]);
  });
});
