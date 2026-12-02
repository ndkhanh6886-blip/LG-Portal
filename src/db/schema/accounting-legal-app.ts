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
import { deliverySlips, purchaseOrders, salesOrders } from "./commerce-warehouse";
import { rdProjects } from "./production-qc-rd";

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** AR_CUSTOMER | AP_SUPPLIER */
    direction: varchar("direction", { length: 16 }).notNull(),
    deliverySlipId: uuid("delivery_slip_id").references(() => deliverySlips.id, {
      onDelete: "restrict",
    }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, {
      onDelete: "restrict",
    }),
    invoiceNumber: varchar("invoice_number", { length: 64 }),
    invoiceDate: date("invoice_date"),
    invoiceAmount: numeric("invoice_amount", { precision: 18, scale: 2 }).notNull().default("0"),
    /** NOT_ISSUED | ISSUED | ADJUSTED | REPLACED */
    status: varchar("status", { length: 24 }).notNull().default("NOT_ISSUED"),
    isAmountMismatch: boolean("is_amount_mismatch").notNull().default(false),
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
    uniqueIndex("invoices_code_uq").on(t.code),
    uniqueIndex("invoices_ar_number_uq")
      .on(sql`UPPER(TRIM(${t.invoiceNumber}))`)
      .where(sql`${t.direction} = 'AR_CUSTOMER' AND ${t.invoiceNumber} IS NOT NULL`),
    uniqueIndex("invoices_ap_po_number_uq")
      .on(t.purchaseOrderId, sql`UPPER(TRIM(${t.invoiceNumber}))`)
      .where(sql`${t.direction} = 'AP_SUPPLIER' AND ${t.invoiceNumber} IS NOT NULL`),
    index("invoices_pg_idx").on(t.deliverySlipId),
    index("invoices_po_idx").on(t.purchaseOrderId),
  ]
);

/**
 * Independent paymentStatus and overdueStatus:
 * e.g. 70% paid (PARTIAL) with 30% past due still flags overdueStatus = OVERDUE.
 */
export const debtLedgers = pgTable(
  "debt_ledgers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** AR (Customer by PGH) | AP (Supplier by PO reconciled with PN) */
    debtType: varchar("debt_type", { length: 8 }).notNull(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    sourceType: varchar("source_type", { length: 24 }).notNull(),
    sourceId: uuid("source_id").notNull(),
    totalObligation: numeric("total_obligation", { precision: 18, scale: 2 }).notNull().default("0"),
    paidAmount: numeric("paid_amount", { precision: 18, scale: 2 }).notNull().default("0"),
    dueDate: date("due_date"),
    /** UNPAID | PARTIAL | PAID */
    paymentStatus: varchar("payment_status", { length: 16 }).notNull().default("UNPAID"),
    /** NOT_DUE | DUE_SOON | DUE_TODAY | OVERDUE */
    overdueStatus: varchar("overdue_status", { length: 16 }).notNull().default("NOT_DUE"),
    isFinanciallyClosed: boolean("is_financially_closed").notNull().default(false),
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "restrict" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("debt_ledgers_source_uq").on(t.debtType, t.sourceType, t.sourceId),
    index("debt_ledgers_partner_idx").on(t.partnerId, t.paymentStatus, t.overdueStatus),
    check("debt_total_non_neg_chk", sql`${t.totalObligation} >= 0`),
    check("debt_paid_non_neg_chk", sql`${t.paidAmount} >= 0`),
    check("debt_paid_lte_total_chk", sql`${t.paidAmount} <= ${t.totalObligation}`),
  ]
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    debtLedgerId: uuid("debt_ledger_id")
      .notNull()
      .references(() => debtLedgers.id, { onDelete: "restrict" }),
    /** PARTIAL | FULL | ADVANCE */
    paymentKind: varchar("payment_kind", { length: 16 }).notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    paymentDate: date("payment_date").notNull(),
    /** CASH | BANK_TRANSFER | OTHER */
    method: varchar("method", { length: 24 }).notNull().default("BANK_TRANSFER"),
    /** RECORDED | CONFIRMED | CANCELED */
    status: varchar("status", { length: 16 }).notNull().default("RECORDED"),
    confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "restrict" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    notes: text("notes"),
    statusReason: text("status_reason"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payments_code_uq").on(t.code),
    index("payments_debt_idx").on(t.debtLedgerId, t.status),
    check("payment_amount_pos_chk", sql`${t.amount} > 0`),
    check("payments_status_chk", sql`${t.status} IN ('RECORDED', 'CONFIRMED', 'REJECTED')`),
  ]
);

export const legalProductRegistrations = pgTable(
  "legal_product_registrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    /** CLASSIFICATION_ABCD | CIRCULATION_LICENSE | STANDARD_DECLARATION | ISO_13485 | ISO_9001 | CFS | CO_CQ | CALIBRATION */
    regType: varchar("reg_type", { length: 32 }).notNull(),
    /** A | B | C | D | NA */
    deviceClass: varchar("device_class", { length: 8 }).notNull().default("NA"),
    licenseNumber: varchar("license_number", { length: 120 }).notNull(),
    issuingAuthority: text("issuing_authority"),
    issueDate: date("issue_date"),
    expiryDate: date("expiry_date"),
    /** VALID | EXPIRING_SOON | EXPIRED | PENDING */
    status: varchar("status", { length: 24 }).notNull().default("VALID"),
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
    uniqueIndex("legal_prod_reg_code_uq").on(t.code),
    index("legal_prod_reg_product_idx").on(t.productId, t.expiryDate),
  ]
);

export const legalContracts = pgTable(
  "legal_contracts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** SALES_CONTRACT | SUPPLIER_CONTRACT | FRAMEWORK | NDA | BID_DOSSIER | GUARANTEE | CORPORATE_LICENSE */
    contractType: varchar("contract_type", { length: 32 }).notNull(),
    title: text("title").notNull(),
    partnerId: uuid("partner_id").references(() => partners.id, { onDelete: "restrict" }),
    salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "restrict" }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, {
      onDelete: "restrict",
    }),
    effectiveDate: date("effective_date"),
    expiryDate: date("expiry_date"),
    /** DRAFT | PENDING_LEGAL | REVISION_REQUIRED | LEGAL_APPROVED | SIGNED | EXPIRED | TERMINATED */
    reviewStatus: varchar("review_status", { length: 24 }).notNull().default("DRAFT"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    isConfidential: boolean("is_confidential").notNull().default(true),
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
    uniqueIndex("legal_contracts_code_uq").on(t.code),
    index("legal_contracts_status_exp_idx").on(t.reviewStatus, t.expiryDate),
  ]
);

export const appTickets = pgTable(
  "app_tickets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** DEMO_6_STEPS | INCIDENT_6_STEPS | INSTALLATION_TRAINING */
    ticketType: varchar("ticket_type", { length: 24 }).notNull(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "restrict" }),
    demoProductId: uuid("demo_product_id").references(() => products.id, { onDelete: "restrict" }),
    deviceSerialNo: varchar("device_serial_no", { length: 80 }),
    demoReturnDueDate: date("demo_return_due_date"),
    assignedAppId: uuid("assigned_app_id").references(() => users.id, { onDelete: "restrict" }),
    /** 1..6 matching V3 Section 7.1 & 7.3 */
    currentStep: integer("current_step").notNull().default(1),
    planApprovedBy: uuid("plan_approved_by").references(() => users.id, { onDelete: "restrict" }),
    planApprovedAt: timestamp("plan_approved_at", { withTimezone: true }),
    status: varchar("status", { length: 24 }).notNull().default("PROPOSED"),
    reportSummary: text("report_summary"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("app_tickets_code_uq").on(t.code),
    index("app_tickets_type_status_idx").on(t.ticketType, t.status),
    check("app_ticket_step_chk", sql`${t.currentStep} >= 1 AND ${t.currentStep} <= 6`),
  ]
);

/**
 * Per-step structured deliverables, gate reviews, and audit history for 6-step APP tickets (Demo & Incident).
 */
export const appTicketSteps = pgTable(
  "app_ticket_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => appTickets.id, { onDelete: "cascade" }),
    stepNo: integer("step_no").notNull(),
    stepName: text("step_name").notNull(),
    ownerRole: varchar("owner_role", { length: 32 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("PENDING"),
    /** PENDING | APPROVED | REVISION_REQUIRED */
    reviewDecision: varchar("review_decision", { length: 24 }).notNull().default("PENDING"),
    stepPayloadJson: text("step_payload_json"),
    summary: text("summary"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "restrict" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("app_ticket_step_uq").on(t.ticketId, t.stepNo),
    index("app_ticket_steps_ticket_idx").on(t.ticketId),
  ]
);

export const appFeasibilityReviews = pgTable("app_feasibility_reviews", {
  id: uuid("id").defaultRandom().primaryKey(),
  rdProjectId: uuid("rd_project_id")
    .notNull()
    .references(() => rdProjects.id, { onDelete: "cascade" }),
  /** FEASIBLE | NOT_FEASIBLE | NEED_INFO */
  recommendation: varchar("recommendation", { length: 24 }).notNull(),
  technicalNotes: text("technical_notes"),
  clinicalLabNotes: text("clinical_lab_notes"),
  marketDemand: text("market_demand"),
  competitorAnalysis: text("competitor_analysis"),
  targetPriceVnd: numeric("target_price_vnd", { precision: 18, scale: 2 }),
  reviewedBy: uuid("reviewed_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const alerts = pgTable(
  "alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    alertCode: varchar("alert_code", { length: 32 }).notNull(),
    /** Deduplication key prevents firing duplicate active alerts */
    dedupKey: varchar("dedup_key", { length: 160 }).notNull(),
    severity: varchar("severity", { length: 16 }).notNull().default("WARNING"),
    title: text("title").notNull(),
    message: text("message").notNull(),
    entityType: varchar("entity_type", { length: 64 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    /** Recipient department (phòng đề xuất / phòng giữ NVL); null = visible by permission only. */
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "set null" }),
    /** ACTIVE | ESCALATED | RESOLVED */
    status: varchar("status", { length: 16 }).notNull().default("ACTIVE"),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("alerts_active_dedup_uq")
      .on(t.dedupKey)
      .where(sql`${t.status} IN ('ACTIVE', 'ESCALATED')`),
    index("alerts_status_code_idx").on(t.status, t.alertCode),
  ]
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    alertId: uuid("alert_id").references(() => alerts.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Always store (entityType, entityId) so deep-link never opens wrong object with same ID */
    entityType: varchar("entity_type", { length: 64 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    isRead: boolean("is_read").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notifications_user_unread_idx").on(t.userId, t.isRead, t.createdAt),
    uniqueIndex("notifications_user_alert_uq")
      .on(t.userId, t.alertId)
      .where(sql`${t.alertId} IS NOT NULL`),
  ]
);
