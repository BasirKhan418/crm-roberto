/**
 * M06/B4 (T1): purchase-order state machine, every status × action (allowed transitions and refusals), the
 * approver ≠ submitter rule (administrators exempt), cancel with / without receipts, receive partial / complete.
 * 100% branch coverage of lib/materials/po-state.ts. Plus PO money (roundMoney once per line) and delivery helpers.
 */
import { describe, expect, it } from "vitest";

import { PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from "@/lib/materials/constants";
import { canApprove, nextPurchaseOrderStatus, PURCHASE_ORDER_ACTIONS, type PurchaseOrderAction, type TransitionContext } from "@/lib/materials/po-state";
import { computeLineTotals, computeOrderTotals, isFullyReceived, remainingOnLine } from "@/lib/materials/po-totals";
import { formatEuros, formatQuantity } from "@/lib/pdf/render-purchase-order";

/** Expected outcome per (status, action) with a neutral context (another user approves, no receipt, not complete). */
const TABLE: Record<PurchaseOrderStatus, Partial<Record<PurchaseOrderAction, PurchaseOrderStatus | "invalid_transition" | "has_receipts">>> = {
  draft: { edit: "draft", delete: "draft", submit: "pending_approval", cancel: "cancelled" },
  pending_approval: { approve: "approved", reject: "draft", cancel: "cancelled" },
  approved: { send: "sent", cancel: "cancelled" },
  sent: { resend: "sent", receive: "partially_received", close_short: "received", cancel: "cancelled" },
  partially_received: { receive: "partially_received", close_short: "received", cancel: "has_receipts" },
  received: {},
  cancelled: {},
};

const neutral: TransitionContext = { actorId: "approver", actorRole: "manager", submittedBy: "submitter", hasReceipts: false, complete: false };

const cases = PURCHASE_ORDER_STATUSES.flatMap((status) =>
  PURCHASE_ORDER_ACTIONS.map((action) => ({ status, action, expected: TABLE[status][action] ?? "invalid_transition" }))
);

describe("nextPurchaseOrderStatus: every status × action", () => {
  it.each(cases)("$status + $action → $expected", ({ status, action, expected }) => {
    const result = nextPurchaseOrderStatus(status, action, neutral);
    if (expected === "invalid_transition" || expected === "has_receipts") expect(result).toEqual({ ok: false, reason: expected });
    else expect(result).toEqual({ ok: true, status: expected });
  });

  it("an unknown action is refused", () => {
    expect(nextPurchaseOrderStatus("draft", "teleport" as PurchaseOrderAction)).toEqual({ ok: false, reason: "invalid_transition" });
  });

  it("works without a context (defaults)", () => {
    expect(nextPurchaseOrderStatus("pending_approval", "approve")).toEqual({ ok: true, status: "approved" });
    expect(nextPurchaseOrderStatus("sent", "cancel")).toEqual({ ok: true, status: "cancelled" });
    expect(nextPurchaseOrderStatus("sent", "receive")).toEqual({ ok: true, status: "partially_received" });
  });
});

describe("approval rule: the submitter may not approve unless administrator", () => {
  it.each<[string, TransitionContext, { ok: boolean; reason?: string }]>([
    ["manager who submitted", { actorId: "u1", actorRole: "manager", submittedBy: "u1" }, { ok: false, reason: "approver_is_requester" }],
    ["another manager", { actorId: "u2", actorRole: "manager", submittedBy: "u1" }, { ok: true }],
    ["administrator who submitted", { actorId: "u1", actorRole: "administrator", submittedBy: "u1" }, { ok: true }],
    ["nobody recorded as submitter", { actorId: "u1", actorRole: "manager", submittedBy: null }, { ok: true }],
    ["an actor without id vs a submitter", { actorId: null, actorRole: "manager", submittedBy: "u1" }, { ok: true }],
  ])("%s", (_label, context, expected) => {
    const result = nextPurchaseOrderStatus("pending_approval", "approve", context);
    expect(result.ok).toBe(expected.ok);
    if (!result.ok) expect(result.reason).toBe(expected.reason);
    expect(canApprove(context)).toBe(expected.ok);
  });
});

describe("receive / cancel context", () => {
  it("receive is complete when every line is delivered", () => {
    expect(nextPurchaseOrderStatus("sent", "receive", { complete: true })).toEqual({ ok: true, status: "received" });
    expect(nextPurchaseOrderStatus("partially_received", "receive", { complete: true })).toEqual({ ok: true, status: "received" });
  });

  it("a sent order with a delivery cannot be cancelled", () => {
    expect(nextPurchaseOrderStatus("sent", "cancel", { hasReceipts: true })).toEqual({ ok: false, reason: "has_receipts" });
  });
});

describe("PO money and deliveries", () => {
  it.each([
    [{ quantity: 10, unitPriceExclTax: 22, vatRate: 17 }, { totalExclTax: 220, vatAmount: 37.4, totalInclTax: 257.4 }],
    [{ quantity: 40, unitPriceExclTax: 4.15, vatRate: 17 }, { totalExclTax: 166, vatAmount: 28.22, totalInclTax: 194.22 }],
    [{ quantity: 3, unitPriceExclTax: 0.335, vatRate: 17 }, { totalExclTax: 1.01, vatAmount: 0.17, totalInclTax: 1.18 }],
    [{ quantity: 2.125, unitPriceExclTax: 9.99, vatRate: 8 }, { totalExclTax: 21.23, vatAmount: 1.7, totalInclTax: 22.93 }],
    [{ quantity: 1, unitPriceExclTax: 0, vatRate: 17 }, { totalExclTax: 0, vatAmount: 0, totalInclTax: 0 }],
  ])("line %o → %o (rounded once per line)", (line, expected) => {
    expect(computeLineTotals(line)).toEqual(expected);
  });

  it("order totals are sums of the rounded lines", () => {
    const lines = [computeLineTotals({ quantity: 3, unitPriceExclTax: 0.335, vatRate: 17 }), computeLineTotals({ quantity: 3, unitPriceExclTax: 0.335, vatRate: 17 })];
    // Per line 1.01 + 1.01 = 2.02 (not 6 × 0.335 = 2.01 rounded once).
    expect(computeOrderTotals(lines)).toEqual({ totalExclTax: 2.02, totalVat: 0.34, totalInclTax: 2.36 });
    expect(computeOrderTotals([])).toEqual({ totalExclTax: 0, totalVat: 0, totalInclTax: 0 });
  });

  it("remaining / fully received", () => {
    expect(remainingOnLine({ quantity: 40, receivedQty: 25.5 })).toBe(14.5);
    expect(remainingOnLine({ quantity: 40, receivedQty: 41 })).toBe(0);
    expect(remainingOnLine({ quantity: 0.3, receivedQty: null })).toBe(0.3);
    expect(isFullyReceived([{ quantity: 1, receivedQty: 1 }, { quantity: 2, receivedQty: 2.5 }])).toBe(true);
    expect(isFullyReceived([{ quantity: 1, receivedQty: 1 }, { quantity: 2, receivedQty: 1.999 }])).toBe(false);
    expect(isFullyReceived([])).toBe(false);
  });

  it("PDF formatting: euros with a plain space and a comma; quantities by locale", () => {
    expect(formatEuros(1234.5)).toBe("1 234,50 €");
    expect(formatEuros(0.335 * 3)).toBe("1,01 €");
    expect(formatEuros(1234567.891)).toBe("1 234 567,89 €");
    expect(formatQuantity(12.5, "fr")).toBe("12,5");
    expect(formatQuantity(12.5, "en")).toBe("12.5");
    expect(formatQuantity(4.1625, "en")).toBe("4.163");
  });
});
