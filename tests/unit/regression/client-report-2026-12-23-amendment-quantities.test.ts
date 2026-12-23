/**
 * Client list 23 Dec 2026 §3 and §4: the quantities around an amendment line (original, current, change, new total),
 * computed by the server and previewed the same way while typing; « Nouvel ordre de travail » in the company's words.
 */
import { describe, expect, it } from "vitest";

import { applyAmendment, type FinanceWorkItem } from "@/lib/construction/project-finance";
import { editedLineQuantities, emptyLine, showsCurrentQuantity, storedLineQuantities } from "@/lib/construction/ui-amendments";
import { translate } from "@/lib/i18n/messages";
import { createTermFormatter } from "@/lib/terminology-client";

const item = (partial: Partial<FinanceWorkItem> = {}): FinanceWorkItem =>
  ({ id: "w1", kind: "item", status: "active", source: "quote", contractQuantity: 100, originalContractQuantity: 100, unitPriceExclTax: 1000, vatRate: 17, completedQuantity: 0, invoicedQuantity: 0, ...partial }) as FinanceWorkItem;
const change = (quantityDelta: number, action: "modify_quantity" | "remove" = "modify_quantity") => ({ action, workItemId: "w1", description: "Dalle", unit: "m²", quantityDelta, unitPriceExclTax: 0, vatRate: 0 });

describe("applyAmendment quantities", () => {
  it("returns original, before and after; a new item has none", () => {
    const { lines } = applyAmendment({ workItems: [item()], lines: [change(20), { action: "add", description: "New", unit: "u", quantityDelta: 2, unitPriceExclTax: 500, vatRate: 17 }] });
    expect(lines[0]).toMatchObject({ originalQuantity: 100, quantityBefore: 100, quantityDelta: 20, quantityAfter: 120 });
    expect(lines[1]).toMatchObject({ originalQuantity: null, quantityBefore: null, quantityAfter: null });
  });

  it("an earlier amendment and two lines on the same item are chained", () => {
    const { lines } = applyAmendment({ workItems: [item({ contractQuantity: 120 })], lines: [change(-10, "remove"), change(5.5)] });
    expect(lines.map((line) => [line.originalQuantity, line.quantityBefore, line.quantityAfter])).toEqual([[100, 120, 110], [100, 110, 115.5]]);
  });
});

describe("what the screens show", () => {
  it("the live preview equals the server's figures", () => {
    const lines = [
      { ...emptyLine("remove"), workItemId: "w1", quantityText: "10" },
      { ...emptyLine("modify_quantity"), workItemId: "w1", quantityText: "+5,5" },
    ];
    const contract = { contractQuantity: 120, originalQuantity: 100 };
    expect(editedLineQuantities(lines, 0, contract)).toEqual({ original: 100, before: 120, delta: -10, after: 110 });
    expect(editedLineQuantities(lines, 1, contract)).toEqual({ original: 100, before: 110, delta: 5.5, after: 115.5 });
    expect(editedLineQuantities([{ ...lines[0], quantityText: "" }], 0, contract)).toMatchObject({ delta: 0, after: 120 });
    expect(editedLineQuantities([emptyLine("add")], 0, contract)).toBeNull();
    expect(editedLineQuantities(lines, 0, undefined)).toBeNull();
  });

  it("« Quantité actuelle » only when an amendment already changed it; an older signed line is never guessed", () => {
    expect(showsCurrentQuantity({ original: 100, before: 100, delta: 5, after: 105 })).toBe(false);
    expect(showsCurrentQuantity({ original: 100, before: 120, delta: 5, after: 125 })).toBe(true);
    expect(storedLineQuantities({ action: "modify_quantity", quantityDelta: 5 })).toBeNull();
    expect(storedLineQuantities({ action: "remove", quantityDelta: -5, originalQuantity: 10, quantityBefore: 10, quantityAfter: 5 })).toEqual({ original: 10, before: 10, delta: -5, after: 5 });
  });
});

describe("work order button", () => {
  it("names the company's own word for a task", () => {
    const terms = { task: { fr: "Ordre de travail", en: "Work order" }, tasks: { fr: "Ordres de travail", en: "Work orders" } };
    expect(createTermFormatter(terms, "fr").termLabel(translate("fr", "tasks.ui.newTask"), "task")).toMatch(/^Nouvel ordre de travail$/i);
    expect(createTermFormatter(null, "fr").termLabel(translate("fr", "tasks.ui.newTask"), "task")).toBe("Nouvelle tâche");
  });
});
