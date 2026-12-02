import { DomainError } from "@/lib/http";

/**
 * Declarative state machine: for each action, the statuses it may start from, the status it
 * produces, and the permissions that authorise it (any-of).
 */
export interface Transition {
  from: readonly string[];
  to: string;
  permissions: readonly string[];
}

export type StateMachine<A extends string> = Record<A, Transition>;

export function resolveTransition<A extends string>(
  machine: StateMachine<A>,
  action: A,
  currentStatus: string,
  documentLabel: string
): Transition {
  const t = machine[action];
  if (!t) {
    throw new DomainError(`Thao tác không hợp lệ: ${action}`, "INVALID_ACTION", 400);
  }
  if (!t.from.includes(currentStatus)) {
    throw new DomainError(
      `Không thể thực hiện "${action}" khi ${documentLabel} đang ở trạng thái ${currentStatus}.`,
      "INVALID_STATE_TRANSITION",
      409
    );
  }
  return t;
}

/** Purchase Order lifecycle. Receiving moves ORDERED -> PARTIAL_RECEIVED -> COMPLETED (PN confirm). */
export const PO_MACHINE: StateMachine<
  "approve" | "mark_ordered" | "cancel" | "mark_partial_received" | "mark_completed" | "update_progress"
> = {
  approve: { from: ["DRAFT"], to: "APPROVED", permissions: ["procurement.po.approve"] },
  mark_ordered: {
    // A manager may approve-and-order in one step from DRAFT; buyers only after approval.
    from: ["APPROVED", "DRAFT"],
    to: "ORDERED",
    permissions: ["procurement.po.write", "procurement.po.approve"],
  },
  cancel: {
    from: ["DRAFT", "APPROVED", "ORDERED"],
    to: "CANCELED",
    permissions: ["procurement.po.write", "procurement.po.approve"],
  },
  // Manual receiving marks are only accepted when confirmed PN quantities back them (checked in the route).
  mark_partial_received: {
    from: ["ORDERED"],
    to: "PARTIAL_RECEIVED",
    permissions: ["procurement.po.write", "procurement.po.approve"],
  },
  // Short-close: the supplier will not deliver the rest; requires at least one confirmed receipt.
  mark_completed: {
    from: ["ORDERED", "PARTIAL_RECEIVED"],
    to: "COMPLETED",
    permissions: ["procurement.po.approve"],
  },
  // Delivery progress / ETA note; status is unchanged (the route keeps the current status).
  update_progress: {
    from: ["APPROVED", "ORDERED", "PARTIAL_RECEIVED"],
    to: "",
    permissions: ["procurement.po.write", "procurement.po.approve"],
  },
};

/** Purchase Request lifecycle. Issuing moves APPROVED -> PARTIAL_ISSUED -> COMPLETED (PG). */
export const PR_MACHINE: StateMachine<"submit" | "approve" | "reject" | "cancel"> = {
  submit: { from: ["DRAFT", "REJECTED"], to: "SUBMITTED", permissions: ["procurement.pr.write"] },
  approve: { from: ["SUBMITTED"], to: "APPROVED", permissions: ["procurement.pr.approve"] },
  reject: { from: ["SUBMITTED"], to: "REJECTED", permissions: ["procurement.pr.approve"] },
  cancel: {
    from: ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"],
    to: "CANCELED",
    permissions: ["procurement.pr.write", "procurement.pr.approve"],
  },
};

/** Sales Order approval (for DEMO / COMPENSATION orders). */
export const SO_APPROVAL_MACHINE: StateMachine<"approve" | "reject"> = {
  approve: { from: ["PENDING"], to: "APPROVED", permissions: ["sales.so.approve"] },
  reject: { from: ["PENDING"], to: "REJECTED", permissions: ["sales.so.approve"] },
};

/** Production Order (LSX) lifecycle. Stocking (PARTIAL_STOCKED/COMPLETED) is driven by PN confirm. */
export const LSX_MACHINE: StateMachine<
  "approve" | "start_mechanical" | "start_electrical" | "mark_assembled" | "handover_qc" | "cancel"
> = {
  approve: { from: ["DRAFT"], to: "APPROVED", permissions: ["assembly.lsx.approve"] },
  start_mechanical: { from: ["APPROVED"], to: "MECHANICAL", permissions: ["assembly.lsx.write"] },
  start_electrical: { from: ["MECHANICAL"], to: "ELECTRICAL", permissions: ["assembly.lsx.write"] },
  mark_assembled: { from: ["ELECTRICAL"], to: "ASSEMBLED", permissions: ["assembly.lsx.write"] },
  handover_qc: { from: ["ASSEMBLED"], to: "IN_QC", permissions: ["assembly.lsx.write"] },
  cancel: {
    from: ["DRAFT", "APPROVED", "MECHANICAL", "ELECTRICAL", "ASSEMBLED"],
    to: "CANCELED",
    permissions: ["assembly.lsx.approve"],
  },
};

/** Statuses in which an LSX can still be edited / reworked on the shop floor. */
export const LSX_ACTIVE_STAGES = ["APPROVED", "MECHANICAL", "ELECTRICAL", "ASSEMBLED", "IN_QC"] as const;
