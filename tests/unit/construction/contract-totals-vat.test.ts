import { describe, expect, it } from "vitest";

import { contractTotalsOf } from "@/db/repository/amendment";
import type { FinanceWorkItem } from "@/lib/construction/project-finance";

/** Client list 23 Dec 2026 §2, browser test: the contract incl. VAT of the amendment screen was 0,02 € above the signed quote. */
const item = (unitPriceExclTax: number, contractQuantity: number, vatRate = 17) => ({ id: `${unitPriceExclTax}`, kind: "item", status: "active", unitPriceExclTax, contractQuantity, vatRate }) as unknown as FinanceWorkItem;
const boq = Array.from({ length: 16 }, (_, index) => item(733 + index * 137, (index + 1) * 10));

describe("contract totals incl. VAT", () => {
  it("equals the signed quote to the cent (16 articles)", () => {
    expect(contractTotalsOf(boq)).toEqual({ exclTax: 2860080, inclTax: 3346294 });
  });
  it("two rates: VAT once per rate", () => {
    expect(contractTotalsOf([item(103, 1), item(103, 1), item(103, 1, 3), item(103, 1, 3)])).toEqual({ exclTax: 412, inclTax: 412 + 35 + 6 });
  });
  it("after an accepted amendment: the quote plus the amendment, both as signed", () => {
    const changed = boq.map((wi, index) => (index === 4 ? { ...wi, contractQuantity: 70 } : wi));
    const amendment = { lines: [{ vatRate: 17, totalExclTax: 25620 }], totals: { netExclTax: 25620, netInclTax: 25620 + 4355 } };
    expect(contractTotalsOf(changed, [amendment])).toEqual({ exclTax: 2885700, inclTax: 3346294 + 29975 });
  });
});
