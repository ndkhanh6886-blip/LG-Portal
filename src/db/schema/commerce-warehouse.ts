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
import { departments, locations, users } from "./core";
import { partners, products } from "./catalog-inventory";

export const quotations = pgTable(
  "quotations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    salesRepId: uuid("sales_rep_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    validUntil: date("valid_until"),
    taxInclusive: boolean("tax_inclusive").notNull().default(false),
    subtotal: numeric("subtotal", { precision: 18, scale: 2 }).notNull().default("0"),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }).notNull().default("10"),
    vatAmount: numeric("vat_amount", { precision: 18, scale: 2 }).notNull().default("0"),
    grandTotal: numeric("grand_total", { precision: 18, scale: 2 }).notNull().default("0"),
    /** DRAFT | SENT | ACCEPTED | REJECTED | EXPIRED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("DRAFT"),
    duplicatedFromId: uuid("duplicated_from_id"),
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
    uniqueIndex("quotations_code_uq").on(t.code),
    check("quotations_status_chk", sql`${t.status} IN ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELED')`),
    index("quotations_partner_idx").on(t.partnerId, t.createdAt),
  ]
);

export const quotationItems = pgTable(
  "quotation_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quotationId: uuid("quotation_id")
      .notNull()
      .references(() => quotations.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    unit: varchar("unit", { length: 32 }).notNull(),
    quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 18, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
  },
  (t) => [
    check("qt_item_qty_pos_chk", sql`${t.quantity} > 0`),
    index("quotation_items_qt_idx").on(t.quotationId),
    check("qt_item_price_non_neg_chk", sql`${t.unitPrice} >= 0`),
  ]
);

export const salesOrders = pgTable(
  "sales_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    quotationId: uuid("quotation_id").references(() => quotations.id, { onDelete: "restrict" }),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    salesRepId: uuid("sales_rep_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** STANDARD | DEMO | RETURN_RMA | COMPENSATION */
    orderType: varchar("order_type", { length: 24 }).notNull().default("STANDARD"),
    /** NOT_REQUIRED | PENDING | APPROVED | REJECTED */
    approvalStatus: varchar("approval_status", { length: 24 }).notNull().default("NOT_REQUIRED"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** UNDELIVERED | PARTIAL | DELIVERED | CANCELED */
    fulfillmentStatus: varchar("fulfillment_status", { length: 24 }).notNull().default("UNDELIVERED"),
    isLocked: boolean("is_locked").notNull().default(false),
    /** Reason of the last reject / cancel decision (never overwrites the commercial notes). */
    statusReason: text("status_reason"),
    taxInclusive: boolean("tax_inclusive").notNull().default(false),
    subtotal: numeric("subtotal", { precision: 18, scale: 2 }).notNull().default("0"),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }).notNull().default("10"),
    vatAmount: numeric("vat_amount", { precision: 18, scale: 2 }).notNull().default("0"),
    grandTotal: numeric("grand_total", { precision: 18, scale: 2 }).notNull().default("0"),
    paymentTermDays: integer("payment_term_days").notNull().default(30),
    duplicatedFromId: uuid("duplicated_from_id"),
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
    uniqueIndex("sales_orders_code_uq").on(t.code),
    index("sales_orders_partner_idx").on(t.partnerId, t.createdAt),
    index("sales_orders_type_status_idx").on(t.orderType, t.fulfillmentStatus),
    uniqueIndex("sales_orders_active_quotation_uq")
      .on(t.quotationId)
      .where(sql`${t.quotationId} IS NOT NULL AND ${t.fulfillmentStatus} <> 'CANCELED'`),
    check("sales_orders_approval_status_chk", sql`${t.approvalStatus} IN ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED')`),
    check("sales_orders_fulfillment_status_chk", sql`${t.fulfillmentStatus} IN ('UNDELIVERED', 'PARTIAL', 'DELIVERED', 'CANCELED')`),
  ]
);

export const salesOrderItems = pgTable(
  "sales_order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    salesOrderId: uuid("sales_order_id")
      .notNull()
      .references(() => salesOrders.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    unit: varchar("unit", { length: 32 }).notNull(),
    quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
    deliveredQty: numeric("delivered_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 18, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
  },
  (t) => [
    check("so_item_qty_pos_chk", sql`${t.quantity} > 0`),
    check("so_item_deliv_non_neg_chk", sql`${t.deliveredQty} >= 0`),
    check("so_item_price_non_neg_chk", sql`${t.unitPrice} >= 0`),
    check("so_item_deliv_lte_qty_chk", sql`${t.deliveredQty} <= ${t.quantity}`),
    index("sales_order_items_so_idx").on(t.salesOrderId),
  ]
);

export const salesPipelineActivities = pgTable(
  "sales_pipeline_activities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    opportunityTitle: text("opportunity_title"),
    productId: uuid("product_id").references(() => products.id, { onDelete: "restrict" }),
    requestedQty: numeric("requested_qty", { precision: 18, scale: 4 }).notNull().default("1"),
    estimatedValue: numeric("estimated_value", { precision: 18, scale: 2 }).notNull().default("0"),
    contactPerson: varchar("contact_person", { length: 160 }),
    contactPhone: varchar("contact_phone", { length: 40 }),
    contactEmail: varchar("contact_email", { length: 160 }),
    customerRequirements: text("customer_requirements"),
    expectedCloseDate: date("expected_close_date"),
    /** IN_PROGRESS | WON | LOST | ON_HOLD */
    outcome: varchar("outcome", { length: 24 }).notNull().default("IN_PROGRESS"),
    quotationId: uuid("quotation_id").references(() => quotations.id, { onDelete: "restrict" }),
    salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "restrict" }),
    /** 1..8: Data, Email, Meeting1, Info1, Meeting2, Info2, Demo, Report */
    stepNo: integer("step_no").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("sales_pipeline_step_chk", sql`${t.stepNo} >= 1 AND ${t.stepNo} <= 8`)]
);

export const salesPipelineStepLogs = pgTable(
  "sales_pipeline_step_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pipelineId: uuid("pipeline_id")
      .notNull()
      .references(() => salesPipelineActivities.id, { onDelete: "cascade" }),
    /** 1..8 */
    stepNo: integer("step_no").notNull(),
    /** PENDING | DONE */
    status: varchar("status", { length: 24 }).notNull().default("PENDING"),
    actionDate: date("action_date"),
    summary: text("summary"),
    customerFeedback: text("customer_feedback"),
    nextAction: text("next_action"),
    stepPayload: jsonb("step_payload").notNull().default({}),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "restrict" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("sales_pipeline_step_logs_uq").on(t.pipelineId, t.stepNo),
    check("sales_pipeline_step_log_no_chk", sql`${t.stepNo} >= 1 AND ${t.stepNo} <= 8`),
  ]
);

export const purchaseRequests = pgTable(
  "purchase_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    /** PRODUCTION | RD | QC | SALES_OEM */
    purpose: varchar("purpose", { length: 24 }).notNull(),
    projectRef: text("project_ref"),
    /** DRAFT | SUBMITTED | APPROVED | PARTIAL_ISSUED | COMPLETED | REJECTED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("DRAFT"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    dueDate: date("due_date"),
    notes: text("notes"),
    statusReason: text("status_reason"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("purchase_requests_code_uq").on(t.code),
    check("purchase_requests_status_chk", sql`${t.status} IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELED', 'PARTIAL_ISSUED', 'COMPLETED')`),
    index("purchase_requests_dept_status_idx").on(t.departmentId, t.status),
  ]
);

export const purchaseRequestItems = pgTable(
  "purchase_request_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    purchaseRequestId: uuid("purchase_request_id")
      .notNull()
      .references(() => purchaseRequests.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    requestedQty: numeric("requested_qty", { precision: 18, scale: 4 }).notNull(),
    issuedQty: numeric("issued_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    orderedQty: numeric("ordered_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    notes: text("notes"),
  },
  (t) => [
    check("pr_item_req_pos_chk", sql`${t.requestedQty} > 0`),
    check("pr_item_issued_non_neg_chk", sql`${t.issuedQty} >= 0`),
    check("pr_item_ordered_non_neg_chk", sql`${t.orderedQty} >= 0`),
    check("pr_item_issued_lte_req_chk", sql`${t.issuedQty} <= ${t.requestedQty}`),
    index("purchase_request_items_pr_idx").on(t.purchaseRequestId),
  ]
);

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => partners.id, { onDelete: "restrict" }),
    /** PRODUCTION | RD | OEM */
    purchasePurpose: varchar("purchase_purpose", { length: 24 }).notNull(),
    expectedDeliveryDate: date("expected_delivery_date"),
    /** DRAFT | PENDING_APPROVAL | ORDERED | PARTIAL_RECEIVED | COMPLETED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("DRAFT"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    taxInclusive: boolean("tax_inclusive").notNull().default(false),
    subtotal: numeric("subtotal", { precision: 18, scale: 2 }).notNull().default("0"),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }).notNull().default("10"),
    vatAmount: numeric("vat_amount", { precision: 18, scale: 2 }).notNull().default("0"),
    grandTotal: numeric("grand_total", { precision: 18, scale: 2 }).notNull().default("0"),
    paymentTermDays: integer("payment_term_days").notNull().default(30),
    duplicatedFromId: uuid("duplicated_from_id"),
    notes: text("notes"),
    statusReason: text("status_reason"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("purchase_orders_code_uq").on(t.code),
    check("purchase_orders_status_chk", sql`${t.status} IN ('DRAFT', 'APPROVED', 'ORDERED', 'PARTIAL_RECEIVED', 'COMPLETED', 'CANCELED')`),
    index("purchase_orders_supplier_idx").on(t.supplierId, t.createdAt),
  ]
);

export const purchaseOrderItems = pgTable(
  "purchase_order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    purchaseRequestItemId: uuid("purchase_request_item_id").references(() => purchaseRequestItems.id, {
      onDelete: "restrict",
    }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
    receivedQty: numeric("received_qty", { precision: 18, scale: 4 }).notNull().default("0"),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 18, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
  },
  (t) => [
    check("po_item_qty_pos_chk", sql`${t.quantity} > 0`),
    check("po_item_recv_non_neg_chk", sql`${t.receivedQty} >= 0`),
    check("po_item_price_non_neg_chk", sql`${t.unitPrice} >= 0`),
    check("po_item_recv_lte_qty_chk", sql`${t.receivedQty} <= ${t.quantity}`),
    index("purchase_order_items_po_idx").on(t.purchaseOrderId),
    index("purchase_order_items_pr_item_idx").on(t.purchaseRequestItemId),
  ]
);

export const goodsReceipts = pgTable(
  "goods_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** PO_NVL_OEM | PRODUCTION_FG | PRODUCTION_DEMO | DEPT_NVL_RETURN | CUSTOMER_RMA */
    receiptType: varchar("receipt_type", { length: 24 }).notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "restrict" }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, {
      onDelete: "restrict",
    }),
    sourceRefType: varchar("source_ref_type", { length: 32 }),
    sourceRefId: uuid("source_ref_id"),
    /** DRAFT | PENDING_CONFIRM | CONFIRMED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("DRAFT"),
    handedOverBy: uuid("handed_over_by").references(() => users.id, { onDelete: "restrict" }),
    confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "restrict" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    receiptDate: date("receipt_date").notNull(),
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
    uniqueIndex("goods_receipts_code_uq").on(t.code),
    index("goods_receipts_source_idx").on(t.sourceRefType, t.sourceRefId),
    index("goods_receipts_po_idx").on(t.purchaseOrderId),
    check("goods_receipts_status_chk", sql`${t.status} IN ('DRAFT', 'PENDING_CONFIRM', 'CONFIRMED', 'CANCELED')`),
    index("goods_receipts_type_status_idx").on(t.receiptType, t.status),
  ]
);

export const goodsReceiptItems = pgTable(
  "goods_receipt_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    goodsReceiptId: uuid("goods_receipt_id")
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    serialNoNorm: varchar("serial_no_norm", { length: 80 }).notNull().default(""),
    manufactureDate: date("manufacture_date"),
    expiryDate: date("expiry_date"),
    quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
    unitCost: numeric("unit_cost", { precision: 18, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
  },
  (t) => [
    check("pn_item_qty_pos_chk", sql`${t.quantity} > 0`),
    check("pn_item_cost_non_neg_chk", sql`${t.unitCost} >= 0`),
    index("goods_receipt_items_pn_idx").on(t.goodsReceiptId),
  ]
);

export const deliverySlips = pgTable(
  "delivery_slips",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** SO_DELIVERY | PR_DEPT_ISSUE */
    slipType: varchar("slip_type", { length: 24 }).notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "restrict" }),
    salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "restrict" }),
    purchaseRequestId: uuid("purchase_request_id").references(() => purchaseRequests.id, {
      onDelete: "restrict",
    }),
    targetDepartmentId: uuid("target_department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    /** PREPARING | ISSUED | RECEIVED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("PREPARING"),
    /** Hard business rule: once ISSUED, Warehouse CANNOT edit PG */
    isLockedForWarehouse: boolean("is_locked_for_warehouse").notNull().default(false),
    deliveryDate: date("delivery_date").notNull(),
    issuedBy: uuid("issued_by").references(() => users.id, { onDelete: "restrict" }),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    receivedBy: uuid("received_by").references(() => users.id, { onDelete: "restrict" }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    notes: text("notes"),
    canceledBy: uuid("canceled_by").references(() => users.id, { onDelete: "restrict" }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    statusReason: text("status_reason"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_slips_code_uq").on(t.code),
    index("delivery_slips_so_idx").on(t.salesOrderId),
    index("delivery_slips_pr_idx").on(t.purchaseRequestId),
    check("delivery_slips_status_chk", sql`${t.status} IN ('PREPARING', 'ISSUED', 'RECEIVED', 'DELIVERED', 'CANCELED')`),
    index("delivery_slips_type_status_idx").on(t.slipType, t.status),
  ]
);

export const deliverySlipItems = pgTable(
  "delivery_slip_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    deliverySlipId: uuid("delivery_slip_id")
      .notNull()
      .references(() => deliverySlips.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    serialNoNorm: varchar("serial_no_norm", { length: 80 }).notNull().default(""),
    quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 18, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
  },
  (t) => [
    check("pg_item_qty_pos_chk", sql`${t.quantity} > 0`),
    index("delivery_slip_items_pg_idx").on(t.deliverySlipId),
  ]
);

export const deptReturnRequests = pgTable(
  "dept_return_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    periodYyyymm: varchar("period_yyyymm", { length: 6 }).notNull(),
    /** DRAFT | PENDING_WAREHOUSE | COMPLETED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("DRAFT"),
    goodsReceiptId: uuid("goods_receipt_id").references(() => goodsReceipts.id, {
      onDelete: "restrict",
    }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dept_return_requests_code_uq").on(t.code)]
);

export const deptReturnRequestItems = pgTable(
  "dept_return_request_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => deptReturnRequests.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    lotCodeNorm: varchar("lot_code_norm", { length: 80 }).notNull().default(""),
    quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
    notes: text("notes"),
  },
  (t) => [
    check("dept_ret_qty_pos_chk", sql`${t.quantity} > 0`),
    index("dept_return_request_items_req_idx").on(t.returnRequestId),
  ]
);
