import "dotenv/config";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  locations,
  partners,
  productBomItems,
  productBoms,
  productionOrders,
  products,
  subcontractOrders,
  subcontractorStockBalances,
  subcontractorStockLedger,
  users,
} from "@/db/schema";
import {
  computeMrpForProductionOrder,
  postSubcontractorMaterialMovement,
  validateNoBomCycle,
} from "@/lib/mrp/mrp.service";
import { nextDocumentCode } from "@/lib/sequence";

describe("Phase 7 — Anti-Cycle BOM, Live MRP Analysis & Subcontracting Material Ledger", () => {
  const tag = crypto.randomBytes(4).toString("hex").toUpperCase();
  const createdProductIds: string[] = [];
  let adminId = "";
  let locId = "";
  let supplierId = "";
  let lsxId = "";
  let lgcId = "";
  let bomId = "";

  beforeAll(async () => {
    const [admin] = await db.select().from(users).where(eq(users.username, "admin")).limit(1);
    const [loc] = await db.select().from(locations).where(eq(locations.code, "FAC_TAYNINH")).limit(1);
    const [sup] = await db
      .select()
      .from(partners)
      .where(eq(partners.code, "NCC-THERMO-VN"))
      .limit(1);
    if (!admin || !loc || !sup) throw new Error("Missing seed rows.");
    adminId = admin.id;
    locId = loc.id;
    supplierId = sup.id;
  });

  afterAll(async () => {
    if (lgcId) {
      await db
        .delete(subcontractorStockLedger)
        .where(eq(subcontractorStockLedger.subcontractOrderId, lgcId));
      await db.delete(subcontractOrders).where(eq(subcontractOrders.id, lgcId));
    }
    if (createdProductIds.length > 0) {
      await db
        .delete(subcontractorStockBalances)
        .where(inArray(subcontractorStockBalances.productId, createdProductIds));
    }
    if (lsxId) await db.delete(productionOrders).where(eq(productionOrders.id, lsxId));
    if (bomId) {
      await db.delete(productBomItems).where(eq(productBomItems.bomId, bomId));
      await db.delete(productBoms).where(eq(productBoms.id, bomId));
    }
    if (createdProductIds.length > 0) {
      await db.delete(products).where(inArray(products.id, createdProductIds));
    }
    await pool.end();
  });

  async function mkProd(sku: string, group: string) {
    const [p] = await db
      .insert(products)
      .values({
        sku,
        name: `Test ${sku}`,
        nameUnaccent: `test ${sku.toLowerCase()}`,
        itemGroup: group,
        createdBy: adminId,
      })
      .returning();
    createdProductIds.push(p!.id);
    return p!;
  }

  it("blocks self-referencing BOMs (anti-recursion guard)", async () => {
    const p = await mkProd(`BOM-SELF-${tag}`, "FINISHED_GOOD");
    const chk = await validateNoBomCycle(p.id, [p.id]);
    expect(chk.ok).toBe(false);
  });

  it("computes MRP requirements with scrap rate and detects exact shortage", async () => {
    const parent = await mkProd(`FG-MRP-${tag}`, "FINISHED_GOOD");
    const comp = await mkProd(`NVL-MRP-${tag}`, "NVL");

    const [bom] = await db
      .insert(productBoms)
      .values({ productId: parent.id, bomVersion: "V1", createdBy: adminId })
      .returning();
    bomId = bom!.id;

    await db.insert(productBomItems).values({
      bomId: bom!.id,
      componentProductId: comp.id,
      qtyPerUnit: "2.0000",
      scrapRatePct: "10.00",
      supplySource: "PURCHASE",
    });

    const lsx = await db.transaction(async (tx) => {
      const code = await nextDocumentCode(tx, "LSX");
      const lot = await nextDocumentCode(tx, "LOT");
      const [row] = await tx
        .insert(productionOrders)
        .values({
          code,
          productId: parent.id,
          locationId: locId,
          orderKind: "COMMERCIAL",
          plannedQty: "5",
          autoLotCode: lot,
          createdBy: adminId,
        })
        .returning();
      return row!;
    });
    lsxId = lsx.id;

    // 5 units * 2 per unit * 1.10 (10% scrap) = 11 required, 0 ATP -> 11 shortage
    const mrp = await computeMrpForProductionOrder(lsx.id);
    expect(mrp.requirements.length).toBe(1);
    expect(mrp.requirements[0]!.requiredQty).toBe(11);
    expect(mrp.requirements[0]!.shortageQty).toBe(11);
    expect(mrp.requirements[0]!.recommendedAction).toBe("PURCHASE_SHORTAGE");
  });

  it("tracks Subcontractor raw material ledger accurately and prevents over-consumption", async () => {
    const blank = await mkProd(`RAW-ALU-${tag}`, "NVL");
    const machined = await mkProd(`CNC-CASE-${tag}`, "NVL");

    const lgc = await db.transaction(async (tx) => {
      const code = await nextDocumentCode(tx, "LGC");
      const [row] = await tx
        .insert(subcontractOrders)
        .values({
          code,
          subcontractorId: supplierId,
          locationId: locId,
          outputProductId: machined.id,
          plannedOutputQty: "10",
          unitProcessingFee: "500000",
          status: "APPROVED",
          createdBy: adminId,
        })
        .returning();
      return row!;
    });
    lgcId = lgc.id;

    // Send 10 aluminum blanks to subcontractor
    await db.transaction(async (tx) => {
      const s = await postSubcontractorMaterialMovement(tx, {
        subcontractorId: supplierId,
        productId: blank.id,
        lotCode: "ALU-01",
        movementType: "SEND_TO_SUBCONTRACTOR",
        qtyDelta: 10,
        subcontractOrderId: lgc.id,
        actorId: adminId,
      });
      expect(s.balanceAfter).toBe(10);

      // Consume 8 + 1 scrap -> 1 remaining
      const c1 = await postSubcontractorMaterialMovement(tx, {
        subcontractorId: supplierId,
        productId: blank.id,
        lotCode: "alu-01",
        movementType: "CONSUME_ON_RECEIPT",
        qtyDelta: -8,
        subcontractOrderId: lgc.id,
        actorId: adminId,
      });
      expect(c1.balanceAfter).toBe(2);

      const c2 = await postSubcontractorMaterialMovement(tx, {
        subcontractorId: supplierId,
        productId: blank.id,
        lotCode: "ALU-01",
        movementType: "SCRAP_LOSS",
        qtyDelta: -1,
        subcontractOrderId: lgc.id,
        actorId: adminId,
      });
      expect(c2.balanceAfter).toBe(1);
    });

    // Trying to consume 5 more when only 1 held MUST fail
    await expect(
      db.transaction((tx) =>
        postSubcontractorMaterialMovement(tx, {
          subcontractorId: supplierId,
          productId: blank.id,
          lotCode: "ALU-01",
          movementType: "CONSUME_ON_RECEIPT",
          qtyDelta: -5,
          subcontractOrderId: lgc.id,
          actorId: adminId,
        })
      )
    ).rejects.toThrow();
  });
});
