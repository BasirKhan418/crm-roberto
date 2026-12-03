/**
 * M06/B4: purchase-order state machine (pure). Allowed transitions (M06 §5 B4):
 *   edit / delete          draft (stays draft)
 *   submit                 draft → pending_approval
 *   approve                pending_approval → approved (the approver is not the user who SUBMITTED it, unless the
 *                          approver is an administrator: lead decision)
 *   reject                 pending_approval → draft
 *   send                   approved → sent ; resend: sent → sent
 *   receive                sent | partially_received → partially_received | received (every line delivered)
 *   close_short            sent | partially_received → received (missing quantities go back to the shortages)
 *   cancel                 draft | pending_approval | approved → cancelled ; sent → cancelled only without receipt
 * Anything else → "invalid_transition" (409). The route also checks the module right of each action.
 */
import type { PurchaseOrderStatus } from "@/lib/materials/constants";

export const PURCHASE_ORDER_ACTIONS = ["edit", "delete", "submit", "approve", "reject", "send", "resend", "receive", "close_short", "cancel"] as const;
export type PurchaseOrderAction = (typeof PURCHASE_ORDER_ACTIONS)[number];

export type TransitionContext = {
  actorId?: string | null;
  actorRole?: string | null;
  /** Who submitted the order for approval (the "requester" of the approval rule). */
  submittedBy?: string | null;
  /** At least one delivery was recorded. */
  hasReceipts?: boolean;
  /** receive: every line is now fully delivered. */
  complete?: boolean;
};

export type TransitionFailure = "invalid_transition" | "approver_is_requester" | "has_receipts";
export type TransitionResult = { ok: true; status: PurchaseOrderStatus } | { ok: false; reason: TransitionFailure };

const ok = (status: PurchaseOrderStatus): TransitionResult => ({ ok: true, status });
const refuse = (reason: TransitionFailure): TransitionResult => ({ ok: false, reason });
const DELIVERING: readonly PurchaseOrderStatus[] = ["sent", "partially_received"];

/** Lead decision: an administrator may approve an order they submitted; nobody else may. */
export function canApprove(context: TransitionContext): boolean {
  if (context.actorRole === "administrator") return true;
  return !context.submittedBy || String(context.submittedBy) !== String(context.actorId ?? "");
}

export function nextPurchaseOrderStatus(current: PurchaseOrderStatus, action: PurchaseOrderAction, context: TransitionContext = {}): TransitionResult {
  switch (action) {
    case "edit":
    case "delete":
      return current === "draft" ? ok("draft") : refuse("invalid_transition");
    case "submit":
      return current === "draft" ? ok("pending_approval") : refuse("invalid_transition");
    case "approve":
      if (current !== "pending_approval") return refuse("invalid_transition");
      return canApprove(context) ? ok("approved") : refuse("approver_is_requester");
    case "reject":
      return current === "pending_approval" ? ok("draft") : refuse("invalid_transition");
    case "send":
      return current === "approved" ? ok("sent") : refuse("invalid_transition");
    case "resend":
      return current === "sent" ? ok("sent") : refuse("invalid_transition");
    case "receive":
      if (!DELIVERING.includes(current)) return refuse("invalid_transition");
      return ok(context.complete ? "received" : "partially_received");
    case "close_short":
      return DELIVERING.includes(current) ? ok("received") : refuse("invalid_transition");
    case "cancel":
      if (current === "draft" || current === "pending_approval" || current === "approved") return ok("cancelled");
      if (current === "sent") return context.hasReceipts ? refuse("has_receipts") : ok("cancelled");
      if (current === "partially_received") return refuse("has_receipts");
      return refuse("invalid_transition");
    default:
      return refuse("invalid_transition");
  }
}
