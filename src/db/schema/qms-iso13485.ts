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
import { departments, users } from "./core";
import { partners, products } from "./catalog-inventory";
import { goodsReceipts, purchaseOrders } from "./commerce-warehouse";

/**
 * ISO 13485 Clause 7.6 — Control of Monitoring & Measuring Equipment (Hiệu chuẩn Thiết bị đo).
 */
export const calibrationInstruments = pgTable(
  "calibration_instruments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    name: text("name").notNull(),
    model: varchar("model", { length: 120 }),
    serialNo: varchar("serial_no", { length: 80 }).notNull(),
    measurementRange: varchar("measurement_range", { length: 160 }),
    calibrationCertNo: varchar("calibration_cert_no", { length: 120 }),
    calibrationLab: varchar("calibration_lab", { length: 160 }),
    lastCalibratedDate: date("last_calibrated_date"),
    nextCalibrationDate: date("next_calibration_date").notNull(),
    locationName: varchar("location_name", { length: 120 }),
    /** VALID | DUE_SOON | OVERDUE | OUT_OF_SERVICE */
    status: varchar("status", { length: 24 }).notNull().default("VALID"),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cal_inst_code_uq").on(t.code),
    index("cal_inst_next_date_idx").on(t.nextCalibrationDate),
  ]
);

/**
 * ISO 13485 Clause 7.4.3 — Verification of Purchased Product (IQC — Kiểm soát NVL đầu vào).
 */
export const iqcInspections = pgTable(
  "iqc_inspections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    goodsReceiptId: uuid("goods_receipt_id").references(() => goodsReceipts.id, {
      onDelete: "restrict",
    }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, {
      onDelete: "restrict",
    }),
    supplierId: uuid("supplier_id").references(() => partners.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCode: varchar("lot_code", { length: 80 }).notNull(),
    receivedQty: numeric("received_qty", { precision: 18, scale: 4 }).notNull(),
    sampledQty: numeric("sampled_qty", { precision: 18, scale: 4 }).notNull(),
    passedQty: numeric("passed_qty", { precision: 18, scale: 4 }).notNull(),
    failedQty: numeric("failed_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    supplierCoaVerified: boolean("supplier_coa_verified").notNull().default(true),
    /** RELEASED | QUARANTINE | REJECTED_RETURN */
    decision: varchar("decision", { length: 24 }).notNull().default("RELEASED"),
    notes: text("notes"),
    inspectedBy: uuid("inspected_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    inspectedAt: timestamp("inspected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("iqc_insp_code_uq").on(t.code),
    index("iqc_insp_product_lot_idx").on(t.productId, t.lotCode),
    check("iqc_qty_pos_chk", sql`${t.receivedQty} > 0 AND ${t.sampledQty} > 0`),
  ]
);

/**
 * ISO 13485 Clauses 8.3 & 8.5.2/8.5.3 — Non-Conformance Report (NCR) & CAPA Closed-Loop.
 */
export const ncrCapaRecords = pgTable(
  "ncr_capa_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** IQC | PRODUCTION | FQC | RMA | FIELD_INCIDENT */
    sourceType: varchar("source_type", { length: 24 }).notNull(),
    sourceRefCode: varchar("source_ref_code", { length: 64 }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "restrict" }),
    lotCode: varchar("lot_code", { length: 80 }),
    serialNo: varchar("serial_no", { length: 80 }),
    /** MINOR | MAJOR | CRITICAL */
    severity: varchar("severity", { length: 16 }).notNull().default("MAJOR"),
    defectDescription: text("defect_description").notNull(),
    /** PENDING | REWORK | SCRAP | RETURN_SUPPLIER | CONCESSION */
    disposition: varchar("disposition", { length: 24 }).notNull().default("PENDING"),
    rootCause: text("root_cause"),
    correctiveAction: text("corrective_action"),
    preventiveAction: text("preventive_action"),
    effectivenessCheck: text("effectiveness_check"),
    dueDate: date("due_date"),
    /** OPEN | CONTAINED | CAPA_IN_PROGRESS | VERIFIED_CLOSED */
    status: varchar("status", { length: 24 }).notNull().default("OPEN"),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    verifiedBy: uuid("verified_by").references(() => users.id, { onDelete: "restrict" }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ncr_capa_code_uq").on(t.code),
    index("ncr_capa_status_idx").on(t.status, t.severity),
  ]
);

/**
 * ISO 13485 Clause 4.2.4 — Controlled QMS Documents (SOP, WI, DMR, TCCS, Risk Analysis ISO 14971).
 */
export const qmsDocuments = pgTable(
  "qms_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    docCode: varchar("doc_code", { length: 48 }).notNull(),
    /** SOP | WI | DMR | TCCS | FORM | RISK_ISO14971 */
    docType: varchar("doc_type", { length: 24 }).notNull(),
    title: text("title").notNull(),
    revision: varchar("revision", { length: 16 }).notNull().default("Rev 1.0"),
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "restrict" }),
    effectiveDate: date("effective_date"),
    nextReviewDate: date("next_review_date"),
    /** DRAFT | EFFECTIVE | OBSOLETE */
    status: varchar("status", { length: 24 }).notNull().default("DRAFT"),
    summary: text("summary"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("qms_doc_code_rev_uq").on(t.docCode, t.revision),
    index("qms_doc_status_idx").on(t.status, t.docType),
  ]
);
