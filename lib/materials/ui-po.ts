/**
 * M06/F2: pure, client-safe helpers of the purchase-order screens: which actions the action bar offers (the B4 state
 * machine in lib/materials/po-state.ts + the caller's rights), sorting by expected delivery date, recipient parsing for
 * the Send dialog, and the request bodies of the lines editor and of the Receive dialog.
 */
import { z } from "zod";

import type { PurchaseOrderRiskFlag, PurchaseOrderStatus } from "@/lib/materials/constants";
import { canApprove, nextPurchaseOrderStatus } from "@/lib/materials/po-state";
import { parseEuroText, parseQuantityText, parseVatText, remainingLineQty } from "@/lib/materials/ui-format";
import { roundQty } from "@/lib/money";
import { PURCHASE_ORDER_RECIPIENTS_MAX } from "@/validators/purchase-order.schema";

export const PO_BAR_ACTIONS = ["submit", "approve", "reject", "send", "resend", "receive", "close_short", "cancel", "delete"] as const;
export type PoBarAction = (typeof PO_BAR_ACTIONS)[number];

export type PoActionState = { action: PoBarAction; disabledReason: "approver_is_requester" | null };

export type PoActionContext = {
  status: PurchaseOrderStatus;
  hasReceipts: boolean;
  submittedById: string | null;
  userId: string | null;
  role: string | null;
  rights: { canEdit: boolean; canManage: boolean; canDelete: boolean };
};

/** Module right each action needs (B4, accepted decision: submit/cancel/send/receipts = edit, approve/reject/close-short = manage, delete = delete). */
const ACTION_RIGHT: Record<PoBarAction, "canEdit" | "canManage" | "canDelete"> = {
  submit: "canEdit",
  approve: "canManage",
  reject: "canManage",
  send: "canEdit",
  resend: "canEdit",
  receive: "canEdit",
  close_short: "canManage",
  cancel: "canEdit",
  delete: "canDelete",
};

/**
 * Actions of the action bar, in display order. An action appears only when the caller has its right AND the state
 * machine allows it from the current status. Approve by the user who submitted the order (not an administrator) stays
 * visible but disabled, with the reason, so the submitter understands why nothing happens.
 */
export function availablePoActions(context: PoActionContext): PoActionState[] {
  const out: PoActionState[] = [];
  for (const action of PO_BAR_ACTIONS) {
    if (!context.rights[ACTION_RIGHT[action]]) continue;
    const machineAction = action === "delete" ? "delete" : action;
    const result = nextPurchaseOrderStatus(context.status, machineAction, {
      actorId: context.userId,
      actorRole: context.role,
      submittedBy: context.submittedById,
      hasReceipts: context.hasReceipts,
    });
    if (result.ok) out.push({ action, disabledReason: null });
    else if (action === "approve" && result.reason === "approver_is_requester") out.push({ action, disabledReason: "approver_is_requester" });
  }
  return out;
}

/**
 * Client report 27 Dec 2026 UX-21: « Valider et envoyer » in one step. Only where the approval rules allow the same
 * person to do both: the rights to send (edit) and to approve (manage), and an order this person may approve — an
 * administrator for their own draft, any other manager only for an order somebody else submitted. Everyone else keeps
 * the separate steps. The server applies the same rule (validateAndSendPurchaseOrder).
 */
export function canValidateAndSend(context: PoActionContext): boolean {
  if (!context.rights.canEdit || !context.rights.canManage) return false;
  if (context.status !== "draft" && context.status !== "pending_approval") return false;
  return canApprove({ actorId: context.userId, actorRole: context.role, submittedBy: context.status === "draft" ? context.userId : context.submittedById });
}

/** Whether the current user may approve (mirror of the server rule, for the explanation text). */
export function userMayApprove(context: Pick<PoActionContext, "userId" | "role" | "submittedById">): boolean {
  return canApprove({ actorId: context.userId, actorRole: context.role, submittedBy: context.submittedById });
}

/** Draft lines are editable only in draft and with purchaseOrders:edit. */
export function canEditPoLines(status: PurchaseOrderStatus, canEdit: boolean): boolean {
  return canEdit && status === "draft";
}

/** Sort by expected delivery day (YYYY-MM-DD), orders without a date last, then by number; does not mutate. */
export function sortByExpectedDate<T extends { expectedDeliveryDate: string | null; number: string }>(items: readonly T[], direction: "asc" | "desc"): T[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    if (a.expectedDeliveryDate !== b.expectedDeliveryDate) {
      if (!a.expectedDeliveryDate) return 1;
      if (!b.expectedDeliveryDate) return -1;
      return a.expectedDeliveryDate < b.expectedDeliveryDate ? -factor : factor;
    }
    return a.number.localeCompare(b.number);
  });
}

/** Risk flags in a stable display order. */
export function orderedRiskFlags(flags: readonly PurchaseOrderRiskFlag[] | null | undefined): PurchaseOrderRiskFlag[] {
  const order: PurchaseOrderRiskFlag[] = ["overdue", "short_delivery", "needed_before_expected"];
  return order.filter((flag) => (flags ?? []).includes(flag));
}

const emailSchema = z.string().trim().toLowerCase().email();

/**
 * Recipients typed in the Send dialog: separated by commas, semicolons, spaces or new lines; lower-cased, duplicates
 * removed. Same email rule as sendPurchaseOrderSchema.
 */
export function parseRecipients(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    if (!part) continue;
    const parsed = emailSchema.safeParse(part);
    if (parsed.success) {
      if (!valid.includes(parsed.data)) valid.push(parsed.data);
    } else if (!invalid.includes(part)) {
      invalid.push(part);
    }
  }
  return { valid, invalid };
}

/** Adds one typed address to the recipient chips (null when it is invalid, a duplicate or the list is full). */
export function addRecipient(list: readonly string[], text: string): string[] | null {
  const parsed = emailSchema.safeParse(text);
  if (!parsed.success) return null;
  if (list.includes(parsed.data) || list.length >= PURCHASE_ORDER_RECIPIENTS_MAX) return null;
  return [...list, parsed.data];
}

// ── lines editor ─────────────────────────────────────────────────────────────

export type PoLineDraft = {
  key: string;
  materialId: string;
  materialName: string;
  unit: string;
  requirementId: string | null;
  quantityText: string;
  unitPriceText: string;
  vatRateText: string;
};

export type PoLineBody = { materialId: string; requirementId?: string | null; quantity: number; unitPriceExclTax?: number; vatRate?: number };

/**
 * PATCH body of the draft lines. Errors are keyed like the API ("lines.<i>.quantity") with i18n keys. The unit price
 * is sent only when the caller may see costs (hidden money is not writable, M03-D66); an empty price or VAT keeps the
 * material's default.
 */
export function buildPoLinesBody(rows: readonly PoLineDraft[], canViewCost: boolean): { ok: true; lines: PoLineBody[] } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const lines: PoLineBody[] = [];
  if (rows.length === 0) return { ok: false, errors: { lines: "purchaseOrders.validation.linesRequired" } };
  rows.forEach((row, index) => {
    if (!row.materialId) errors[`lines.${index}.materialId`] = "materials.validation.invalidId";
    const quantity = parseQuantityText(row.quantityText);
    if (quantity === null || quantity === undefined || quantity <= 0) errors[`lines.${index}.quantity`] = "materials.validation.invalidQuantity";
    const line: PoLineBody = { materialId: row.materialId, requirementId: row.requirementId, quantity: quantity ?? 0 };
    if (canViewCost) {
      const price = parseEuroText(row.unitPriceText);
      if (price === undefined) errors[`lines.${index}.unitPriceExclTax`] = "materials.validation.invalidAmount";
      else if (price !== null) line.unitPriceExclTax = price;
    }
    const vat = parseVatText(row.vatRateText);
    if (vat === undefined) errors[`lines.${index}.vatRate`] = "materials.validation.invalidVatRate";
    else if (vat !== null) line.vatRate = vat;
    lines.push(line);
  });
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, lines };
}

// ── receive dialog ───────────────────────────────────────────────────────────

export type ReceiveLine = { _id: string; quantity: number; receivedQty: number };

export type ReceivePlan =
  | { ok: true; lines: Array<{ lineId: string; quantity: number }>; overDelivery: boolean }
  | { ok: false; errors: Record<string, "invalid" | "over" | "empty"> };

/**
 * Body lines of a delivery from the quantities typed per line (empty or 0 = not delivered). A quantity above what
 * remains is an over-delivery: allowed only for purchaseOrders:manage (the API needs allowOverDelivery + manage).
 */
export function buildReceiptPlan(lines: readonly ReceiveLine[], inputs: Readonly<Record<string, string>>, canManage: boolean): ReceivePlan {
  const errors: Record<string, "invalid" | "over" | "empty"> = {};
  const out: Array<{ lineId: string; quantity: number }> = [];
  let overDelivery = false;
  for (const line of lines) {
    const text = inputs[line._id] ?? "";
    const quantity = parseQuantityText(text);
    if (quantity === undefined) {
      errors[line._id] = "invalid";
      continue;
    }
    if (quantity === null || quantity === 0) continue;
    if (roundQty(quantity) > remainingLineQty(line)) {
      if (!canManage) {
        errors[line._id] = "over";
        continue;
      }
      overDelivery = true;
    }
    out.push({ lineId: line._id, quantity });
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (out.length === 0) return { ok: false, errors: { _form: "empty" } };
  return { ok: true, lines: out, overDelivery };
}

/**
 * Client report 27 Dec 2026 UX-22: what stays to deliver on a line once the typed quantity is received (negative = more
 * than ordered). null when the text is not a quantity; an empty text counts as nothing received.
 */
export function remainingAfterReceipt(remaining: number, text: string): number | null {
  const quantity = parseQuantityText(text);
  if (quantity === undefined) return null;
  return roundQty(remaining - (quantity ?? 0));
}

/** Whether a delivery completes the order (every line fully received afterwards). */
export function receiptCompletesOrder(lines: readonly ReceiveLine[], plan: ReadonlyArray<{ lineId: string; quantity: number }>): boolean {
  const added = new Map(plan.map((entry) => [entry.lineId, entry.quantity]));
  return lines.every((line) => roundQty(line.receivedQty + (added.get(line._id) ?? 0)) >= line.quantity);
}
