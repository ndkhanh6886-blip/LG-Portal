import { and, eq, sql } from "drizzle-orm";
import type { DbTransaction } from "@/db";
import {
  deptMaterialBalances,
  deptMaterialLedger,
  products,
  warehouseStockBalances,
  warehouseStockLedger,
} from "@/db/schema";
import { normalizeCode } from "@/lib/text";
import { DomainError } from "@/lib/http";

/** Inventory rule violation; a DomainError so withApi() maps it to the right HTTP status. */
export class InventoryError extends DomainError {
  constructor(message: string, code = "INVENTORY_ERROR", statusCode = 400) {
    super(message, code, statusCode);
    this.name = "InventoryError";
  }
}

export type WarehouseMovementType =
  | "IN_PO"
  | "IN_PRODUCTION"
  | "IN_DEMO"
  | "IN_DEPT_RETURN"
  | "IN_CUSTOMER_RMA"
  | "OUT_SO"
  | "OUT_PR_DEPT"
  | "ADJUST_INVENTORY"
  | "CANCEL_REVERSAL";

export interface WarehouseMovementInput {
  productId: string;
  locationId: string;
  lotCode?: string | null;
  serialNo?: string | null;
  expiryDate?: string | null;
  movementType: WarehouseMovementType;
  /** Positive for inbound, negative for outbound */
  qtyDelta: number;
  refType: string;
  refId: string;
  notes?: string | null;
  actorId: string;
}

/**
 * ACID Central Warehouse stock movement with SELECT ... FOR UPDATE row locking.
 * - Never uses GREATEST(0, ...) to mask shortages.
 * - Skips non-stock-tracked services (isStockTracked = false) so no virtual stock is ever created.
 * - Normalizes lot/serial codes with UPPER(TRIM(...)).
 */
export async function postWarehouseMovement(
  tx: DbTransaction,
  input: WarehouseMovementInput
): Promise<{ skipped: boolean; balanceAfter: number }> {
  if (!Number.isFinite(input.qtyDelta) || input.qtyDelta === 0) {
    throw new InventoryError("Số lượng biến động tồn kho phải khác 0.", "INVALID_QTY", 400);
  }

  const [product] = await tx
    .select({
      id: products.id,
      sku: products.sku,
      isStockTracked: products.isStockTracked,
      requiresLotSerial: products.requiresLotSerial,
    })
    .from(products)
    .where(eq(products.id, input.productId))
    .limit(1);

  if (!product) {
    throw new InventoryError("Không tìm thấy mã hàng hóa.", "PRODUCT_NOT_FOUND", 404);
  }

  // Services (installation, repair, calibration) do NOT generate virtual inventory.
  if (!product.isStockTracked) {
    return { skipped: true, balanceAfter: 0 };
  }

  const lotNorm = normalizeCode(input.lotCode);
  const serialNorm = normalizeCode(input.serialNo);

  if (product.requiresLotSerial && !lotNorm && !serialNorm) {
    throw new InventoryError(
      `CB20: Mã hàng ${product.sku} bắt buộc có Lot hoặc Serial khi nhập/xuất kho.`,
      "CB20_MISSING_LOT_SERIAL",
      400
    );
  }

  // Ensure balance row exists first (safe under concurrency via ON CONFLICT DO NOTHING)
  await tx.execute(sql`
    INSERT INTO warehouse_stock_balances (
      product_id, location_id, lot_code_norm, serial_no_norm, expiry_date, qty_on_hand, qty_reserved, version, updated_at
    )
    VALUES (
      ${input.productId}, ${input.locationId}, ${lotNorm}, ${serialNorm}, ${input.expiryDate ?? null}, 0, 0, 1, NOW()
    )
    ON CONFLICT (product_id, location_id, UPPER(TRIM(lot_code_norm)), UPPER(TRIM(serial_no_norm)))
    DO NOTHING
  `);

  // Lock the exact stock row FOR UPDATE to serialize concurrent movements
  const lockedRes = await tx.execute<{ id: string; qty_on_hand: string; qty_reserved: string }>(sql`
    SELECT id, qty_on_hand, qty_reserved
    FROM warehouse_stock_balances
    WHERE product_id = ${input.productId}
      AND location_id = ${input.locationId}
      AND UPPER(TRIM(lot_code_norm)) = ${lotNorm}
      AND UPPER(TRIM(serial_no_norm)) = ${serialNorm}
    FOR UPDATE
  `);

  const balRow = lockedRes.rows[0];
  if (!balRow) {
    throw new InventoryError("Không thể khóa bản ghi tồn kho.", "LOCK_FAILED", 500);
  }

  const currentQty = Number(balRow.qty_on_hand);
  const reservedQty = Number(balRow.qty_reserved);
  const nextQty = Number((currentQty + input.qtyDelta).toFixed(4));

  if (nextQty < 0) {
    throw new InventoryError(
      `Không đủ tồn kho cho mã ${product.sku}${lotNorm ? ` (Lot ${lotNorm})` : ""}: tồn hiện tại ${currentQty}, cần xuất ${Math.abs(input.qtyDelta)}.`,
      "INSUFFICIENT_STOCK",
      409
    );
  }

  if (nextQty < reservedQty) {
    throw new InventoryError(
      `Không thể xuất vượt tồn khả dụng của mã ${product.sku}: đang giữ chỗ ${reservedQty}, tồn sau xuất ${nextQty}.`,
      "EXCEEDS_AVAILABLE_STOCK",
      409
    );
  }

  await tx
    .update(warehouseStockBalances)
    .set({
      qtyOnHand: nextQty.toFixed(4),
      version: sql`${warehouseStockBalances.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(warehouseStockBalances.id, balRow.id));

  await tx.insert(warehouseStockLedger).values({
    productId: input.productId,
    locationId: input.locationId,
    lotCodeNorm: lotNorm,
    serialNoNorm: serialNorm,
    movementType: input.movementType,
    qtyDelta: input.qtyDelta.toFixed(4),
    balanceAfter: nextQty.toFixed(4),
    refType: input.refType,
    refId: input.refId,
    notes: input.notes ?? null,
    createdBy: input.actorId,
  });

  return { skipped: false, balanceAfter: nextQty };
}

export type DeptMaterialMovementType =
  | "RECEIVE_FROM_PG"
  | "CONSUME_USAGE"
  | "RETURN_TO_WAREHOUSE"
  | "STOCKTAKE_ADJUST"
  | "USAGE_ADJUST";

export interface DeptMaterialMovementInput {
  departmentId: string;
  productId: string;
  lotCode?: string | null;
  movementType: DeptMaterialMovementType;
  /** Positive for RECEIVE_FROM_PG, negative for CONSUME_USAGE / RETURN_TO_WAREHOUSE */
  qtyDelta: number;
  purpose: string;
  projectRef?: string | null;
  refType: string;
  refId: string;
  notes?: string | null;
  actorId: string;
}

/**
 * ACID Department NVL movement (Lắp ráp / RD / QC).
 * GOLDEN RULE: Recording CONSUME_USAGE here ONLY deducts dept_material_balances
 * and NEVER deducts warehouse_stock_balances a second time!
 */
export async function postDeptMaterialMovement(
  tx: DbTransaction,
  input: DeptMaterialMovementInput
): Promise<{ balanceAfter: number }> {
  if (!Number.isFinite(input.qtyDelta) || input.qtyDelta === 0) {
    throw new InventoryError("Số lượng NVL bộ phận phải khác 0.", "INVALID_QTY", 400);
  }

  const lotNorm = normalizeCode(input.lotCode);

  await tx.execute(sql`
    INSERT INTO dept_material_balances (
      department_id, product_id, lot_code_norm, qty_on_hand, version, updated_at
    )
    VALUES (${input.departmentId}, ${input.productId}, ${lotNorm}, 0, 1, NOW())
    ON CONFLICT (department_id, product_id, UPPER(TRIM(lot_code_norm)))
    DO NOTHING
  `);

  const lockedRes = await tx.execute<{ id: string; qty_on_hand: string }>(sql`
    SELECT id, qty_on_hand
    FROM dept_material_balances
    WHERE department_id = ${input.departmentId}
      AND product_id = ${input.productId}
      AND UPPER(TRIM(lot_code_norm)) = ${lotNorm}
    FOR UPDATE
  `);

  const balRow = lockedRes.rows[0];
  if (!balRow) {
    throw new InventoryError("Không thể khóa bản ghi tồn NVL bộ phận.", "LOCK_FAILED", 500);
  }

  const currentQty = Number(balRow.qty_on_hand);
  const nextQty = Number((currentQty + input.qtyDelta).toFixed(4));
  if (nextQty < 0) {
    throw new InventoryError(
      `Tồn NVL tại bộ phận không đủ: hiện có ${currentQty}, yêu cầu giảm ${Math.abs(input.qtyDelta)}.`,
      "INSUFFICIENT_DEPT_MATERIAL",
      409
    );
  }

  await tx
    .update(deptMaterialBalances)
    .set({
      qtyOnHand: nextQty.toFixed(4),
      version: sql`${deptMaterialBalances.version} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(deptMaterialBalances.id, balRow.id)));

  await tx.insert(deptMaterialLedger).values({
    departmentId: input.departmentId,
    productId: input.productId,
    lotCodeNorm: lotNorm,
    movementType: input.movementType,
    qtyDelta: input.qtyDelta.toFixed(4),
    balanceAfter: nextQty.toFixed(4),
    purpose: input.purpose,
    projectRef: input.projectRef ?? null,
    refType: input.refType,
    refId: input.refId,
    notes: input.notes ?? null,
    createdBy: input.actorId,
  });

  return { balanceAfter: nextQty };
}
