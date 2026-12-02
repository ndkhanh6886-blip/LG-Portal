import type { AuthenticatedUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";

/** Which permission(s) let a user see alerts about a given entity type. */
const ENTITY_VISIBILITY: Record<string, string[]> = {
  PRODUCT: ["warehouse.stock.read", "procurement.po.read"],
  DELIVERY_SLIP: ["warehouse.stock.read"],
  GOODS_RECEIPT: ["warehouse.stock.read", "warehouse.pn.confirm"],
  PURCHASE_ORDER: ["procurement.po.read"],
  PRODUCTION_ORDER: ["assembly.lsx.read", "qc.inspection.read"],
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

export function canTriggerAlertSweep(user: AuthenticatedUser): boolean {
  return (
    user.isAdmin ||
    user.departmentCodes.has("BOD") ||
    hasPermission(user, "admin.settings.manage")
  );
}
