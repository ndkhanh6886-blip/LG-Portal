import "dotenv/config";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  departments,
  deptMaterialBalances,
  deptMaterialLedger,
  locations,
  products,
  users,
  warehouseStockBalances,
  warehouseStockLedger,
} from "@/db/schema";
import {
  InventoryError,
  postDeptMaterialMovement,
  postWarehouseMovement,
} from "@/lib/inventory/ledger.service";
import { nextDocumentCode } from "@/lib/sequence";

describe("Phase 2 — Live PostgreSQL Dual-Ledger, Concurrency, Optimistic Lock & Constraints", () => {
  const createdProductIds: string[] = [];
  let adminId = "";
  let locationId = "";
  let rdDeptId = "";
  const runSuffix = crypto.randomBytes(4).toString("hex").toUpperCase();

  beforeAll(async () => {
    const [admin] = await db.select().from(users).where(eq(users.username, "admin")).limit(1);
    const [loc] = await db.select().from(locations).where(eq(locations.code, "HO_HCMC")).limit(1);
    const [rd] = await db.select().from(departments).where(eq(departments.code, "RD")).limit(1);
    if (!admin || !loc || !rd) {
      throw new Error("Missing dev seed rows (admin / HO_HCMC / RD). Run npm run db:seed:dev first.");
    }
    adminId = admin.id;
    locationId = loc.id;
    rdDeptId = rd.id;
  });

  afterAll(async () => {
    if (createdProductIds.length > 0) {
      await db
        .delete(deptMaterialLedger)
        .where(inArray(deptMaterialLedger.productId, createdProductIds));
      await db
        .delete(deptMaterialBalances)
        .where(inArray(deptMaterialBalances.productId, createdProductIds));
      await db
        .delete(warehouseStockLedger)
        .where(inArray(warehouseStockLedger.productId, createdProductIds));
      await db
        .delete(warehouseStockBalances)
        .where(inArray(warehouseStockBalances.productId, createdProductIds));
      await db.delete(products).where(inArray(products.id, createdProductIds));
    }
    await pool.end();
  });

  async function createTestProduct(opts: {
    sku: string;
    itemGroup: string;
    isStockTracked?: boolean;
    requiresLotSerial?: boolean;
  }) {
    const [p] = await db
      .insert(products)
      .values({
        sku: opts.sku,
        name: `Test ${opts.sku}`,
        nameUnaccent: `test ${opts.sku.toLowerCase()}`,
        itemGroup: opts.itemGroup,
        isStockTracked: opts.isStockTracked ?? true,
        requiresLotSerial: opts.requiresLotSerial ?? false,
        unit: "Cái",
        createdBy: adminId,
      })
      .returning();
    if (!p) throw new Error("Failed to insert test product");
    createdProductIds.push(p.id);
    return p;
  }

  it("rejects duplicate SKU with different casing (UPPER/TRIM unique constraint)", async () => {
    const sku = `NVL-UQ-${runSuffix}`;
    await createTestProduct({ sku, itemGroup: "NVL" });

    await expect(
      db.insert(products).values({
        sku: `  ${sku.toLowerCase()}  `,
        name: "Duplicate Case",
        nameUnaccent: "duplicate case",
        itemGroup: "NVL",
        createdBy: adminId,
      })
    ).rejects.toThrow();
  });

  it("enforces Dual-Ledger Golden Rule: Dept NVL consumption NEVER deducts Warehouse stock twice; return adds back", async () => {
    const p = await createTestProduct({ sku: `NVL-GOLD-${runSuffix}`, itemGroup: "NVL" });
    const refId = crypto.randomUUID();

    // 1. Inbound 100 into central warehouse
    await db.transaction(async (tx) => {
      const r = await postWarehouseMovement(tx, {
        productId: p.id,
        locationId,
        lotCode: "lot-a1",
        movementType: "IN_PO",
        qtyDelta: 100,
        refType: "TEST_PN",
        refId,
        actorId: adminId,
      });
      expect(r.balanceAfter).toBe(100);
    });

    // 2. Issue 50 from Warehouse to RD (case-insensitive lot 'LOT-A1')
    await db.transaction(async (tx) => {
      const wh = await postWarehouseMovement(tx, {
        productId: p.id,
        locationId,
        lotCode: "LOT-A1",
        movementType: "OUT_PR_DEPT",
        qtyDelta: -50,
        refType: "TEST_PG",
        refId,
        actorId: adminId,
      });
      expect(wh.balanceAfter).toBe(50);

      const dept = await postDeptMaterialMovement(tx, {
        departmentId: rdDeptId,
        productId: p.id,
        lotCode: "LOT-A1",
        movementType: "RECEIVE_FROM_PG",
        qtyDelta: 50,
        purpose: "RD",
        refType: "TEST_PG",
        refId,
        actorId: adminId,
      });
      expect(dept.balanceAfter).toBe(50);
    });

    // 3. RD consumes 35 -> RD becomes 15, Central Warehouse MUST stay 50!
    await db.transaction(async (tx) => {
      const dept = await postDeptMaterialMovement(tx, {
        departmentId: rdDeptId,
        productId: p.id,
        lotCode: "lot-a1",
        movementType: "CONSUME_USAGE",
        qtyDelta: -35,
        purpose: "RD",
        refType: "TEST_USAGE",
        refId,
        actorId: adminId,
      });
      expect(dept.balanceAfter).toBe(15);
    });

    const [whAfterConsume] = await db
      .select()
      .from(warehouseStockBalances)
      .where(and(eq(warehouseStockBalances.productId, p.id), eq(warehouseStockBalances.locationId, locationId)));
    expect(Number(whAfterConsume?.qtyOnHand)).toBe(50);

    // 4. RD returns 15 surplus -> Warehouse confirms -> RD becomes 0, Warehouse becomes 65!
    await db.transaction(async (tx) => {
      const dept = await postDeptMaterialMovement(tx, {
        departmentId: rdDeptId,
        productId: p.id,
        lotCode: "LOT-A1",
        movementType: "RETURN_TO_WAREHOUSE",
        qtyDelta: -15,
        purpose: "RETURN",
        refType: "TEST_PN_RET",
        refId,
        actorId: adminId,
      });
      expect(dept.balanceAfter).toBe(0);

      const wh = await postWarehouseMovement(tx, {
        productId: p.id,
        locationId,
        lotCode: "LOT-A1",
        movementType: "IN_DEPT_RETURN",
        qtyDelta: 15,
        refType: "TEST_PN_RET",
        refId,
        actorId: adminId,
      });
      expect(wh.balanceAfter).toBe(65);
    });
  });

  it("serializes concurrent outbound transactions via SELECT ... FOR UPDATE (prevents race condition & negative stock)", async () => {
    const p = await createTestProduct({ sku: `NVL-RACE-${runSuffix}`, itemGroup: "NVL" });
    const refId = crypto.randomUUID();

    await db.transaction(async (tx) => {
      await postWarehouseMovement(tx, {
        productId: p.id,
        locationId,
        lotCode: "RACE-01",
        movementType: "IN_PO",
        qtyDelta: 5,
        refType: "TEST_PN",
        refId,
        actorId: adminId,
      });
    });

    // Fire 2 parallel outbound transactions each trying to take 5 units (only 5 exist!)
    const results = await Promise.allSettled([
      db.transaction((tx) =>
        postWarehouseMovement(tx, {
          productId: p.id,
          locationId,
          lotCode: "RACE-01",
          movementType: "OUT_SO",
          qtyDelta: -5,
          refType: "TEST_PG_1",
          refId: crypto.randomUUID(),
          actorId: adminId,
        })
      ),
      db.transaction((tx) =>
        postWarehouseMovement(tx, {
          productId: p.id,
          locationId,
          lotCode: "RACE-01",
          movementType: "OUT_SO",
          qtyDelta: -5,
          refType: "TEST_PG_2",
          refId: crypto.randomUUID(),
          actorId: adminId,
        })
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(InventoryError);
  });

  it("blocks CB20 missing Lot/Serial when requiresLotSerial=true, and skips virtual stock for SERVICE items", async () => {
    const lotProd = await createTestProduct({
      sku: `FG-LOT-${runSuffix}`,
      itemGroup: "FINISHED_GOOD",
      requiresLotSerial: true,
    });
    await expect(
      db.transaction((tx) =>
        postWarehouseMovement(tx, {
          productId: lotProd.id,
          locationId,
          lotCode: "",
          serialNo: "",
          movementType: "IN_PRODUCTION",
          qtyDelta: 1,
          refType: "TEST_PN",
          refId: crypto.randomUUID(),
          actorId: adminId,
        })
      )
    ).rejects.toThrow(/CB20/);

    const svcProd = await createTestProduct({
      sku: `SVC-${runSuffix}`,
      itemGroup: "SERVICE",
      isStockTracked: false,
    });
    const res = await db.transaction((tx) =>
      postWarehouseMovement(tx, {
        productId: svcProd.id,
        locationId,
        movementType: "IN_PO",
        qtyDelta: 10,
        refType: "TEST_SVC",
        refId: crypto.randomUUID(),
        actorId: adminId,
      })
    );
    expect(res.skipped).toBe(true);
  });

  it("enforces Optimistic Locking (stale version fails to update) and atomic nextDocumentCode concurrency", async () => {
    const p = await createTestProduct({ sku: `NVL-VER-${runSuffix}`, itemGroup: "NVL" });

    // First update bumps version 1 -> 2
    const [u1] = await db
      .update(products)
      .set({ name: "Updated Once", version: sql`${products.version} + 1` })
      .where(and(eq(products.id, p.id), eq(products.version, 1)))
      .returning();
    expect(u1?.version).toBe(2);

    // Second stale update with version = 1 MUST match 0 rows (HTTP 409)
    const [u2] = await db
      .update(products)
      .set({ name: "Stale Overwrite", version: sql`${products.version} + 1` })
      .where(and(eq(products.id, p.id), eq(products.version, 1)))
      .returning();
    expect(u2).toBeUndefined();

    // 10 parallel atomic sequence allocations must all be unique
    const codes = await Promise.all(
      Array.from({ length: 10 }, () => db.transaction((tx) => nextDocumentCode(tx, "PN")))
    );
    expect(new Set(codes).size).toBe(10);
  });
});
