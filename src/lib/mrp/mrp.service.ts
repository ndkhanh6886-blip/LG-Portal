import { and, eq, inArray, sql } from "drizzle-orm";
import { db, type DbTransaction } from "@/db";
import {
  partners,
  productBomItems,
  productBoms,
  productionOrders,
  products,
  purchaseOrderItems,
  purchaseOrders,
  subcontractorStockBalances,
  subcontractorStockLedger,
  warehouseStockBalances,
} from "@/db/schema";
import { InventoryError } from "@/lib/inventory/ledger.service";
import { normalizeCode } from "@/lib/text";

export interface MrpRequirementRow {
  componentProductId: string;
  sku: string;
  productName: string;
  unit: string;
  supplySource: string;
  defaultSubcontractorId: string | null;
  defaultSubcontractorName: string | null;
  unitProcessingFee: number;
  qtyPerUnit: number;
  scrapRatePct: number;
  requiredQty: number;
  warehouseAtp: number;
  incomingPoQty: number;
  shortageQty: number;
  recommendedAction: "ISSUE_FROM_WAREHOUSE" | "PURCHASE_SHORTAGE" | "SUBCONTRACT_OUT";
}

/**
 * DFS Cycle Detector: blocks self-referencing or circular BOMs (lesson from ABT commit 9908c73f).
 */
export async function validateNoBomCycle(
  parentProductId: string,
  componentProductIds: string[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  for (const cid of componentProductIds) {
    if (cid === parentProductId) {
      return {
        ok: false,
        error: "BOM không hợp lệ: sản phẩm không thể tự làm linh kiện của chính nó (self-reference).",
      };
    }
  }

  // Load all active BOM edges (parent -> child)
  const allBoms = await db
    .select({
      parentId: productBoms.productId,
      childId: productBomItems.componentProductId,
    })
    .from(productBoms)
    .innerJoin(productBomItems, eq(productBoms.id, productBomItems.bomId))
    .where(eq(productBoms.isActive, true));

  const adj = new Map<string, Set<string>>();
  for (const e of allBoms) {
    if (e.parentId === parentProductId) continue; // replaced by new components
    const s = adj.get(e.parentId) ?? new Set<string>();
    s.add(e.childId);
    adj.set(e.parentId, s);
  }
  adj.set(parentProductId, new Set(componentProductIds));

  // DFS starting from each new component to ensure none can reach parentProductId
  for (const start of componentProductIds) {
    const visited = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === parentProductId) {
        return {
          ok: false,
          error: "Phát hiện vòng lặp BOM (circular BOM reference). Đã chặn lưu để tránh treo MRP.",
        };
      }
      if (visited.has(curr)) continue;
      visited.add(curr);
      const nexts = adj.get(curr);
      if (nexts) {
        for (const n of nexts) stack.push(n);
      }
    }
  }

  return { ok: true };
}

/**
 * Computes live MRP requirements for a Production Order (LSX):
 * - Required = plannedQty * qtyPerUnit * (1 + scrapRatePct/100)
 * - Warehouse ATP = SUM(qty_on_hand - qty_reserved)
 * - Incoming PO = SUM(quantity - received_qty) on ORDERED / PARTIAL_RECEIVED POs
 * - Shortage = max(0, Required - (ATP + Incoming PO))
 */
export async function computeMrpForProductionOrder(lsxId: string): Promise<{
  lsx: { id: string; code: string; productId: string; sku: string; productName: string; plannedQty: number };
  requirements: MrpRequirementRow[];
}> {
  const [lsx] = await db
    .select({
      id: productionOrders.id,
      code: productionOrders.code,
      productId: productionOrders.productId,
      sku: products.sku,
      productName: products.name,
      plannedQty: productionOrders.plannedQty,
    })
    .from(productionOrders)
    .innerJoin(products, eq(productionOrders.productId, products.id))
    .where(eq(productionOrders.id, lsxId))
    .limit(1);

  if (!lsx) {
    throw new InventoryError("Không tìm thấy Lệnh sản xuất (LSX).", "LSX_NOT_FOUND", 404);
  }

  const [bom] = await db
    .select()
    .from(productBoms)
    .where(and(eq(productBoms.productId, lsx.productId), eq(productBoms.isActive, true)))
    .limit(1);

  if (!bom) {
    return {
      lsx: { ...lsx, plannedQty: Number(lsx.plannedQty) },
      requirements: [],
    };
  }

  const bomLines = await db
    .select({
      componentProductId: productBomItems.componentProductId,
      sku: products.sku,
      productName: products.name,
      unit: products.unit,
      qtyPerUnit: productBomItems.qtyPerUnit,
      scrapRatePct: productBomItems.scrapRatePct,
      supplySource: productBomItems.supplySource,
      defaultSubcontractorId: productBomItems.defaultSubcontractorId,
      defaultSubcontractorName: partners.name,
      unitProcessingFee: productBomItems.unitProcessingFee,
    })
    .from(productBomItems)
    .innerJoin(products, eq(productBomItems.componentProductId, products.id))
    .leftJoin(partners, eq(productBomItems.defaultSubcontractorId, partners.id))
    .where(eq(productBomItems.bomId, bom.id));

  if (bomLines.length === 0) {
    return {
      lsx: { ...lsx, plannedQty: Number(lsx.plannedQty) },
      requirements: [],
    };
  }

  const compIds = bomLines.map((l) => l.componentProductId);

  const [atpRows, poRows] = await Promise.all([
    db
      .select({
        productId: warehouseStockBalances.productId,
        atp: sql<string>`COALESCE(SUM(${warehouseStockBalances.qtyOnHand} - ${warehouseStockBalances.qtyReserved}), 0)`,
      })
      .from(warehouseStockBalances)
      .where(inArray(warehouseStockBalances.productId, compIds))
      .groupBy(warehouseStockBalances.productId),
    db
      .select({
        productId: purchaseOrderItems.productId,
        incoming: sql<string>`COALESCE(SUM(GREATEST(${purchaseOrderItems.quantity} - ${purchaseOrderItems.receivedQty}, 0)), 0)`,
      })
      .from(purchaseOrderItems)
      .innerJoin(purchaseOrders, eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id))
      .where(
        and(
          inArray(purchaseOrderItems.productId, compIds),
          inArray(purchaseOrders.status, ["ORDERED", "PARTIAL_RECEIVED"])
        )
      )
      .groupBy(purchaseOrderItems.productId),
  ]);

  const atpMap = new Map(atpRows.map((r) => [r.productId, Number(r.atp)]));
  const poMap = new Map(poRows.map((r) => [r.productId, Number(r.incoming)]));

  const plannedQty = Number(lsx.plannedQty);
  const requirements: MrpRequirementRow[] = bomLines.map((line) => {
    const qpu = Number(line.qtyPerUnit);
    const scrap = Number(line.scrapRatePct);
    const requiredQty = Number((plannedQty * qpu * (1 + scrap / 100)).toFixed(4));
    const warehouseAtp = Number((atpMap.get(line.componentProductId) ?? 0).toFixed(4));
    const incomingPoQty = Number((poMap.get(line.componentProductId) ?? 0).toFixed(4));
    const shortageQty = Number(Math.max(0, requiredQty - (warehouseAtp + incomingPoQty)).toFixed(4));

    let recommendedAction: MrpRequirementRow["recommendedAction"] = "ISSUE_FROM_WAREHOUSE";
    if (line.supplySource === "SUBCONTRACT" && shortageQty > 0) {
      recommendedAction = "SUBCONTRACT_OUT";
    } else if (shortageQty > 0) {
      recommendedAction = "PURCHASE_SHORTAGE";
    }

    return {
      componentProductId: line.componentProductId,
      sku: line.sku,
      productName: line.productName,
      unit: line.unit,
      supplySource: line.supplySource,
      defaultSubcontractorId: line.defaultSubcontractorId,
      defaultSubcontractorName: line.defaultSubcontractorName,
      unitProcessingFee: Number(line.unitProcessingFee),
      qtyPerUnit: qpu,
      scrapRatePct: scrap,
      requiredQty,
      warehouseAtp,
      incomingPoQty,
      shortageQty,
      recommendedAction,
    };
  });

  return {
    lsx: { ...lsx, plannedQty },
    requirements,
  };
}

/**
 * ACID Subcontractor Material Ledger (tracks company-owned raw materials held at external vendors).
 */
export async function postSubcontractorMaterialMovement(
  tx: DbTransaction,
  input: {
    subcontractorId: string;
    productId: string;
    lotCode?: string | null;
    movementType: "SEND_TO_SUBCONTRACTOR" | "CONSUME_ON_RECEIPT" | "SCRAP_LOSS" | "RETURN_UNUSED";
    qtyDelta: number;
    subcontractOrderId: string;
    notes?: string | null;
    actorId: string;
  }
): Promise<{ balanceAfter: number }> {
  const lotNorm = normalizeCode(input.lotCode);

  await tx.execute(sql`
    INSERT INTO subcontractor_stock_balances (
      subcontractor_id, product_id, lot_code_norm, qty_held, version, updated_at
    )
    VALUES (${input.subcontractorId}, ${input.productId}, ${lotNorm}, 0, 1, NOW())
    ON CONFLICT (subcontractor_id, product_id, UPPER(TRIM(lot_code_norm)))
    DO NOTHING
  `);

  const lockedRes = await tx.execute<{ id: string; qty_held: string }>(sql`
    SELECT id, qty_held
    FROM subcontractor_stock_balances
    WHERE subcontractor_id = ${input.subcontractorId}
      AND product_id = ${input.productId}
      AND UPPER(TRIM(lot_code_norm)) = ${lotNorm}
    FOR UPDATE
  `);

  const row = lockedRes.rows[0];
  if (!row) {
    throw new InventoryError("Không thể khóa sổ tồn gửi gia công.", "LOCK_FAILED", 500);
  }

  const nextQty = Number((Number(row.qty_held) + input.qtyDelta).toFixed(4));
  if (nextQty < 0) {
    throw new InventoryError(
      `Tồn phôi đang gửi tại xưởng gia công không đủ (hiện giữ ${Number(row.qty_held)}, cần trừ ${Math.abs(input.qtyDelta)}).`,
      "INSUFFICIENT_SUBCONTRACTOR_STOCK",
      409
    );
  }

  await tx
    .update(subcontractorStockBalances)
    .set({
      qtyHeld: nextQty.toFixed(4),
      version: sql`${subcontractorStockBalances.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(subcontractorStockBalances.id, row.id));

  await tx.insert(subcontractorStockLedger).values({
    subcontractorId: input.subcontractorId,
    productId: input.productId,
    lotCodeNorm: lotNorm,
    movementType: input.movementType,
    qtyDelta: input.qtyDelta.toFixed(4),
    balanceAfter: nextQty.toFixed(4),
    subcontractOrderId: input.subcontractOrderId,
    notes: input.notes ?? null,
    createdBy: input.actorId,
  });

  return { balanceAfter: nextQty };
}
