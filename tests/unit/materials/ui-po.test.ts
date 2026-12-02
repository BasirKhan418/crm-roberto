/**
 * M06/F2: purchase-order UI helpers (lib/materials/ui-po.ts): action bar from the B4 state machine + rights (approve
 * disabled for the submitter who is not an administrator), sorting by expected day, recipients, lines body and the
 * delivery plan.
 */
import { describe, expect, it } from "vitest";

import type { PurchaseOrderStatus } from "@/lib/materials/constants";
import {
  addRecipient,
  availablePoActions,
  buildPoLinesBody,
  buildReceiptPlan,
  canEditPoLines,
  orderedRiskFlags,
  parseRecipients,
  receiptCompletesOrder,
  sortByExpectedDate,
  userMayApprove,
  type PoActionContext,
  type PoLineDraft,
} from "@/lib/materials/ui-po";

const full = { canEdit: true, canManage: true, canDelete: true };
const ctx = (status: PurchaseOrderStatus, extra: Partial<PoActionContext> = {}): PoActionContext => ({
  status,
  hasReceipts: false,
  submittedById: null,
  userId: "me",
  role: "manager",
  rights: full,
  ...extra,
});
const names = (context: PoActionContext) => availablePoActions(context).map((entry) => entry.action);

describe("availablePoActions", () => {
  it.each([
    ["draft", ["submit", "cancel", "delete"]],
    ["pending_approval", ["approve", "reject", "cancel"]],
    ["approved", ["send", "cancel"]],
    ["sent", ["resend", "receive", "close_short", "cancel"]],
    ["partially_received", ["receive", "close_short"]],
    ["received", []],
    ["cancelled", []],
  ] as const)("%s with every right → %j", (status, expected) => {
    expect(names(ctx(status))).toEqual(expected);
  });

  it("a sent order with deliveries can no longer be cancelled", () => {
    expect(names(ctx("sent", { hasReceipts: true }))).toEqual(["resend", "receive", "close_short"]);
  });

  it("rights filter the bar: edit-only users never see approve / reject / close short / delete", () => {
    const rights = { canEdit: true, canManage: false, canDelete: false };
    expect(names(ctx("pending_approval", { rights }))).toEqual(["cancel"]);
    expect(names(ctx("draft", { rights }))).toEqual(["submit", "cancel"]);
    expect(names(ctx("sent", { rights }))).toEqual(["resend", "receive", "cancel"]);
  });

  it("view-only users get no action", () => {
    expect(names(ctx("draft", { rights: { canEdit: false, canManage: false, canDelete: false } }))).toEqual([]);
  });

  it("the submitter (not administrator) sees approve disabled with the reason; an administrator may approve their own", () => {
    const own = availablePoActions(ctx("pending_approval", { submittedById: "me", role: "manager" }));
    expect(own.find((entry) => entry.action === "approve")).toEqual({ action: "approve", disabledReason: "approver_is_requester" });
    const admin = availablePoActions(ctx("pending_approval", { submittedById: "me", role: "administrator" }));
    expect(admin.find((entry) => entry.action === "approve")).toEqual({ action: "approve", disabledReason: null });
    const other = availablePoActions(ctx("pending_approval", { submittedById: "someone-else" }));
    expect(other.find((entry) => entry.action === "approve")?.disabledReason).toBeNull();
  });

  it("userMayApprove mirrors the server rule", () => {
    expect(userMayApprove({ userId: "me", role: "manager", submittedById: "me" })).toBe(false);
    expect(userMayApprove({ userId: "me", role: "administrator", submittedById: "me" })).toBe(true);
    expect(userMayApprove({ userId: "me", role: "manager", submittedById: null })).toBe(true);
  });

  it("lines are editable only in draft with edit", () => {
    expect(canEditPoLines("draft", true)).toBe(true);
    expect(canEditPoLines("draft", false)).toBe(false);
    expect(canEditPoLines("pending_approval", true)).toBe(false);
  });
});

describe("sortByExpectedDate / orderedRiskFlags", () => {
  const rows = [
    { number: "BC-2026-003", expectedDeliveryDate: null },
    { number: "BC-2026-002", expectedDeliveryDate: "2026-12-10" },
    { number: "BC-2026-001", expectedDeliveryDate: "2026-12-05" },
    { number: "BC-2026-004", expectedDeliveryDate: "2026-12-05" },
  ];

  it("ascending / descending, orders without a date last, ties by number, input untouched", () => {
    expect(sortByExpectedDate(rows, "asc").map((row) => row.number)).toEqual(["BC-2026-001", "BC-2026-004", "BC-2026-002", "BC-2026-003"]);
    expect(sortByExpectedDate(rows, "desc").map((row) => row.number)).toEqual(["BC-2026-002", "BC-2026-001", "BC-2026-004", "BC-2026-003"]);
    expect(rows[0].number).toBe("BC-2026-003");
  });

  it("risk flags in a stable order", () => {
    expect(orderedRiskFlags(["needed_before_expected", "overdue"])).toEqual(["overdue", "needed_before_expected"]);
    expect(orderedRiskFlags(null)).toEqual([]);
  });
});

describe("recipients", () => {
  it("splits on commas, semicolons, spaces; lower-cases; removes duplicates; reports invalid ones", () => {
    expect(parseRecipients("A@x.lu, b@y.lu;a@x.lu  nope")).toEqual({ valid: ["a@x.lu", "b@y.lu"], invalid: ["nope"] });
    expect(parseRecipients("")).toEqual({ valid: [], invalid: [] });
  });

  it("addRecipient refuses invalid, duplicates and an 11th address", () => {
    expect(addRecipient([], "x@y.lu")).toEqual(["x@y.lu"]);
    expect(addRecipient(["x@y.lu"], "X@Y.lu")).toBeNull();
    expect(addRecipient([], "bad")).toBeNull();
    const ten = Array.from({ length: 10 }, (_, index) => `p${index}@y.lu`);
    expect(addRecipient(ten, "new@y.lu")).toBeNull();
  });
});

describe("buildPoLinesBody", () => {
  const row = (patch: Partial<PoLineDraft> = {}): PoLineDraft => ({
    key: "k",
    materialId: "a".repeat(24),
    materialName: "Cement",
    unit: "kg",
    requirementId: null,
    quantityText: "12,5",
    unitPriceText: "3,40",
    vatRateText: "17",
    ...patch,
  });

  it("reads French and English decimals; the price only for cost viewers", () => {
    expect(buildPoLinesBody([row()], true)).toEqual({ ok: true, lines: [{ materialId: "a".repeat(24), requirementId: null, quantity: 12.5, unitPriceExclTax: 3.4, vatRate: 17 }] });
    expect(buildPoLinesBody([row({ quantityText: "12.5" })], false)).toEqual({ ok: true, lines: [{ materialId: "a".repeat(24), requirementId: null, quantity: 12.5, vatRate: 17 }] });
  });

  it("empty price / VAT keep the material defaults (keys omitted)", () => {
    const result = buildPoLinesBody([row({ unitPriceText: "", vatRateText: "" })], true);
    expect(result).toEqual({ ok: true, lines: [{ materialId: "a".repeat(24), requirementId: null, quantity: 12.5 }] });
  });

  it("errors keyed like the API with i18n keys", () => {
    const result = buildPoLinesBody([row(), row({ quantityText: "0", unitPriceText: "1,234", vatRateText: "120" })], true);
    expect(result).toEqual({
      ok: false,
      errors: {
        "lines.1.quantity": "materials.validation.invalidQuantity",
        "lines.1.unitPriceExclTax": "materials.validation.invalidAmount",
        "lines.1.vatRate": "materials.validation.invalidVatRate",
      },
    });
    expect(buildPoLinesBody([], true)).toEqual({ ok: false, errors: { lines: "purchaseOrders.validation.linesRequired" } });
  });
});

describe("buildReceiptPlan / receiptCompletesOrder", () => {
  const lines = [
    { _id: "l1", quantity: 10, receivedQty: 4 },
    { _id: "l2", quantity: 2.5, receivedQty: 0 },
  ];

  it("skips empty and zero lines; reads 12,5 and 12.5", () => {
    expect(buildReceiptPlan(lines, { l1: "6", l2: "" }, false)).toEqual({ ok: true, lines: [{ lineId: "l1", quantity: 6 }], overDelivery: false });
    expect(buildReceiptPlan(lines, { l1: "0", l2: "2,5" }, false)).toEqual({ ok: true, lines: [{ lineId: "l2", quantity: 2.5 }], overDelivery: false });
  });

  it("nothing entered → empty; invalid text → invalid", () => {
    expect(buildReceiptPlan(lines, {}, false)).toEqual({ ok: false, errors: { _form: "empty" } });
    expect(buildReceiptPlan(lines, { l1: "abc" }, false)).toEqual({ ok: false, errors: { l1: "invalid" } });
  });

  it("over-delivery refused without manage, flagged with manage", () => {
    expect(buildReceiptPlan(lines, { l1: "7" }, false)).toEqual({ ok: false, errors: { l1: "over" } });
    expect(buildReceiptPlan(lines, { l1: "7" }, true)).toEqual({ ok: true, lines: [{ lineId: "l1", quantity: 7 }], overDelivery: true });
  });

  it("completes the order only when every line is fully delivered afterwards", () => {
    expect(receiptCompletesOrder(lines, [{ lineId: "l1", quantity: 6 }])).toBe(false);
    expect(receiptCompletesOrder(lines, [{ lineId: "l1", quantity: 6 }, { lineId: "l2", quantity: 2.5 }])).toBe(true);
  });
});
