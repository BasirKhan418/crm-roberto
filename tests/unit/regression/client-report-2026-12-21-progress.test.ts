/**
 * Client spec 21 Dec 2026 §3.1 / §3.4 (CH1, CH4): progress in quantities and the extra-work report.
 *  - « + quantité du jour »: 10 then 20 on a 120 m² line → 30 done, 90 remaining, 25 %;
 *  - lump-sum lines (forfait / ens / no quantity) are entered in %;
 *  - overrun: 130 m² for 120 planned is flagged (allowed), blocked when the project forbids it;
 *  - the history shows what each day added (« +20 m² »);
 *  - « Transformer en avenant »: an overrun line becomes « modify_quantity » on its work item, a new line an « add »
 *    line with the report's price; lines without a quantity are skipped.
 */
import { describe, expect, it } from "vitest";

import { amendmentLinesFromReport, suggestedLineBodies, suggestedLineTotal } from "@/lib/construction/ui-amendments";
import { checkProgressInput, defaultInputMode, historyDeltas, isLumpSum, progressFigures } from "@/lib/construction/ui-progress";

const line = { contractQuantity: 120, invoicedQuantity: 0, allowOverrun: true };

describe("CH1 — progress in quantities", () => {
  it("10 then 20 m² today → 30 done / 90 remaining / 25 %", () => {
    const first = checkProgressInput({ ...line, completedQuantity: 0, mode: "today", text: "10" });
    expect(first).toMatchObject({ state: "ok", cumulativeQuantity: 10, send: { mode: "quantity", value: 10 } });
    const second = checkProgressInput({ ...line, completedQuantity: 10, mode: "today", text: "20" });
    expect(second).toMatchObject({ state: "ok", cumulativeQuantity: 30, cumulativePercent: 25, send: { mode: "quantity", value: 30 } });
    expect(progressFigures({ unit: "m²", contractQuantity: 120, completedQuantity: 30, completedPercent: 25 })).toEqual({ planned: 120, done: 30, remaining: 90, percent: 25, lumpSum: false, overrun: false });
  });

  it("« + 0 » today sends nothing; comma decimals are accepted", () => {
    expect(checkProgressInput({ ...line, completedQuantity: 10, mode: "today", text: "0" })).toEqual({ state: "empty" });
    expect(checkProgressInput({ ...line, completedQuantity: 10, mode: "today", text: "2,5" })).toMatchObject({ state: "ok", cumulativeQuantity: 12.5 });
  });

  it("measured lines open on today's quantity, lump sums on %", () => {
    expect(defaultInputMode({ unit: "m²", contractQuantity: 120 })).toBe("today");
    for (const unit of ["ft", "Fft", "forfait", "ens", "PM", "gl"]) expect(isLumpSum(unit, 1)).toBe(unit !== "gl");
    expect(defaultInputMode({ unit: "m²", contractQuantity: 0 })).toBe("percent");
    expect(defaultInputMode({ unit: "forfait", contractQuantity: 1 })).toBe("percent");
  });

  it("overrun: 130 m² for 120 planned is flagged; blocked when the project forbids it", () => {
    expect(checkProgressInput({ ...line, completedQuantity: 120, mode: "today", text: "10" })).toMatchObject({ state: "ok", overrun: true, cumulativeQuantity: 130 });
    expect(progressFigures({ unit: "m²", contractQuantity: 120, completedQuantity: 130, completedPercent: 108.33 })).toMatchObject({ remaining: 0, overrun: true });
    expect(checkProgressInput({ ...line, allowOverrun: false, completedQuantity: 120, mode: "today", text: "10" })).toEqual({ state: "invalid", messageKey: "progress.ui.overrunBlocked" });
  });

  it("history (newest first) shows each day's addition; a correction is negative", () => {
    const entries = [{ cumulativeQuantity: 28 }, { cumulativeQuantity: 30 }, { cumulativeQuantity: 10 }];
    expect(historyDeltas(entries, true)).toEqual([-2, 20, 10]);
    expect(historyDeltas(entries, false)).toEqual([-2, 20, null]);
  });
});

describe("CH4 — extra-work report → amendment", () => {
  const report = [
    { description: "Dépassement — Membrane bitumineuse", unit: "m²", quantity: 10, unitPriceExclTax: 2450, catalogueItemId: null, workItemId: "64b000000000000000000001" },
    { description: "Relevé supplémentaire", unit: "ml", quantity: 12, unitPriceExclTax: 1800, catalogueItemId: "64b000000000000000000002", workItemId: null },
    { description: "Sans quantité", unit: null, quantity: null, unitPriceExclTax: null, catalogueItemId: null, workItemId: null },
  ];

  it("overrun → modify_quantity on its work item, new work → add at the report's price, empty lines skipped", () => {
    expect(amendmentLinesFromReport(report)).toEqual([
      { action: "modify_quantity", workItemId: "64b000000000000000000001", quantityDelta: 10 },
      { action: "add", description: "Relevé supplémentaire", unit: "ml", quantityDelta: 12, unitPriceExclTax: 1800 },
    ]);
  });

  it("totals per line in cents; prices are left out of the report body without the right", () => {
    expect(suggestedLineTotal({ quantityText: "12", priceText: "18,00" })).toBe(21600);
    const form = [{ key: "a", description: "Relevé", unit: "ml", quantityText: "12", priceText: "18,00", catalogueItemId: "64b000000000000000000002", workItemId: "" }];
    const priced = suggestedLineBodies(form, { withPrices: true });
    expect(priced).toEqual({ ok: true, lines: [{ description: "Relevé", unit: "ml", quantity: 12, unitPriceExclTax: 1800, catalogueItemId: "64b000000000000000000002" }] });
    const hidden = suggestedLineBodies(form, { withPrices: false });
    expect(hidden.ok && hidden.lines[0]).not.toHaveProperty("unitPriceExclTax");
    expect(suggestedLineBodies([{ ...form[0], priceText: "abc" }], { withPrices: true })).toEqual({ ok: false, index: 0 });
  });
});
