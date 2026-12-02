import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  numeric,
  date,
  timestamp,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { locations, users } from "./core";
import { partners, products } from "./catalog-inventory";
import { productionOrders } from "./production-qc-rd";

/**
 * Bill of Materials (BOM) header per manufactured/subcontracted parent product.
 */
export const productBoms = pgTable(
  "product_boms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    bomVersion: varchar("bom_version", { length: 24 }).notNull().default("V1"),
    isActive: boolean("is_active").notNull().default(true),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_boms_active_prod_uq").on(t.productId).where(sql`${t.isActive} = true`)]
);

/**
 * BOM component lines with supply source classification:
 * - PURCHASE: buy directly via PO
 * - IN_HOUSE: manufacture internally
 * - SUBCONTRACT: send raw materials/blanks to external machining/PCBA vendor
 */
export const productBomItems = pgTable(
  "product_bom_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bomId: uuid("bom_id")
      .notNull()
      .references(() => productBoms.id, { onDelete: "cascade" }),
    componentProductId: uuid("component_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    qtyPerUnit: numeric("qty_per_unit", { precision: 18, scale: 4 }).notNull(),
    scrapRatePct: numeric("scrap_rate_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    /** PURCHASE | IN_HOUSE | SUBCONTRACT */
    supplySource: varchar("supply_source", { length: 24 }).notNull().default("PURCHASE"),
    defaultSubcontractorId: uuid("default_subcontractor_id").references(() => partners.id, {
      onDelete: "restrict",
    }),
    unitProcessingFee: numeric("unit_processing_fee", { precision: 18, scale: 2 })
      .notNull()
      .default("0"),
    notes: text("notes"),
  },
  (t) => [
    uniqueIndex("product_bom_items_comp_uq").on(t.bomId, t.componentProductId),
    check("bom_item_qty_pos_chk", sql`${t.qtyPerUnit} > 0`),
    check("bom_item_scrap_non_neg_chk", sql`${t.scrapRatePct} >= 0`),
    check("bom_item_fee_non_neg_chk", sql`${t.unitProcessingFee} >= 0`),
  ]
);

/**
 * Subcontracting / Outsourced Machining Orders (Lệnh Gia công ngoài - LGC).
 */
export const subcontractOrders = pgTable(
  "subcontract_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    productionOrderId: uuid("production_order_id").references(() => productionOrders.id, {
      onDelete: "restrict",
    }),
    subcontractorId: uuid("subcontractor_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "restrict" }),
    outputProductId: uuid("output_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    plannedOutputQty: numeric("planned_output_qty", { precision: 18, scale: 4 }).notNull(),
    receivedOutputQty: numeric("received_output_qty", { precision: 18, scale: 4 })
      .notNull()
      .default("0"),
    /** Processing fee per output unit (excludes value of company-supplied raw materials) */
    unitProcessingFee: numeric("unit_processing_fee", { precision: 18, scale: 2 })
      .notNull()
      .default("0"),
    dueDate: date("due_date"),
    /** DRAFT | APPROVED | MATERIAL_SENT | PARTIAL_RECEIVED | COMPLETED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("DRAFT"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("subcontract_orders_code_uq").on(t.code),
    index("subcontract_orders_vendor_idx").on(t.subcontractorId, t.status),
    check("subcontract_planned_pos_chk", sql`${t.plannedOutputQty} > 0`),
    check("subcontract_recv_non_neg_chk", sql`${t.receivedOutputQty} >= 0`),
    check("subcontract_recv_lte_planned_chk", sql`${t.receivedOutputQty} <= ${t.plannedOutputQty}`),
    check("subcontract_status_chk", sql`${t.status} IN ('DRAFT', 'APPROVED', 'MATERIAL_SENT', 'PARTIAL_RECEIVED', 'COMPLETED', 'CANCELED')`),
    check("subcontract_fee_non_neg_chk", sql`${t.unitProcessingFee} >= 0`),
  ]
);

export const subcontractOrderMaterials = pgTable(
  "subcontract_order_materials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    subcontractOrderId: uuid("subcontract_order_id")
      .notNull()
      .references(() => subcontractOrders.id, { onDelete: "cascade" }),
    materialProductId: uuid("material_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    plannedQty: numeric("planned_qty", { precision: 18, scale: 4 }).notNull(),
    sentQty: numeric("sent_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    consumedQty: numeric("consumed_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    scrapQty: numeric("scrap_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  },
  (t) => [check("subcontract_mat_planned_pos_chk", sql`${t.plannedQty} > 0`)]
);

/**
 * Separate ledger tracking company-owned materials currently held at external subcontractors.
 * Never mixed into Central Warehouse ATP and never falsely treated as consumed upon dispatch.
 */
export const subcontractorStockBalances = pgTable(
  "subcontractor_stock_balances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    subcontractorId: uuid("subcontractor_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    qtyHeld: numeric("qty_held", { precision: 18, scale: 4 }).notNull().default("0"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("subcon_bal_key_uq").on(
      t.subcontractorId,
      t.productId,
      sql`UPPER(TRIM(${t.lotCodeNorm}))`
    ),
    check("subcon_bal_non_neg_chk", sql`${t.qtyHeld} >= 0`),
  ]
);

export const subcontractorStockLedger = pgTable(
  "subcontractor_stock_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    subcontractorId: uuid("subcontractor_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    /** SEND_TO_SUBCONTRACTOR | CONSUME_ON_RECEIPT | SCRAP_LOSS | RETURN_UNUSED */
    movementType: varchar("movement_type", { length: 32 }).notNull(),
    qtyDelta: numeric("qty_delta", { precision: 18, scale: 4 }).notNull(),
    balanceAfter: numeric("balance_after", { precision: 18, scale: 4 }).notNull(),
    subcontractOrderId: uuid("subcontract_order_id")
      .notNull()
      .references(() => subcontractOrders.id, { onDelete: "restrict" }),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("subcon_ledger_vendor_idx").on(t.subcontractorId, t.productId, t.createdAt),
    check("subcon_ledger_bal_non_neg_chk", sql`${t.balanceAfter} >= 0`),
  ]
);
