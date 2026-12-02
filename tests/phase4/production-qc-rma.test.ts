import "dotenv/config";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { locations, productionOrders, products, qcRecords, users } from "@/db/schema";
import { RD_10_STEPS } from "@/app/api/rd/projects/route";
import { nextDocumentCode } from "@/lib/sequence";

describe("Phase 4 — Production Auto-Lot, QC Constraints & R&D 10-Step Workflow", () => {
  const runId = crypto.randomBytes(4).toString("hex").toUpperCase();
  let adminId = "";
  let locationId = "";
  let productId = "";
  let lsxId = "";

  beforeAll(async () => {
    const [admin] = await db.select().from(users).where(eq(users.username, "admin")).limit(1);
    const [loc] = await db.select().from(locations).where(eq(locations.code, "FAC_TAYNINH")).limit(1);
    if (!admin || !loc) throw new Error("Missing dev seed rows.");
    adminId = admin.id;
    locationId = loc.id;

    const [p] = await db
      .insert(products)
      .values({
        sku: `FG-P4-${runId}`,
        name: `PCR Cycler Test ${runId}`,
        nameUnaccent: `pcr cycler test ${runId.toLowerCase()}`,
        itemGroup: "FINISHED_GOOD",
        requiresLotSerial: true,
        createdBy: adminId,
      })
      .returning();
    productId = p!.id;
  });

  afterAll(async () => {
    if (lsxId) {
      await db.delete(qcRecords).where(eq(qcRecords.productionOrderId, lsxId));
      await db.delete(productionOrders).where(eq(productionOrders.id, lsxId));
    }
    if (productId) {
      await db.delete(products).where(eq(products.id, productId));
    }
    await pool.end();
  });

  it("defines the exact 10-step R&D workflow from V3 Section 7.2", () => {
    expect(RD_10_STEPS.length).toBe(10);
    expect(RD_10_STEPS[0]?.ownerRole).toBe("SALES");
    expect(RD_10_STEPS[1]?.ownerRole).toBe("APP");
    expect(RD_10_STEPS[3]?.ownerRole).toBe("MANAGER");
    expect(RD_10_STEPS[6]?.ownerRole).toBe("PROCUREMENT");
  });

  it("enforces QC DB constraint: passedQty + failedQty <= inspectedQty", async () => {
    const lsx = await db.transaction(async (tx) => {
      const code = await nextDocumentCode(tx, "LSX");
      const lot = await nextDocumentCode(tx, "LOT");
      const [row] = await tx
        .insert(productionOrders)
        .values({
          code,
          productId,
          locationId,
          orderKind: "COMMERCIAL",
          plannedQty: "10",
          autoLotCode: lot,
          stageStatus: "ASSEMBLED",
          createdBy: adminId,
        })
        .returning();
      return row!;
    });
    lsxId = lsx.id;
    expect(lsx.autoLotCode).toMatch(/^LOT-\d{4}-\d{4}$/);

    // Invalid: passed 8 + failed 4 = 12 > inspected 10 -> PostgreSQL CHECK rejects!
    await expect(
      db.insert(qcRecords).values({
        code: `QC-BAD-${runId}`,
        productionOrderId: lsx.id,
        productId,
        lotCode: lsx.autoLotCode,
        inspectedQty: "10",
        passedQty: "8",
        failedQty: "4",
        overallResult: "PASSED",
        createdBy: adminId,
      })
    ).rejects.toThrow();
  });
});
