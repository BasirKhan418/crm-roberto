/**
 * M07-D22: the advance guard also checks the work still billable BY QUANTITY (uninvoicedWorkOf). Reproducer of the
 * Wave 3 finding: a credit note by amount lowers WB but not invoicedQuantity (D10), so CT − WB alone let an advance in
 * that later progress / final invoices could never fully recover.
 */
import { describe, expect, it } from "vitest";

import {
  buildAdvanceInvoice,
  buildProgressInvoice,
  computeProjectFinancials,
  FinanceError,
  uninvoicedWorkOf,
  type FinanceWorkItem,
} from "@/lib/construction/project-finance";

const wi1: FinanceWorkItem = { id: "wi1", number: "1.1", description: "Waterproofing", unit: "m²", contractQuantity: 100, unitPriceExclTax: 10000, vatRate: 17, originalContractQuantity: 100, source: "quote", completedQuantity: 50, invoicedQuantity: 50 };

describe("M07-D22 advance guard after a credit note by amount", () => {
  // Contract 10,000.00; progress 50 % billed 5,000.00; credit note BY AMOUNT 2,000.00 on it (invoicedQuantity stays 50).
  const financials = computeProjectFinancials({
    workItems: [wi1],
    amendments: [],
    invoices: [{ id: "p1", invoiceKind: "progress", totalExcludingTax: 500000, totalIncludingTax: 585000, progressLines: [{ thisAmountExclTax: 500000 }] }],
    creditNotes: [{ id: "cn1", invoiceKind: "credit_note", creditNoteOfInvoiceId: "p1", totalExcludingTax: 200000, totalIncludingTax: 234000 }],
    payments: [],
  });

  it("WB is net of the credit (3,000.00) but only 5,000.00 of work can still be billed", () => {
    expect([financials.CT, financials.WB]).toEqual([1000000, 300000]);
    expect(uninvoicedWorkOf(financials)).toBe(500000);
  });

  it("the old CT − WB limit alone accepts 7,000.00 (the bug); with uninvoicedWork it is refused", () => {
    const base = { CT: financials.CT, ADV: 0, WB: financials.WB, REC: 0, mode: "fixed" as const, value: 700000, vatRate: 17 };
    expect(buildAdvanceInvoice(base).amountExclTax).toBe(700000);
    expect(() => buildAdvanceInvoice({ ...base, uninvoicedWork: uninvoicedWorkOf(financials) })).toThrow(FinanceError);
    try {
      buildAdvanceInvoice({ ...base, uninvoicedWork: uninvoicedWorkOf(financials) });
    } catch (error) {
      expect((error as FinanceError).code).toBe("ADVANCE_EXCEEDS_CONTRACT");
    }
  });

  it("an advance up to the billable work (5,000.00) is accepted and the final invoice recovers all of it", () => {
    const advance = buildAdvanceInvoice({ CT: financials.CT, ADV: 0, WB: financials.WB, REC: 0, uninvoicedWork: uninvoicedWorkOf(financials), mode: "fixed", value: 500000, vatRate: 17 });
    expect(advance.amountExclTax).toBe(500000);
    const final = buildProgressInvoice({ workItems: [{ ...wi1, completedQuantity: 100 }], CT: financials.CT, ADV: 500000, REC: 0, recoveryMode: "prorata", isFinal: true });
    expect(final.recovery).toBe(500000);
  });

  it("uninvoicedWork never goes below 0 per item and is ignored when not finite (old callers)", () => {
    const over = computeProjectFinancials({ workItems: [{ ...wi1, invoicedQuantity: 120 }], amendments: [], invoices: [], creditNotes: [], payments: [] });
    expect(uninvoicedWorkOf(over)).toBe(0);
    expect(buildAdvanceInvoice({ CT: 1000000, ADV: 0, mode: "percent", value: 30, vatRate: 17, uninvoicedWork: Number.NaN }).amountExclTax).toBe(300000);
  });
});
