/**
 * M07/B7: lib/invoices/kind.ts — credit notes negative, missing kind = standard.
 */
import { describe, expect, it } from "vitest";

import { invoiceSign, isCreditNote, isStandardInvoice, NOT_CREDIT_NOTE_FILTER, signedByInvoiceKind, STANDARD_KIND_FILTER } from "@/lib/invoices/kind";

describe("invoice kinds", () => {
  it.each([
    [undefined, 1, false, true],
    [null, 1, false, true],
    [{}, 1, false, true],
    [{ invoiceKind: null }, 1, false, true],
    [{ invoiceKind: "standard" }, 1, false, true],
    [{ invoiceKind: "advance" }, 1, false, false],
    [{ invoiceKind: "progress" }, 1, false, false],
    [{ invoiceKind: "final" }, 1, false, false],
    [{ invoiceKind: "credit_note" }, -1, true, false],
  ])("%j → sign %i, credit %s, standard %s", (invoice, sign, credit, standard) => {
    expect(invoiceSign(invoice as never)).toBe(sign);
    expect(isCreditNote(invoice as never)).toBe(credit);
    expect(isStandardInvoice(invoice as never)).toBe(standard);
  });

  it("Mongo fragments", () => {
    expect(NOT_CREDIT_NOTE_FILTER).toEqual({ invoiceKind: { $ne: "credit_note" } });
    expect(STANDARD_KIND_FILTER).toEqual({ invoiceKind: { $in: [null, "standard"] } });
    expect(signedByInvoiceKind("$totalVat")).toEqual({ $cond: [{ $eq: ["$invoiceKind", "credit_note"] }, { $multiply: [-1, "$totalVat"] }, "$totalVat"] });
  });
});
