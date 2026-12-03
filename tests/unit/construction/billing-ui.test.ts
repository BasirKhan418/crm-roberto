/**
 * M07/F3: client-safe helpers of the Billing tab (lib/construction/billing-ui.ts). They only parse what the user typed
 * (comma decimals, euros → cents), format server amounts and derive presentation; no invoice maths.
 */
import { describe, expect, it } from "vitest";

import {
  addEmailChips,
  billingBarWidths,
  centsText,
  decimalText,
  formatCents,
  formatPercent,
  formatSignedCents,
  isValidEmail,
  paidStatusKey,
  parseEurosToCents,
  parsePercentText,
  parsePositiveQuantityText,
  parseVatRateText,
  schedulePercentTotal,
  splitEmailTokens,
  wizardPrefillOfEntry,
  wizardRequest,
} from "@/lib/construction/billing-ui";

const plain = (text: string) => text.replace(/[  ]/g, " ");

describe("parsing", () => {
  it("euros → integer cents, comma or dot, 2 decimals at most", () => {
    expect(parseEurosToCents("12,5")).toBe(1250);
    expect(parseEurosToCents("1 234.56")).toBe(123456);
    expect(parseEurosToCents("")).toBeNull();
    expect(parseEurosToCents("1,234")).toBeUndefined();
    expect(parseEurosToCents("abc")).toBeUndefined();
  });

  it("percent: 0 < v ≤ 100", () => {
    expect(parsePercentText("30")).toBe(30);
    expect(parsePercentText("12,5")).toBe(12.5);
    expect(parsePercentText("0")).toBeUndefined();
    expect(parsePercentText("100.01")).toBeUndefined();
    expect(parsePercentText(" ")).toBeNull();
  });

  it("VAT rate: 0 ≤ v ≤ 100; quantities > 0 with 3 decimals", () => {
    expect(parseVatRateText("0")).toBe(0);
    expect(parseVatRateText("17")).toBe(17);
    expect(parseVatRateText("101")).toBeUndefined();
    expect(parseVatRateText("")).toBeNull();
    expect(parsePositiveQuantityText("2,125")).toBe(2.125);
    expect(parsePositiveQuantityText("0")).toBeUndefined();
    expect(parsePositiveQuantityText("1.2345")).toBeUndefined();
    expect(parsePositiveQuantityText("")).toBeNull();
  });
});

describe("formatting", () => {
  it("cents in the user's locale, signed amendments, percents", () => {
    expect(plain(formatCents("fr", 1120000))).toBe("11 200,00 €");
    expect(formatCents("en", 1120000)).toBe("€11,200.00");
    expect(plain(formatSignedCents("fr", 120000))).toBe("+1 200,00 €");
    expect(formatSignedCents("en", -100000)).toBe("−€1,000.00");
    expect(formatSignedCents("en", 0)).toBe("+€0.00");
    expect(plain(formatPercent("fr", 45.5))).toBe("45,5 %");
    expect(formatPercent("en", Number.NaN)).toBe("0 %");
  });

  it("numbers back into inputs", () => {
    expect(decimalText(12.5, "fr")).toBe("12,5");
    expect(decimalText(30, "en")).toBe("30");
    expect(centsText(123450, "fr")).toBe("1234,50");
    expect(centsText(5, "en")).toBe("0.05");
  });

  it("paid status keys", () => {
    expect(paidStatusKey("paid")).toBe("paid");
    expect(paidStatusKey("partial_paid")).toBe("partial");
    expect(paidStatusKey("overdue")).toBe("overdue");
    expect(paidStatusKey("unpaid")).toBe("unpaid");
    expect(paidStatusKey("anything")).toBe("unpaid");
  });
});

describe("emails", () => {
  it("validates and splits pasted lists", () => {
    expect(isValidEmail(" Client@Example.LU ")).toBe(true);
    expect(isValidEmail("nope")).toBe(false);
    expect(splitEmailTokens("A@x.lu, b@y.lu;c@z.lu  a@x.lu")).toEqual(["a@x.lu", "b@y.lu", "c@z.lu"]);
  });

  it("adds chips without duplicates, keeps invalid tokens apart, caps at 10", () => {
    expect(addEmailChips(["a@x.lu"], "A@x.lu, bad, b@y.lu")).toEqual({ chips: ["a@x.lu", "b@y.lu"], invalid: ["bad"], overflow: false });
    const nine = Array.from({ length: 9 }, (_, index) => `u${index}@x.lu`);
    expect(addEmailChips(nine, "z1@x.lu z2@x.lu")).toEqual({ chips: [...nine, "z1@x.lu"], invalid: [], overflow: true });
  });
});

describe("wizard requests (no amount is computed: the server previews)", () => {
  it("advance percent / fixed, optional VAT", () => {
    expect(wizardRequest("advance_percent", "30")).toEqual({ kind: "advance", mode: "percent", value: 30 });
    expect(wizardRequest("advance_percent", "30", "8")).toEqual({ kind: "advance", mode: "percent", value: 30, vatRate: 8 });
    expect(wizardRequest("advance_fixed", "1 500,50")).toEqual({ kind: "advance", mode: "fixed", value: 150050 });
    expect(wizardRequest("advance_percent", "0")).toBeNull();
    expect(wizardRequest("advance_fixed", "0")).toBeNull();
    expect(wizardRequest("advance_percent", "30", "150")).toBeNull();
  });

  it("progress / final / full carry no parameter", () => {
    expect(wizardRequest("progress", "ignored")).toEqual({ kind: "progress" });
    expect(wizardRequest("final", "")).toEqual({ kind: "final" });
    expect(wizardRequest("full", "")).toEqual({ kind: "full" });
  });

  it("schedule entry → prefill (mirrors the issue route's requestOfEntry)", () => {
    expect(wizardPrefillOfEntry({ type: "advance", mode: "percent", value: 30 }, "fr")).toEqual({ kind: "advance_percent", valueText: "30" });
    expect(wizardPrefillOfEntry({ type: "fixed", mode: "fixed", value: 250000 }, "fr")).toEqual({ kind: "advance_fixed", valueText: "2500,00" });
    expect(wizardPrefillOfEntry({ type: "advance", mode: "fixed", value: null }, "en")).toEqual({ kind: "advance_fixed", valueText: "0.00" });
    expect(wizardPrefillOfEntry({ type: "advance", mode: "percent", value: null }, "en")).toEqual({ kind: "advance_percent", valueText: "0" });
    expect(wizardPrefillOfEntry({ type: "progress", mode: "from_progress", value: null }, "en")).toEqual({ kind: "progress", valueText: "" });
    expect(wizardPrefillOfEntry({ type: "final", mode: "from_progress", value: null }, "en")).toEqual({ kind: "final", valueText: "" });
  });
});

describe("presentation", () => {
  it("stacked bar widths from the server's I / WNI / CT", () => {
    expect(billingBarWidths({ CT: 1120000, I: 902143, WNI: 0 })).toEqual({ invoiced: (902143 / 1120000) * 100, completedNotInvoiced: 0, remaining: 100 - (902143 / 1120000) * 100 });
    expect(billingBarWidths({ CT: 1000000, I: 400000, WNI: 100000 })).toEqual({ invoiced: 40, completedNotInvoiced: 10, remaining: 50 });
    expect(billingBarWidths({ CT: 0, I: 0, WNI: 0 })).toEqual({ invoiced: 0, completedNotInvoiced: 0, remaining: 0 });
    expect(billingBarWidths({ CT: 1000, I: 1200, WNI: 500 })).toEqual({ invoiced: 100, completedNotInvoiced: 0, remaining: 0 });
  });

  it("total % of percentage advances (skipped and non-percent excluded)", () => {
    expect(
      schedulePercentTotal([
        { type: "advance", mode: "percent", value: 30, status: "issued" },
        { type: "advance", mode: "percent", value: 20.555, status: "planned" },
        { type: "advance", mode: "percent", value: 50, status: "skipped" },
        { type: "advance", mode: "fixed", value: 100000, status: "planned" },
        { type: "progress", mode: "from_progress", value: null },
        { type: "advance", mode: "percent", value: null },
      ])
    ).toBe(50.56);
  });
});
