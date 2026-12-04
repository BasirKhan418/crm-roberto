/**
 * M07/F2 (agent A): lib/construction/ui-amendments.ts — editor lines ↔ PATCH bodies (comma decimals, euros → cents,
 * remove sent negative, signed modify), recipients parsing, suggested lines and the action bar.
 */
import { describe, expect, it } from "vitest";

import { amendmentLineSchema } from "@/validators/amendment.schema";
import { amendmentActionButtons, emptyLine, linesFromView, parseRecipients, suggestedLineBodies, toLineBodies, type EditorLine } from "@/lib/construction/ui-amendments";

const WI = "a".repeat(24);
const line = (partial: Partial<EditorLine>): EditorLine => ({ ...emptyLine(), ...partial });

describe("toLineBodies", () => {
  it("builds valid API lines (the API schema accepts every one)", () => {
    const result = toLineBodies([
      line({ action: "add", description: " Drain ", unit: "u", quantityText: "12", priceText: "100,50", vatText: "17" }),
      line({ action: "add", description: "No VAT typed", quantityText: "1,5", priceText: "0" }),
      line({ action: "remove", workItemId: WI, quantityText: "2,5" }),
      line({ action: "modify_quantity", workItemId: WI, quantityText: "-3" }),
      line({ action: "modify_quantity", workItemId: WI, quantityText: "+4" }),
    ]);
    expect(result).toEqual({
      ok: true,
      lines: [
        { action: "add", description: "Drain", unit: "u", quantityDelta: 12, unitPriceExclTax: 10050, vatRate: 17 },
        { action: "add", description: "No VAT typed", quantityDelta: 1.5, unitPriceExclTax: 0 },
        { action: "remove", workItemId: WI, quantityDelta: -2.5 },
        { action: "modify_quantity", workItemId: WI, quantityDelta: -3 },
        { action: "modify_quantity", workItemId: WI, quantityDelta: 4 },
      ],
    });
    if (result.ok) for (const body of result.lines) expect(amendmentLineSchema.safeParse(body).success).toBe(true);
  });

  it("stops at the first incomplete line with its field", () => {
    expect(toLineBodies([line({ action: "add", quantityText: "1", priceText: "1" })])).toMatchObject({ ok: false, index: 0, field: "description" });
    expect(toLineBodies([line({ action: "add", description: "x", quantityText: "0", priceText: "1" })])).toMatchObject({ ok: false, field: "quantityDelta" });
    expect(toLineBodies([line({ action: "add", description: "x", quantityText: "1", priceText: "1,234" })])).toMatchObject({ ok: false, field: "unitPriceExclTax" });
    expect(toLineBodies([line({ action: "add", description: "x", quantityText: "1", priceText: "1", vatText: "101" })])).toMatchObject({ ok: false, field: "vatRate" });
    expect(toLineBodies([line({ action: "remove", quantityText: "1" })])).toMatchObject({ ok: false, field: "workItemId" });
    expect(toLineBodies([line({ action: "remove", workItemId: WI, quantityText: "-1" })])).toMatchObject({ ok: false, field: "quantityDelta" });
    expect(toLineBodies([line({ action: "modify_quantity", workItemId: WI, quantityText: "0" })])).toMatchObject({ ok: false, field: "quantityDelta" });
  });
});

describe("linesFromView", () => {
  it("shows a removal as a positive quantity and prices in euros, French commas", () => {
    const lines = linesFromView(
      [
        { _id: "l1", action: "add", workItemId: null, description: "Drain", unit: "u", quantityDelta: 12.5, unitPriceExclTax: 10050, vatRate: 17 },
        { _id: "l2", action: "remove", workItemId: WI, description: "Paint", unit: "m²", quantityDelta: -2.5 },
        { _id: "l3", action: "add", workItemId: null, description: "No money (technician view)", unit: null, quantityDelta: 1 },
      ],
      "fr"
    );
    expect(lines.map(({ key, action, workItemId, description, quantityText, priceText, vatText }) => ({ key, action, workItemId, description, quantityText, priceText, vatText }))).toEqual([
      { key: "l1", action: "add", workItemId: "", description: "Drain", quantityText: "12,5", priceText: "100,5", vatText: "17" },
      { key: "l2", action: "remove", workItemId: WI, description: "", quantityText: "2,5", priceText: "", vatText: "" },
      { key: "l3", action: "add", workItemId: "", description: "No money (technician view)", quantityText: "1", priceText: "", vatText: "" },
    ]);
  });
});

describe("parseRecipients / suggestedLineBodies / amendmentActionButtons", () => {
  it("splits on comma, semicolon and spaces, lower-cases, dedupes; flags invalid addresses", () => {
    expect(parseRecipients("")).toEqual({ ok: true, emails: [] });
    expect(parseRecipients("A@x.lu, b@y.lu;a@x.lu  c@z.lu")).toEqual({ ok: true, emails: ["a@x.lu", "b@y.lu", "c@z.lu"] });
    expect(parseRecipients("a@x.lu, nope")).toEqual({ ok: false, invalid: ["nope"] });
  });

  it("suggested lines: blank rows skipped, quantity optional with comma, a row without description is refused", () => {
    expect(
      suggestedLineBodies([
        { key: "1", description: "Drain", unit: "u", quantityText: "2,5" },
        { key: "2", description: "", unit: "", quantityText: "" },
        { key: "3", description: "Extra", unit: "", quantityText: "" },
      ])
    ).toEqual({ ok: true, lines: [{ description: "Drain", unit: "u", quantity: 2.5 }, { description: "Extra" }] });
    expect(suggestedLineBodies([{ key: "1", description: "", unit: "m", quantityText: "1" }])).toEqual({ ok: false, index: 0 });
    expect(suggestedLineBodies([{ key: "1", description: "x", unit: "", quantityText: "1,2345" }])).toEqual({ ok: false, index: 0 });
  });

  it("action bar = allowed transitions ∩ rights (send needs financials)", () => {
    const all = { canManage: true, canEdit: true, canDelete: true, canViewFinancials: true };
    expect(amendmentActionButtons(["edit", "delete", "send", "cancel"], all)).toEqual({ send: true, cancel: true, reopen: false, remove: true, edit: true });
    expect(amendmentActionButtons(["send"], { ...all, canViewFinancials: false }).send).toBe(false);
    expect(amendmentActionButtons(["reopen", "cancel"], { ...all, canManage: false })).toEqual({ send: false, cancel: false, reopen: false, remove: false, edit: false });
  });
});
