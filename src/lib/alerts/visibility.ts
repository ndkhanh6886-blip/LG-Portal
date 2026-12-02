import type { AuthenticatedUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";

const DEPT_NVL = ["warehouse.dept_nvl.manage", "warehouse.stock.read", "warehouse.stocktake.approve"];

/** Which permission(s) let a user see alerts about a given entity type. */
const ENTITY_VISIBILITY: Record<string, string[]> = {
  PRODUCT: ["warehouse.stock.read", "procurement.po.read"],
  STOCK_BALANCE: ["warehouse.stock.read"],
  DELIVERY_SLIP: ["warehouse.stock.read", "warehouse.dept_nvl.manage"],
  GOODS_RECEIPT: ["warehouse.stock.read", "warehouse.pn.confirm", "qc.pn.handover"],
  PURCHASE_REQUEST: ["procurement.pr.read", "warehouse.stock.read", "procurement.pr.write"],
  PURCHASE_ORDER: ["procurement.po.read"],
  PRODUCTION_ORDER: ["assembly.lsx.read", "qc.inspection.read", "rd.project.read", "warehouse.stock.read"],
  QC_RECORD: ["qc.inspection.read", "warehouse.pn.confirm"],
  DEPARTMENT: DEPT_NVL,
  DEPT_STOCKTAKE: DEPT_NVL,
  DEPT_RETURN_REQUEST: DEPT_NVL,
  DEBT_LEDGER: ["accounting.debt.read_all", "accounting.payment.write"],
  PAYMENT: ["accounting.debt.read_all", "accounting.payment.write"],
  INVOICE: ["accounting.invoice.read"],
  LEGAL_PRODUCT_REGISTRATION: ["legal.registry.read"],
  LEGAL_CONTRACT: ["legal.contract.read"],
  APP_TICKET: ["app.ticket.read"],
};

/** Entity types whose alerts the user may read; admins see everything. */
export function visibleAlertEntityTypes(user: AuthenticatedUser): string[] {
  return Object.entries(ENTITY_VISIBILITY)
    .filter(([, perms]) => perms.some((p) => hasPermission(user, p)))
    .map(([entityType]) => entityType);
}

/**
 * Department-scoped alerts (phòng đề xuất / phòng giữ NVL) go only to that department, plus the
 * cross-department roles: Admin, BOD, Warehouse and stocktake approvers (managers).
 * Returns null when the user sees every department.
 */
export function alertDepartmentScope(user: AuthenticatedUser): string[] | null {
  if (
    user.isAdmin ||
    user.departmentCodes.has("BOD") ||
    hasPermission(user, "warehouse.stock.read") ||
    hasPermission(user, "warehouse.stocktake.approve")
  ) {
    return null;
  }
  return Array.from(user.departmentIds);
}

export function canTriggerAlertSweep(user: AuthenticatedUser): boolean {
  return (
    user.isAdmin ||
    user.departmentCodes.has("BOD") ||
    hasPermission(user, "admin.settings.manage")
  );
}
