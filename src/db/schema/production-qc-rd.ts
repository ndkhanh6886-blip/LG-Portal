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
    serialNumbers: jsonb("serial_numbers").$type<string[]>().notNull().default([]),
    rejectionReason: text("rejection_reason"),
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
    check("prod_order_stocked_lte_planned_chk", sql`${t.stockedQty} <= ${t.plannedQty}`),
    check("prod_order_stage_status_chk", sql`${t.stageStatus} IN ('DRAFT', 'APPROVED', 'MECHANICAL', 'ELECTRICAL', 'ASSEMBLED', 'IN_QC', 'PARTIAL_STOCKED', 'COMPLETED', 'CANCELED')`),
  ]
);

/**
 * ISO 13485 Device History Record (DHR) — per-stage assembly log, component lot traceability,
 * technician sign-off, and rework history for each Production Order (LSX).
 */
export const productionOrderStageLogs = pgTable(
  "production_order_stage_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productionOrderId: uuid("production_order_id")
      .notNull()
      .references(() => productionOrders.id, { onDelete: "cascade" }),
    /** MECHANICAL | ELECTRICAL | ASSEMBLED | IN_QC */
    stageCode: varchar("stage_code", { length: 24 }).notNull(),
    /** PENDING | DONE | REWORK */
    status: varchar("status", { length: 24 }).notNull().default("PENDING"),
    technicianName: varchar("technician_name", { length: 160 }),
    componentLotTrace: text("component_lot_trace"),
    checklistNotes: text("checklist_notes"),
    reworkReason: text("rework_reason"),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "restrict" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("prod_order_stage_log_uq").on(t.productionOrderId, t.stageCode),
    index("prod_order_stage_log_lsx_idx").on(t.productionOrderId),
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
    index("qc_records_lsx_idx").on(t.productionOrderId),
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
    targetProductId: uuid("target_product_id").references(() => products.id, { onDelete: "restrict" }),
    currentStep: integer("current_step").notNull().default(1),
    /** PROPOSED | FEASIBILITY | PLANNING | APPROVED | RESEARCHING | THEORY_REPORT | NVL_REQUEST | EXPERIMENTING | EXP_REPORT | COMPLETED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("PROPOSED"),
    /** NOT_READY | READY_FOR_TRANSFER | TRANSFERRED */
    transferStatus: varchar("transfer_status", { length: 24 }).notNull().default("NOT_READY"),
    transferChecklistJson: jsonb("transfer_checklist_json")
      .$type<{
        bomFinalized?: boolean;
        sopAssemblyReady?: boolean;
        qcSpecReady?: boolean;
        legalDossierReady?: boolean;
        salesAppReady?: boolean;
      }>()
      .notNull()
      .default({}),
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
    /** PENDING | APPROVED | REVISION_REQUIRED */
    reviewDecision: varchar("review_decision", { length: 24 }).notNull().default("PENDING"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "restrict" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    summary: text("summary"),
  },
  (t) => [
    uniqueIndex("rd_proj_step_uq").on(t.rdProjectId, t.stepNo),
    index("rd_proj_steps_proj_idx").on(t.rdProjectId),
  ]
);

/**
 * Official Device Certificates (CO - Certificate of Origin & CQ - Certificate of Quality)
 * issued strictly from PASSED QC records with full Lot/Serial traceability.
 */
export const deviceCertificates = pgTable(
  "device_certificates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** CQ | CO */
    certType: varchar("cert_type", { length: 8 }).notNull(),
    qcRecordId: uuid("qc_record_id")
      .notNull()
      .references(() => qcRecords.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCode: varchar("lot_code", { length: 80 }).notNull(),
    serialNo: varchar("serial_no", { length: 80 }).notNull().default(""),
    manufactureDate: date("manufacture_date").notNull(),
    originCountry: varchar("origin_country", { length: 64 }).notNull().default("Vietnam"),
    standardApplied: text("standard_applied")
      .notNull()
      .default("ISO 13485:2016 / TCCS Loc Giang Science"),
    /** ISSUED | REVOKED */
    status: varchar("status", { length: 16 }).notNull().default("ISSUED"),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    uniqueIndex("device_certs_code_uq").on(t.code),
    index("device_certs_qc_idx").on(t.qcRecordId),
  ]
);

/**
 * Device-Specific QC Inspection Protocols (Tiêu chuẩn & phương pháp kiểm định riêng cho từng model thiết bị).
 */
export const qcTestProtocols = pgTable(
  "qc_test_protocols",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    protocolCode: varchar("protocol_code", { length: 64 }).notNull(),
    protocolVersion: varchar("protocol_version", { length: 24 }).notNull().default("V1.0"),
    title: text("title").notNull(),
    standardRef: text("standard_ref").notNull().default("ISO 13485 / IEC 61010-1"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("qc_protocols_active_prod_uq").on(t.productId).where(sql`${t.isActive} = true`),
  ]
);

export const qcProtocolParameters = pgTable(
  "qc_protocol_parameters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    protocolId: uuid("protocol_id")
      .notNull()
      .references(() => qcTestProtocols.id, { onDelete: "cascade" }),
    seqNo: integer("seq_no").notNull(),
    /** HARDWARE | SOFTWARE | PERFORMANCE */
    stageGroup: varchar("stage_group", { length: 16 }).notNull(),
    parameterName: text("parameter_name").notNull(),
    testMethod: text("test_method").notNull(),
    /** NUMERIC_RANGE | PASS_FAIL */
    evalType: varchar("eval_type", { length: 16 }).notNull().default("NUMERIC_RANGE"),
    minValue: numeric("min_value", { precision: 18, scale: 4 }),
    maxValue: numeric("max_value", { precision: 18, scale: 4 }),
    unit: varchar("unit", { length: 32 }).default(""),
    isCritical: boolean("is_critical").notNull().default(true),
  },
  (t) => [index("qc_proto_params_proto_idx").on(t.protocolId, t.seqNo)]
);

/**
 * Actual measured values recorded per QC inspection — auto-graded by Server against protocol thresholds.
 */
export const qcRecordMeasurements = pgTable(
  "qc_record_measurements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    qcRecordId: uuid("qc_record_id")
      .notNull()
      .references(() => qcRecords.id, { onDelete: "cascade" }),
    parameterId: uuid("parameter_id").references(() => qcProtocolParameters.id, {
      onDelete: "restrict",
    }),
    stageGroup: varchar("stage_group", { length: 16 }).notNull(),
    parameterName: text("parameter_name").notNull(),
    specDisplay: text("spec_display").notNull(),
    measuredValue: text("measured_value").notNull(),
    /** PASS | FAIL */
    result: varchar("result", { length: 8 }).notNull(),
    isCritical: boolean("is_critical").notNull().default(true),
    notes: text("notes"),
  },
  (t) => [index("qc_meas_record_idx").on(t.qcRecordId)]
);
