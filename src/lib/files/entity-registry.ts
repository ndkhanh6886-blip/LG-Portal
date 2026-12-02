import { eq } from "drizzle-orm";
import type { PgTable, PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  appFeasibilityReviews,
  appTicketSteps,
  departments,
  invoices,
  legalContracts,
  legalProductRegistrations,
  maintenanceOrders,
  payments,
  productionOrderStageLogs,
  rdProjectSteps,
  salesPipelineStepLogs,
} from "@/db/schema";

export type FileAccessScope = "PUBLIC_INTERNAL" | "DEPT_ONLY" | "LEGAL_CONFIDENTIAL" | "FINANCE_CONFIDENTIAL";

interface EntityRule {
  /** Parent table that must contain `entityId`. */
  table: PgTable;
  idColumn: PgColumn;
  /** User needs at least one of these permissions to attach evidence to this parent. */
  uploadPermissions: string[];
  /** Server-decided confidentiality; the client can no longer downgrade it. */
  accessScope: FileAccessScope;
  /** For DEPT_ONLY: owning department code. */
  departmentCode?: string;
  label: string;
}

/**
 * Allow-list of every document type that can carry attachments.
 * Anything not listed here is rejected by POST /api/files/upload.
 */
export const FILE_ENTITY_RULES: Record<string, EntityRule> = {
  PAYMENT_SLIP: {
    table: payments,
    idColumn: payments.id,
    uploadPermissions: ["accounting.payment.write"],
    accessScope: "FINANCE_CONFIDENTIAL",
    label: "chứng từ thanh toán",
  },
  INVOICE_DOC: {
    table: invoices,
    idColumn: invoices.id,
    uploadPermissions: ["accounting.invoice.write"],
    accessScope: "FINANCE_CONFIDENTIAL",
    label: "hóa đơn",
  },
  LEGAL_REG: {
    table: legalProductRegistrations,
    idColumn: legalProductRegistrations.id,
    uploadPermissions: ["legal.registry.write"],
    accessScope: "DEPT_ONLY",
    departmentCode: "LEGAL",
    label: "hồ sơ pháp lý TBYT",
  },
  LEGAL_CONTRACT: {
    table: legalContracts,
    idColumn: legalContracts.id,
    uploadPermissions: ["legal.contract.write"],
    accessScope: "LEGAL_CONFIDENTIAL",
    label: "hợp đồng",
  },
  APP_TICKET_STEP: {
    table: appTicketSteps,
    idColumn: appTicketSteps.id,
    uploadPermissions: ["app.ticket.execute", "app.ticket.propose", "app.ticket.approve"],
    accessScope: "PUBLIC_INTERNAL",
    label: "bước phiếu APP",
  },
  APP_FEASIBILITY: {
    table: appFeasibilityReviews,
    idColumn: appFeasibilityReviews.id,
    uploadPermissions: ["app.feasibility.write"],
    accessScope: "PUBLIC_INTERNAL",
    label: "báo cáo khả thi",
  },
  LSX_STAGE: {
    table: productionOrderStageLogs,
    idColumn: productionOrderStageLogs.id,
    uploadPermissions: ["assembly.lsx.write"],
    accessScope: "PUBLIC_INTERNAL",
    label: "công đoạn DHR",
  },
  RD_PROJECT_STEP: {
    table: rdProjectSteps,
    idColumn: rdProjectSteps.id,
    uploadPermissions: ["rd.project.write", "rd.project.approve"],
    accessScope: "PUBLIC_INTERNAL",
    label: "bước R&D (DHF)",
  },
  SALES_PIPELINE_STEP: {
    table: salesPipelineStepLogs,
    idColumn: salesPipelineStepLogs.id,
    uploadPermissions: ["sales.so.write"],
    accessScope: "DEPT_ONLY",
    departmentCode: "SALES",
    label: "bước cơ hội kinh doanh",
  },
  MAINTENANCE_ORDER: {
    table: maintenanceOrders,
    idColumn: maintenanceOrders.id,
    uploadPermissions: ["qc.inspection.write", "assembly.lsx.write", "app.ticket.execute"],
    accessScope: "PUBLIC_INTERNAL",
    label: "phiếu bảo trì / sửa chữa thiết bị",
  },
};

export async function parentEntityExists(rule: EntityRule, entityId: string): Promise<boolean> {
  const rows = await db.select({ id: rule.idColumn }).from(rule.table).where(eq(rule.idColumn, entityId)).limit(1);
  return rows.length > 0;
}

export async function resolveDepartmentId(code: string | undefined): Promise<string | null> {
  if (!code) return null;
  const [row] = await db.select({ id: departments.id }).from(departments).where(eq(departments.code, code)).limit(1);
  return row?.id ?? null;
}
