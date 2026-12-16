import { describe, expect, it } from "vitest";

import { retentionAfterCredits } from "@/lib/construction/project-finance";
import { retentionTotals } from "@/lib/construction/retention";

describe("retention after credit notes (client report 16 Dec 2026)", () => {
  it("reduces the retention in proportion to the TTC credited, rounded once", () => {
    expect(retentionAfterCredits(23_400, 468_000, 0)).toBe(23_400);
    expect(retentionAfterCredits(23_400, 468_000, 117_000)).toBe(17_550);
    expect(retentionAfterCredits(1_001, 30_000, 10_000)).toBe(667);
    expect(retentionAfterCredits(23_400, 468_000, 468_000)).toBe(0);
    expect(retentionAfterCredits(23_400, 468_000, 999_999)).toBe(0);
    expect(retentionAfterCredits(0, 468_000, 1_000)).toBe(0);
  });

  it("applies the credit notes per credited invoice in the project totals", () => {
    const invoices = [
      { id: "a", totalIncludingTax: 468_000, retention: { percent: 5, amount: 23_400, releasedAt: null } },
      { id: "b", totalIncludingTax: 100_000, retention: { percent: 5, amount: 5_000, releasedAt: new Date("2027-01-01") } },
    ];
    expect(retentionTotals(invoices)).toEqual({ withheld: 23_400, released: 5_000, total: 28_400 });
    expect(retentionTotals(invoices, [{ creditNoteOfInvoiceId: "a", totalIncludingTax: 117_000 }, { creditNoteOfInvoiceId: "zzz", totalIncludingTax: 1 }])).toEqual({
      withheld: 17_550,
      released: 5_000,
      total: 22_550,
    });
  });
});
