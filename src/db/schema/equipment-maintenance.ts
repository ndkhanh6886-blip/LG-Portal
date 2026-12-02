import {
  pgTable,
  uuid,
  varchar,
  text,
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

/**
 * ISO 13485 Clause 6.3 — Infrastructure & Internal Equipment / Tooling Registry
 * (Sổ Thiết bị, Máy móc & Dụng cụ phục vụ R&D, Sản xuất và Kiểm định).
 */
export const internalAssets = pgTable(
  "internal_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    assetCode: varchar("asset_code", { length: 48 }).notNull(),
    name: text("name").notNull(),
    /** RD_EQUIPMENT | PRODUCTION_MACHINE | JIG_TOOLING | LAB_INSTRUMENT | FACILITY */
    category: varchar("category", { length: 32 }).notNull().default("PRODUCTION_MACHINE"),
    model: varchar("model", { length: 120 }),
    serialNo: varchar("serial_no", { length: 80 }),
    manufacturer: varchar("manufacturer", { length: 160 }),
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
    custodianId: uuid("custodian_id").references(() => users.id, { onDelete: "restrict" }),
    locationName: varchar("location_name", { length: 160 }),
    purchaseDate: date("purchase_date"),
    warrantyUntil: date("warranty_until"),
    maintenanceCycleMonths: integer("maintenance_cycle_months").notNull().default(6),
    lastMaintenanceDate: date("last_maintenance_date"),
    nextMaintenanceDate: date("next_maintenance_date"),
    /** ACTIVE | UNDER_MAINTENANCE | BROKEN_LOCKED | RETIRED */
    status: varchar("status", { length: 24 }).notNull().default("ACTIVE"),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("internal_assets_code_uq").on(sql`UPPER(TRIM(${t.assetCode}))`),
    index("internal_assets_status_idx").on(t.status),
    index("internal_assets_next_pm_idx").on(t.nextMaintenanceDate),
    check("internal_assets_cycle_non_neg_chk", sql`${t.maintenanceCycleMonths} >= 0`),
  ]
);

/**
 * ISO 13485 Clause 6.3 & 7.5 — Preventive Maintenance (PM) & Corrective Maintenance (CM)
 * Covers both Internal R&D/Production Equipment and Customer-Deployed Commercial Equipment.
 */
export const maintenanceOrders = pgTable(
  "maintenance_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    /** INTERNAL_ASSET | CUSTOMER_EQUIPMENT */
    targetScope: varchar("target_scope", { length: 24 }).notNull(),
    /** PREVENTIVE_PM | CORRECTIVE_CM | CALIBRATION_CHECK */
    maintenanceType: varchar("maintenance_type", { length: 24 }).notNull().default("PREVENTIVE_PM"),
    internalAssetId: uuid("internal_asset_id").references(() => internalAssets.id, {
      onDelete: "restrict",
    }),
    partnerId: uuid("partner_id").references(() => partners.id, { onDelete: "restrict" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "restrict" }),
    deviceSerialNo: varchar("device_serial_no", { length: 80 }),
    title: text("title").notNull(),
    issueDescription: text("issue_description"),
    workPerformed: text("work_performed"),
    partsReplaced: text("parts_replaced"),
    /** ISO 13485 6.3: Evaluation of whether equipment failure impacted product/R&D quality */
    qualityImpactAssessment: text("quality_impact_assessment"),
    costVnd: numeric("cost_vnd", { precision: 18, scale: 2 }).notNull().default("0"),
    scheduledDate: date("scheduled_date").notNull(),
    completedDate: date("completed_date"),
    nextScheduledDate: date("next_scheduled_date"),
    /** SCHEDULED | IN_PROGRESS | COMPLETED | CANCELED */
    status: varchar("status", { length: 24 }).notNull().default("SCHEDULED"),
    assignedToId: uuid("assigned_to_id").references(() => users.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("maintenance_orders_code_uq").on(t.code),
    index("maintenance_orders_scope_idx").on(t.targetScope, t.status),
    index("maintenance_orders_serial_idx").on(t.deviceSerialNo),
    index("maintenance_orders_asset_idx").on(t.internalAssetId),
    check("maintenance_orders_cost_non_neg_chk", sql`${t.costVnd} >= 0`),
  ]
);
