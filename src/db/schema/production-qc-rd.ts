import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  numeric,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { locations, users } from "./core";
import { products } from "./catalog-inventory";
import { salesOrders } from "./commerce-warehouse";

export const productionOrders = pgTable(
  "production_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "restrict" }),
    /** COMMERCIAL | DEMO */
    orderKind: varchar("order_kind", { length: 16 }).notNull().default("COMMERCIAL"),
    plannedQty: numeric("planned_qty", { precision: 18, scale: 4 }).notNull(),
    stockedQty: numeric("stocked_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    autoLotCode: varchar("auto_lot_code", { length: 80 }).notNull(),
    dueDate: date("due_date"),
    /** DRAFT | APPROVED | MECHANICAL | ELECTRICAL | ASSEMBLED | IN_QC | PARTIAL_STOCKED | COMPLETED | CANCELED */
    stageStatus: varchar("stage_status", { length: 24 }).notNull().default("DRAFT"),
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
    uniqueIndex("production_orders_code_uq").on(t.code),
    uniqueIndex("production_orders_lot_uq").on(sql`UPPER(TRIM(${t.autoLotCode}))`),
    check("prod_order_planned_pos_chk", sql`${t.plannedQty} > 0`),
    check("prod_order_stocked_non_neg_chk", sql`${t.stockedQty} >= 0`),
  ]
);

export const qcRecords = pgTable(
  "qc_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    productionOrderId: uuid("production_order_id")
      .notNull()
      .references(() => productionOrders.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCode: varchar("lot_code", { length: 80 }).notNull(),
    serialList: jsonb("serial_list").$type<string[]>().notNull().default([]),
    /** PENDING | PASS | FAIL */
    hwStatus: varchar("hw_status", { length: 16 }).notNull().default("PENDING"),
    swStatus: varchar("sw_status", { length: 16 }).notNull().default("PENDING"),
    perfStatus: varchar("perf_status", { length: 16 }).notNull().default("PENDING"),
    inspectedQty: numeric("inspected_qty", { precision: 18, scale: 4 }).notNull(),
    passedQty: numeric("passed_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    failedQty: numeric("failed_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    /** PENDING | PASSED | FAILED */
    overallResult: varchar("overall_result", { length: 16 }).notNull().default("PENDING"),
    inspectedBy: uuid("inspected_by").references(() => users.id, { onDelete: "restrict" }),
    inspectedAt: timestamp("inspected_at", { withTimezone: true }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("qc_records_code_uq").on(t.code),
    check("qc_inspected_pos_chk", sql`${t.inspectedQty} > 0`),
    check("qc_passed_non_neg_chk", sql`${t.passedQty} >= 0`),
    check("qc_failed_non_neg_chk", sql`${t.failedQty} >= 0`),
    check("qc_sum_lte_inspected_chk", sql`${t.passedQty} + ${t.failedQty} <= ${t.inspectedQty}`),
  ]
);

/**
 * Mandatory QC inspection BEFORE Customer Return (RMA) can be stocked into Warehouse.
 * Only passedForRestockQty is allowed to create a CUSTOMER_RMA Goods Receipt (PN).
 */
export const rmaQcInspections = pgTable(
  "rma_qc_inspections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    salesOrderId: uuid("sales_order_id")
      .notNull()
      .references(() => salesOrders.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    serialNoNorm: varchar("serial_no_norm", { length: 80 }).notNull().default(""),
    returnedQty: numeric("returned_qty", { precision: 18, scale: 4 }).notNull(),
    passedForRestockQty: numeric("passed_for_restock_qty", { precision: 18, scale: 4 })
      .notNull()
      .default("0"),
    repairQty: numeric("repair_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    scrapQty: numeric("scrap_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    /** PENDING | RESTOCK_APPROVED | SEND_TO_REPAIR | SCRAP_QUARANTINE */
    decision: varchar("decision", { length: 24 }).notNull().default("PENDING"),
    inspectedBy: uuid("inspected_by").references(() => users.id, { onDelete: "restrict" }),
    inspectedAt: timestamp("inspected_at", { withTimezone: true }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rma_qc_code_uq").on(t.code),
    check("rma_qc_ret_pos_chk", sql`${t.returnedQty} > 0`),
    check(
      "rma_qc_split_lte_ret_chk",
      sql`${t.passedForRestockQty} + ${t.repairQty} + ${t.scrapQty} <= ${t.returnedQty}`
    ),
  ]
);

export const rdProjects = pgTable(
  "rd_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    title: text("title").notNull(),
    currentStep: integer("current_step").notNull().default(1),
    /** PROPOSED | FEASIBILITY | PLANNING | APPROVED | RESEARCHING | THEORY_REPORT | NVL_REQUEST | EXPERIMENTING | EXP_REPORT | COMPLETED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("PROPOSED"),
    leadUserId: uuid("lead_user_id").references(() => users.id, { onDelete: "restrict" }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rd_projects_code_uq").on(t.code),
    check("rd_proj_step_chk", sql`${t.currentStep} >= 1 AND ${t.currentStep} <= 10`),
  ]
);

export const rdProjectSteps = pgTable(
  "rd_project_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rdProjectId: uuid("rd_project_id")
      .notNull()
      .references(() => rdProjects.id, { onDelete: "cascade" }),
    stepNo: integer("step_no").notNull(),
    stepName: text("step_name").notNull(),
    ownerRole: varchar("owner_role", { length: 32 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("PENDING"),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "restrict" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    summary: text("summary"),
  },
  (t) => [
    uniqueIndex("rd_proj_step_uq").on(t.rdProjectId, t.stepNo),
    index("rd_proj_steps_proj_idx").on(t.rdProjectId),
  ]
);
