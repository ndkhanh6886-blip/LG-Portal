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
import { departments, locations, users } from "./core";

export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sku: varchar("sku", { length: 64 }).notNull(),
    name: text("name").notNull(),
    nameUnaccent: text("name_unaccent").notNull(),
    /** NVL | FINISHED_GOOD | OEM | DEMO | RD_EQUIPMENT | SERVICE */
    itemGroup: varchar("item_group", { length: 32 }).notNull(),
    /** False for repair/installation/calibration services so no virtual stock is created */
    isStockTracked: boolean("is_stock_tracked").notNull().default(true),
    requiresLotSerial: boolean("requires_lot_serial").notNull().default(false),
    unit: varchar("unit", { length: 32 }).notNull().default("Cái"),
    minStockQty: numeric("min_stock_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    defaultPrice: numeric("default_price", { precision: 18, scale: 2 }).notNull().default("0"),
    manufacturer: varchar("manufacturer", { length: 160 }),
    originCountry: varchar("origin_country", { length: 100 }),
    warrantyMonths: integer("warranty_months").notNull().default(12),
    specs: text("specs"),
    standardAccessories: text("standard_accessories"),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("products_sku_norm_uq").on(sql`UPPER(TRIM(${t.sku}))`),
    index("products_search_trgm_idx").using(
      "gin",
      sql`(${t.sku} || ' ' || ${t.name} || ' ' || ${t.nameUnaccent}) gin_trgm_ops`
    ),
    index("products_group_idx").on(t.itemGroup),
    check("products_min_stock_non_neg_chk", sql`${t.minStockQty} >= 0`),
    check("products_price_non_neg_chk", sql`${t.defaultPrice} >= 0`),
  ]
);

export const partners = pgTable(
  "partners",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** CUSTOMER | SUPPLIER | BOTH */
    partnerType: varchar("partner_type", { length: 16 }).notNull(),
    name: text("name").notNull(),
    nameUnaccent: text("name_unaccent").notNull(),
    taxCode: varchar("tax_code", { length: 32 }),
    address: text("address"),
    contactName: text("contact_name"),
    contactPhone: varchar("contact_phone", { length: 32 }),
    contactEmail: varchar("contact_email", { length: 255 }),
    paymentTermDays: integer("payment_term_days").notNull().default(30),
    assignedSalesId: uuid("assigned_sales_id").references(() => users.id, { onDelete: "restrict" }),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("partners_code_norm_uq").on(sql`UPPER(TRIM(${t.code}))`),
    index("partners_search_trgm_idx").using(
      "gin",
      sql`(${t.code} || ' ' || ${t.name} || ' ' || ${t.nameUnaccent} || ' ' || COALESCE(${t.taxCode}, '')) gin_trgm_ops`
    ),
    index("partners_type_idx").on(t.partnerType),
  ]
);

/**
 * Multiple contact persons per Customer / Supplier (1 Khách hàng / NCC có nhiều Người liên hệ).
 */
export const partnerContacts = pgTable(
  "partner_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    position: varchar("position", { length: 120 }),
    phone: varchar("phone", { length: 40 }),
    email: varchar("email", { length: 255 }),
    isPrimary: boolean("is_primary").notNull().default(false),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("partner_contacts_partner_idx").on(t.partnerId)]
);

/**
 * Approved materials / OEM goods / subcontracting items mapped to each Supplier (NCC).
 */
export const supplierProducts = pgTable(
  "supplier_products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    /** SUPPLY_NVL | SUBCONTRACT */
    supplyMode: varchar("supply_mode", { length: 24 }).notNull().default("SUPPLY_NVL"),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull().default("0"),
    leadTimeDays: integer("lead_time_days").notNull().default(7),
    moq: numeric("moq", { precision: 18, scale: 4 }).notNull().default("1"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("supplier_products_uq").on(t.supplierId, t.productId, t.supplyMode),
    index("supplier_products_supplier_idx").on(t.supplierId),
  ]
);

/**
 * Central Warehouse Stock Balances (Sổ tồn Kho tập trung).
 * Enforces non-negative stock at the database level (CHECK >= 0).
 */
export const warehouseStockBalances = pgTable(
  "warehouse_stock_balances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    serialNoNorm: varchar("serial_no_norm", { length: 80 }).notNull().default(""),
    expiryDate: date("expiry_date"),
    qtyOnHand: numeric("qty_on_hand", { precision: 18, scale: 4 }).notNull().default("0"),
    qtyReserved: numeric("qty_reserved", { precision: 18, scale: 4 }).notNull().default("0"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("wh_stock_bal_key_uq").on(
      t.productId,
      t.locationId,
      sql`UPPER(TRIM(${t.lotCodeNorm}))`,
      sql`UPPER(TRIM(${t.serialNoNorm}))`
    ),
    check("wh_stock_qty_on_hand_non_neg_chk", sql`${t.qtyOnHand} >= 0`),
    check("wh_stock_qty_reserved_non_neg_chk", sql`${t.qtyReserved} >= 0`),
    check("wh_stock_reserved_lte_on_hand_chk", sql`${t.qtyReserved} <= ${t.qtyOnHand}`),
  ]
);

/**
 * Immutable Central Warehouse Ledger (append-only).
 */
export const warehouseStockLedger = pgTable(
  "warehouse_stock_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    serialNoNorm: varchar("serial_no_norm", { length: 80 }).notNull().default(""),
    /** IN_PO | IN_PRODUCTION | IN_DEMO | IN_DEPT_RETURN | IN_CUSTOMER_RMA | OUT_SO | OUT_PR_DEPT | ADJUST_INVENTORY | CANCEL_REVERSAL */
    movementType: varchar("movement_type", { length: 32 }).notNull(),
    qtyDelta: numeric("qty_delta", { precision: 18, scale: 4 }).notNull(),
    balanceAfter: numeric("balance_after", { precision: 18, scale: 4 }).notNull(),
    refType: varchar("ref_type", { length: 32 }).notNull(),
    refId: uuid("ref_id").notNull(),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("wh_ledger_product_idx").on(t.productId, t.createdAt),
    index("wh_ledger_ref_idx").on(t.refType, t.refId),
    check("wh_ledger_balance_non_neg_chk", sql`${t.balanceAfter} >= 0`),
  ]
);

/**
 * Department-held NVL Balances (Lắp ráp / RD / QC).
 * Strictly separated from Central Warehouse stock; consuming here NEVER deducts warehouse stock again.
 */
export const deptMaterialBalances = pgTable(
  "dept_material_balances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    qtyOnHand: numeric("qty_on_hand", { precision: 18, scale: 4 }).notNull().default("0"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dept_mat_bal_key_uq").on(
      t.departmentId,
      t.productId,
      sql`UPPER(TRIM(${t.lotCodeNorm}))`
    ),
    check("dept_mat_qty_non_neg_chk", sql`${t.qtyOnHand} >= 0`),
  ]
);

export const deptMaterialLedger = pgTable(
  "dept_material_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    /** RECEIVE_FROM_PG | CONSUME_USAGE | RETURN_TO_WAREHOUSE | STOCKTAKE_ADJUST */
    movementType: varchar("movement_type", { length: 32 }).notNull(),
    qtyDelta: numeric("qty_delta", { precision: 18, scale: 4 }).notNull(),
    balanceAfter: numeric("balance_after", { precision: 18, scale: 4 }).notNull(),
    purpose: varchar("purpose", { length: 32 }).notNull(),
    projectRef: text("project_ref"),
    refType: varchar("ref_type", { length: 32 }).notNull(),
    refId: uuid("ref_id").notNull(),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dept_mat_ledger_dept_idx").on(t.departmentId, t.productId, t.createdAt),
    check("dept_mat_ledger_bal_non_neg_chk", sql`${t.balanceAfter} >= 0`),
  ]
);

export const deptMonthlyStocktakes = pgTable(
  "dept_monthly_stocktakes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    periodYyyymm: varchar("period_yyyymm", { length: 6 }).notNull(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    /** OPEN | DISCREPANCY | COMPLETED */
    status: varchar("status", { length: 24 }).notNull().default("OPEN"),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "restrict" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** Manager's decision on a discrepancy: ADJUST (ghi điều chỉnh sổ) | RECOUNT (kiểm lại) */
    resolutionDecision: varchar("resolution_decision", { length: 16 }),
    resolutionNote: text("resolution_note"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dept_stocktake_period_dept_uq").on(t.periodYyyymm, t.departmentId),
    check("dept_stocktake_status_chk", sql`${t.status} IN ('OPEN', 'DISCREPANCY', 'COMPLETED')`),
    check("dept_stocktake_period_chk", sql`${t.periodYyyymm} ~ '^[0-9]{4}(0[1-9]|1[0-2])$'`),
    check(
      "dept_stocktake_decision_chk",
      sql`${t.resolutionDecision} IS NULL OR ${t.resolutionDecision} IN ('ADJUST', 'RECOUNT')`
    ),
  ]
);

export const deptMonthlyStocktakeItems = pgTable("dept_monthly_stocktake_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  stocktakeId: uuid("stocktake_id")
    .notNull()
    .references(() => deptMonthlyStocktakes.id, { onDelete: "cascade" }),
  productId: uuid("product_id")
    .notNull()
    .references(() => products.id, { onDelete: "restrict" }),
  openingQty: numeric("opening_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  receivedQty: numeric("received_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  usedQty: numeric("used_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  returnedQty: numeric("returned_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  bookQty: numeric("book_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  actualQty: numeric("actual_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  varianceQty: numeric("variance_qty", { precision: 18, scale: 4 }).notNull().default("0"),
  explanation: text("explanation"),
  /** PENDING | MATCHED | VARIANCE | ADJUSTED */
  resolutionStatus: varchar("resolution_status", { length: 24 }).notNull().default("PENDING"),
}, (t) => [
  uniqueIndex("dept_stocktake_item_product_uq").on(t.stocktakeId, t.productId),
  check("dept_stocktake_item_actual_non_neg_chk", sql`${t.actualQty} >= 0`),
  check(
    "dept_stocktake_item_resolution_chk",
    sql`${t.resolutionStatus} IN ('PENDING', 'MATCHED', 'VARIANCE', 'ADJUSTED')`
  ),
]);
