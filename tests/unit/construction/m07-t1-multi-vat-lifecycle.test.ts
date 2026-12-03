/**
 * M07/T1: a multi-VAT project (17 % + 8 % + 3 %) through its whole life, every number to the cent (computed by hand
 * from §5, cents, M07-D1): advance 30 % at the dominant rate → progress #1 (recovery split per rate, the last rate
 * takes the remainder) → credit note by amount split like the original's VAT bases → progress #2 → final. Then the
 * §5 symbols after the final invoice with the credit note (D10: a credit by amount does not reduce invoicedQuantity, so
 * R = WNI = the credited amount).
 *
 * Work items: A 100 m² × 100.00 € @17 % (1,000,000) · B 8 u × 120.00 € @8 % (96,000) · C 35.5 m² × 22.50 € @3 %
 * (79,875) → CT = 1,175,875.
 */
import { describe, expect, it } from "vitest";

import {
  buildAdvanceInvoice,
  buildCreditNote,
  buildProgressInvoice,
  computeProjectFinancials,
  contractTotalFromWorkItems,
  dominantVatRate,
  invoiceVatBases,
  vatOf,
  type FinanceInvoice,
  type FinanceWorkItem,
  type ProgressInvoice,
} from "@/lib/construction/project-finance";

const ITEMS: FinanceWorkItem[] = [
  { id: "A", source: "quote", originalContractQuantity: 100, contractQuantity: 100, unitPriceExclTax: 10000, vatRate: 17, completedQuantity: 0, invoicedQuantity: 0 },
  { id: "B", source: "quote", originalContractQuantity: 8, contractQuantity: 8, unitPriceExclTax: 12000, vatRate: 8, completedQuantity: 0, invoicedQuantity: 0 },
  { id: "C", source: "quote", originalContractQuantity: 35.5, contractQuantity: 35.5, unitPriceExclTax: 2250, vatRate: 3, completedQuantity: 0, invoicedQuantity: 0 },
];

const withCompleted = (items: FinanceWorkItem[], completed: Record<string, number>): FinanceWorkItem[] => items.map((wi) => ({ ...wi, completedQuantity: completed[wi.id] ?? wi.completedQuantity }));
const applyInvoiced = (items: FinanceWorkItem[], inv: ProgressInvoice) => {
  const after = new Map(inv.progressLines.map((line) => [line.workItemId, line.cumulativeQuantity]));
  return items.map((wi) => (after.has(wi.id) ? { ...wi, invoicedQuantity: after.get(wi.id)! } : wi));
};
const doc = (id: string, inv: ProgressInvoice, kind: "progress" | "final"): FinanceInvoice => ({
  id,
  invoiceKind: kind,
  totalExcludingTax: inv.totals.totalExcludingTax,
  totalIncludingTax: inv.totals.totalIncludingTax,
  progressLines: inv.progressLines,
  advanceRecovery: { amountExclTax: inv.recovery },
});
const rows = (inv: { vatByRate: Array<{ vatRate: number; amountExclTax: number; vatAmount: number }> }) => inv.vatByRate.map((row) => [row.vatRate, row.amountExclTax, row.vatAmount]);

function expectConsistent(inv: ProgressInvoice) {
  expect(inv.recoveryByRate.reduce((sum, row) => sum + row.amountExclTax, 0)).toBe(inv.recovery);
  expect(inv.vatByRate.reduce((sum, row) => sum + row.amountExclTax, 0)).toBe(inv.totals.totalExcludingTax);
  expect(inv.totals.totalExcludingTax).toBe(inv.workBilled - inv.recovery);
  for (const row of inv.vatByRate) expect(row.vatAmount).toBe(vatOf(row.amountExclTax, row.vatRate));
  expect(inv.totals.totalIncludingTax).toBe(inv.totals.totalExcludingTax + inv.totals.totalVat);
}

describe("multi-VAT project (17 % + 8 % + 3 %), every invoice to the cent", () => {
  const CT = contractTotalFromWorkItems(ITEMS);
  const vatRate = dominantVatRate(ITEMS);
  const advance = buildAdvanceInvoice({ CT, ADV: 0, mode: "percent", value: 30, vatRate });

  let items = withCompleted(ITEMS, { A: 40, B: 3, C: 10 });
  const p1 = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC: 0, recoveryMode: "prorata", isFinal: false });
  items = applyInvoiced(items, p1);
  const p1Bases = invoiceVatBases({ invoiceKind: "progress", progressLines: p1.progressLines, advanceRecovery: { vatByRate: p1.recoveryByRate } });
  const credit = buildCreditNote({ original: { invoiceKind: "progress", totalExcludingTax: p1.totals.totalExcludingTax, vatByRate: p1Bases, progressLines: p1.progressLines }, amountExclTax: 10000 });

  items = withCompleted(items, { A: 75, B: 8, C: 35.5 });
  const p2 = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC: p1.recovery, recoveryMode: "prorata", isFinal: false });
  items = withCompleted(applyInvoiced(items, p2), { A: 100 });
  const final = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC: p1.recovery + p2.recovery, recoveryMode: "prorata", isFinal: true });
  items = applyInvoiced(items, final);

  it("CT 11,758.75; the advance takes the dominant rate (17 %): 3,527.63 + 599.70 = 4,127.33", () => {
    expect(CT).toBe(1175875);
    expect(vatRate).toBe(17);
    expect(advance.totals).toEqual({ totalExcludingTax: 352763, totalVat: 59970, totalIncludingTax: 412733 });
  });

  it("progress #1: work 4,585.00, recovery 1,375.50 split 67.50 / 108.00 / 1,200.00 → 3,209.50 / 500.89 / 3,710.39", () => {
    expect(p1.workBilled).toBe(458500);
    expect(p1.recovery).toBe(137550);
    expect(rows({ vatByRate: p1.recoveryByRate })).toEqual([
      [3, 6750, 203],
      [8, 10800, 864],
      [17, 120000, 20400],
    ]);
    expect(rows(p1)).toEqual([
      [3, 15750, 473],
      [8, 25200, 2016],
      [17, 280000, 47600],
    ]);
    expect(p1.totals).toEqual({ totalExcludingTax: 320950, totalVat: 50089, totalIncludingTax: 371039 });
    expectConsistent(p1);
    expect(p1Bases).toEqual([
      { vatRate: 3, amountExclTax: 15750 },
      { vatRate: 8, amountExclTax: 25200 },
      { vatRate: 17, amountExclTax: 280000 },
    ]);
  });

  it("credit note 100.00 by amount on progress #1: split 4.91 / 7.85 / 87.24 (last rate takes the remainder) → 100.00 / 15.61 / 115.61", () => {
    expect(rows(credit)).toEqual([
      [3, 491, 15],
      [8, 785, 63],
      [17, 8724, 1483],
    ]);
    expect(credit.totals).toEqual({ totalExcludingTax: 10000, totalVat: 1561, totalIncludingTax: 11561 });
    expect(credit.quantityReductions).toEqual([]);
  });

  it("progress #2: work 4,673.75, recovery 1,402.13 split 172.13 / 180.00 / 1,050.00 → 3,271.62 / 462.15 / 3,733.77", () => {
    expect(p2.workBilled).toBe(467375);
    expect(p2.recovery).toBe(140213);
    expect(rows({ vatByRate: p2.recoveryByRate }).map(([rate, amount]) => [rate, amount])).toEqual([
      [3, 17213],
      [8, 18000],
      [17, 105000],
    ]);
    expect(rows(p2)).toEqual([
      [3, 40162, 1205],
      [8, 42000, 3360],
      [17, 245000, 41650],
    ]);
    expect(p2.totals).toEqual({ totalExcludingTax: 327162, totalVat: 46215, totalIncludingTax: 373377 });
    expectConsistent(p2);
  });

  it("final: remaining 2,500.00 (17 % only) − the whole remaining advance 750.00 → 1,750.00 / 297.50 / 2,047.50", () => {
    expect(final.workBilled).toBe(250000);
    expect(final.recovery).toBe(75000);
    expect(rows(final)).toEqual([[17, 175000, 29750]]);
    expect(final.totals).toEqual({ totalExcludingTax: 175000, totalVat: 29750, totalIncludingTax: 204750 });
    expectConsistent(final);
  });

  it("Σ invoices HT = CT; Σ VAT per rate = Σ of each invoice's rounded VAT (17 %: 1,789.70 · 8 %: 53.76 · 3 %: 16.78)", () => {
    const all = [advance, p1, p2, final];
    expect(all.reduce((sum, inv) => sum + inv.totals.totalExcludingTax, 0)).toBe(CT);
    const vatPerRate = new Map<number, number>();
    for (const inv of all) for (const row of inv.vatByRate) vatPerRate.set(row.vatRate, (vatPerRate.get(row.vatRate) ?? 0) + row.vatAmount);
    expect([...vatPerRate.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [3, 1678],
      [8, 5376],
      [17, 178970],
    ]);
    expect(all.reduce((sum, inv) => sum + inv.totals.totalVat, 0)).toBe(186024);
  });

  it("§5 symbols after the final with the 100.00 credit by amount: I = CT − 100.00, R = WNI = 100.00, REC = ADV, OUT from payments", () => {
    const invoices: FinanceInvoice[] = [
      { id: "adv", invoiceKind: "advance", totalExcludingTax: advance.totals.totalExcludingTax, totalIncludingTax: advance.totals.totalIncludingTax },
      doc("p1", p1, "progress"),
      doc("p2", p2, "progress"),
      doc("fin", final, "final"),
    ];
    const creditNotes: FinanceInvoice[] = [{ id: "cn", invoiceKind: "credit_note", creditNoteOfInvoiceId: "p1", totalExcludingTax: credit.totals.totalExcludingTax, totalIncludingTax: credit.totals.totalIncludingTax }];
    const payments = [
      { invoiceId: "adv", amount: 412733 },
      { invoiceId: "p1", amount: 371039 - 11561 },
      { invoiceId: "p2", amount: 373377 },
    ];
    const f = computeProjectFinancials({ workItems: items, amendments: [], invoices, creditNotes, payments });
    expect(f).toMatchObject({
      C0: 1175875,
      A: 0,
      CT: 1175875,
      W: 1175875,
      ADV: 352763,
      REC: 352763,
      WB: 1165875,
      I: 1165875,
      INV_TTC: 1350338,
      PAID: 412733 + 359478 + 373377,
      OUT: 204750,
      R: 10000,
      WNI: 10000,
      percentComplete: 100,
    });
    // I = Σ issued HT − Σ credit notes HT; INV_TTC likewise.
    expect(f.I).toBe(invoices.reduce((sum, inv) => sum + inv.totalExcludingTax, 0) - 10000);
    expect(f.INV_TTC).toBe(invoices.reduce((sum, inv) => sum + inv.totalIncludingTax, 0) - 11561);
    // Credit by amount (D10): quantities stay fully invoiced, so there is nothing left to invoice by progress.
    expect(() => buildProgressInvoice({ workItems: items, CT, ADV: 352763, REC: 352763, recoveryMode: "prorata", isFinal: true })).toThrow("NOTHING_TO_INVOICE");
  });
});
