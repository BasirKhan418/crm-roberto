/**
 * M07/B2: lib/construction/project-finance.ts — the §5.1 worked example step by step to the cent (cents, M07-D1),
 * fixtures b (credit note) and c (removal), multi-VAT recovery split, rounding stress, edge cases and a seeded
 * 500-project property test. 100 % branch coverage is enforced by vitest.config.ts thresholds.
 */
import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import {
  amendmentTotals,
  amendmentWorkItemNumber,
  applyAmendment,
  billableQuantityOf,
  buildAdvanceInvoice,
  buildCreditNote,
  buildProgressInvoice,
  computeProjectFinancials,
  contractTotalFromWorkItems,
  dominantVatRate,
  FinanceError,
  invoiceVatBases,
  isFinanceError,
  lineValue,
  normaliseProgress,
  originalQuantityOf,
  roundCents,
  roundPercent,
  splitRecoveryByVatRate,
  vatOf,
  workBilledOf,
  type FinanceInvoice,
  type FinanceWorkItem,
  type ProgressInvoice,
} from "@/lib/construction/project-finance";

const fixture = JSON.parse(readFileSync(path.join(process.cwd(), "tests/fixtures/finance/example-10000.json"), "utf8"));

function expectFinanceError(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (error) {
    expect(isFinanceError(error)).toBe(true);
    expect((error as FinanceError).code).toBe(code);
    return error as FinanceError;
  }
  throw new Error(`expected FinanceError ${code}`);
}

function progressInvoiceDoc(id: string, inv: ProgressInvoice, kind: "progress" | "final" = "progress"): FinanceInvoice {
  return {
    id,
    invoiceKind: kind,
    totalExcludingTax: inv.totals.totalExcludingTax,
    totalIncludingTax: inv.totals.totalIncludingTax,
    progressLines: inv.progressLines,
    advanceRecovery: { amountExclTax: inv.recovery },
  };
}

function applyInvoiced(items: FinanceWorkItem[], inv: ProgressInvoice): FinanceWorkItem[] {
  const after = new Map(inv.progressLines.map((line) => [line.workItemId, line.cumulativeQuantity]));
  return items.map((wi) => (after.has(wi.id) ? { ...wi, invoicedQuantity: after.get(wi.id)! } : wi));
}

describe("primitives", () => {
  it("lineValue rounds once per line, half away from zero, with the M06-D15 snap", () => {
    expect(lineValue(10000, 40)).toBe(400000);
    expect(lineValue(1999, 2.5)).toBe(4998); // 49.975 € → 49.98 €
    expect(lineValue(33, 0.3333)).toBe(11); // qty rounded to 3 decimals first: 0.333 × 33 = 10.989
    expect(lineValue(Number.NaN, 2)).toBe(0);
    expect(lineValue(100, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("vatOf / roundCents / roundPercent", () => {
    expect(vatOf(322143, 17)).toBe(54764);
    expect(vatOf(-100000, 17)).toBe(-17000);
    expect(vatOf(100, Number.NaN)).toBe(0);
    expect(roundCents(2.5)).toBe(3);
    expect(roundCents(-2.5)).toBe(-3);
    expect(roundPercent(33.335)).toBe(33.34);
  });

  it("originalQuantityOf: amendment-born items are 0; legacy items fall back to the contract quantity (M07-D4)", () => {
    expect(originalQuantityOf({ id: "a", source: "amendment", contractQuantity: 12, unitPriceExclTax: 1, vatRate: 17 })).toBe(0);
    expect(originalQuantityOf({ id: "b", contractQuantity: 12, originalContractQuantity: null, unitPriceExclTax: 1, vatRate: 17 })).toBe(12);
    expect(originalQuantityOf({ id: "c", contractQuantity: 12, originalContractQuantity: 10, unitPriceExclTax: 1, vatRate: 17 })).toBe(10);
    expect(originalQuantityOf({ id: "d", contractQuantity: Number.NaN, unitPriceExclTax: 1, vatRate: 17 })).toBe(0);
  });

  it("billableQuantityOf = min(completed, contract), never negative (M07-D8)", () => {
    const base = { id: "x", unitPriceExclTax: 1, vatRate: 17 };
    expect(billableQuantityOf({ ...base, contractQuantity: 10, completedQuantity: 12 })).toBe(10);
    expect(billableQuantityOf({ ...base, contractQuantity: 10, completedQuantity: 4.5 })).toBe(4.5);
    expect(billableQuantityOf({ ...base, contractQuantity: 10, completedQuantity: -3 })).toBe(0);
    expect(billableQuantityOf({ ...base, contractQuantity: -1, completedQuantity: null })).toBe(0);
  });

  it("FinanceError carries code and details", () => {
    const error = new FinanceError("INVALID_AMOUNT", { value: 1 });
    expect(error.name).toBe("FinanceError");
    expect(error.message).toBe("INVALID_AMOUNT");
    expect(error.details).toEqual({ value: 1 });
    expect(new FinanceError("AMENDMENT_EMPTY").details).toEqual({});
    expect(isFinanceError(new Error("x"))).toBe(false);
  });
});

describe("§5.1 worked example (fixture example-10000.json), step by step to the cent", () => {
  const steps = fixture.steps;
  const wi1: FinanceWorkItem = { ...fixture.workItem, originalContractQuantity: 100, source: "quote", completedQuantity: 0, invoicedQuantity: 0 };

  // Step 1: advance 30 %
  const advance = buildAdvanceInvoice({ CT: 1000000, ADV: 0, mode: "percent", value: 30, vatRate: 17 });
  // Step 2: 40 % recorded → progress #1
  const p1Progress = normaliseProgress({ mode: "percent", inputValue: 40, contractQuantity: 100, previousCumulative: 0, invoicedQuantity: 0 });
  let items: FinanceWorkItem[] = [{ ...wi1, completedQuantity: p1Progress.cumulativeQuantity }];
  const p1 = buildProgressInvoice({ workItems: items, CT: 1000000, ADV: advance.amountExclTax, REC: 0, recoveryMode: "prorata", isFinal: false });
  items = applyInvoiced(items, p1);
  // Step 3: amendment AVN-2026-001: add 12 × 100.00 €
  const amendment = applyAmendment({
    workItems: items,
    lines: [{ action: "add", description: steps.amendment.add.description, unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 }],
  });
  const wi2: FinanceWorkItem = {
    id: "wi2",
    source: "amendment",
    originalContractQuantity: 0,
    description: amendment.newItems[0].description,
    unit: amendment.newItems[0].unit,
    contractQuantity: amendment.newItems[0].contractQuantity,
    unitPriceExclTax: amendment.newItems[0].unitPriceExclTax,
    vatRate: amendment.newItems[0].vatRate,
    completedQuantity: 0,
    invoicedQuantity: 0,
  };
  items = [...items, wi2];
  const amendments = [{ id: "am1", status: "accepted", netExclTax: amendment.totals.netExclTax }];
  // Step 4: WI-1 75 %, WI-2 9 units → progress #2
  items = items.map((wi) => (wi.id === "wi1" ? { ...wi, completedQuantity: 75 } : { ...wi, completedQuantity: 9 }));
  const ctAfterAmendment = computeProjectFinancials({ workItems: items, amendments, invoices: [], creditNotes: [], payments: [] }).CT;
  const p2 = buildProgressInvoice({ workItems: items, CT: ctAfterAmendment, ADV: 300000, REC: p1.recovery, recoveryMode: "prorata", isFinal: false });
  const itemsAfterP2 = applyInvoiced(items, p2);

  const invoicesAfter4: FinanceInvoice[] = [
    { id: "adv", invoiceKind: "advance", totalExcludingTax: advance.totals.totalExcludingTax, totalIncludingTax: advance.totals.totalIncludingTax },
    progressInvoiceDoc("p1", p1),
    progressInvoiceDoc("p2", p2),
  ];
  const payments = [
    { invoiceId: "adv", amount: fixture.payments.advance, status: "succeeded" },
    { invoiceId: "p1", amount: fixture.payments.progress1 },
    { invoiceId: "p2", amount: fixture.payments.progress2, status: "succeeded" },
    { invoiceId: "p2", amount: 99999, status: "failed" },
    { invoiceId: "elsewhere", amount: 50000, status: "succeeded" },
  ];

  it("step 1: advance 30 % = 3,000.00 + 510.00 = 3,510.00", () => {
    expect(advance.amountExclTax).toBe(steps.advance.ht);
    expect(advance.totals).toEqual({ totalExcludingTax: steps.advance.ht, totalVat: steps.advance.vat, totalIncludingTax: steps.advance.ttc });
    expect(advance.advanceSettings).toEqual({ mode: "percent", value: 30, baseContractTotal: 1000000 });
    expect(advance.vatByRate).toEqual([{ vatRate: 17, amountExclTax: 300000, vatAmount: 51000 }]);
  });

  it("step 2: progress #1 = 4,000.00 work − 1,200.00 recovery = 2,800.00 / 476.00 / 3,276.00", () => {
    expect(p1Progress).toEqual({ cumulativeQuantity: 40, cumulativePercent: 40, isCorrection: false, overrun: false });
    expect(p1.workBilled).toBe(steps.progress1.workBilled);
    expect(p1.recovery).toBe(steps.progress1.recovery);
    expect(p1.totals).toEqual({ totalExcludingTax: steps.progress1.ht, totalVat: steps.progress1.vat, totalIncludingTax: steps.progress1.ttc });
    expect(p1.progressLines).toEqual([
      expect.objectContaining({ workItemId: "wi1", previousQuantity: 0, cumulativeQuantity: 40, thisQuantity: 40, cumulativePercent: 40, thisAmountExclTax: 400000 }),
    ]);
    expect(p1.recoveryByRate).toEqual([{ vatRate: 17, amountExclTax: 120000, vatAmount: 20400 }]);
    expect(p1.warnings).toEqual([]);
  });

  it("step 3: amendment +1,200.00 → CT 11,200.00, and CT = C0 + A = Σ work items both ways", () => {
    expect(amendment.totals).toEqual({ netExclTax: steps.amendment.A, vat: 20400, netInclTax: 140400 });
    expect(amendment.updates).toEqual([]);
    expect(ctAfterAmendment).toBe(steps.amendment.CT);
    expect(contractTotalFromWorkItems(items)).toBe(steps.amendment.CT);
  });

  it("step 4: progress #2 = 4,400.00 − 1,178.57 = 3,221.43 / 547.64 / 3,769.07", () => {
    expect(p2.workBilled).toBe(steps.progress2.workBilled);
    expect(p2.recovery).toBe(steps.progress2.recovery);
    expect(p2.totals).toEqual({ totalExcludingTax: steps.progress2.ht, totalVat: steps.progress2.vat, totalIncludingTax: steps.progress2.ttc });
    expect(p2.progressLines.map((line) => [line.workItemId, line.previousQuantity, line.cumulativeQuantity, line.thisAmountExclTax])).toEqual([
      ["wi1", 40, 75, 350000],
      ["wi2", 0, 9, 90000],
    ]);
  });

  it("after step 4: every number of the §5.1 block", () => {
    const f = computeProjectFinancials({ workItems: itemsAfterP2, amendments, invoices: invoicesAfter4, creditNotes: [], payments });
    const expected = fixture.afterStep4;
    expect({ CT: f.CT, A: f.A, W: f.W, I: f.I, WB: f.WB, REC: f.REC, ADV: f.ADV, INV_TTC: f.INV_TTC, PAID: f.PAID, OUT: f.OUT, R: f.R, WNI: f.WNI }).toEqual({
      CT: expected.CT,
      A: expected.A,
      W: expected.W,
      I: expected.I,
      WB: expected.WB,
      REC: expected.REC,
      ADV: expected.ADV,
      INV_TTC: expected.INV_TTC,
      PAID: expected.PAID,
      OUT: expected.OUT,
      R: expected.R,
      WNI: expected.WNI,
    });
    expect(f.C0).toBe(1000000);
    expect(f.percentComplete).toBe(75);
    // I = Σ issued HT − Σ credit notes (here none) = ADV + WB − REC
    expect(invoicesAfter4.reduce((sum, inv) => sum + inv.totalExcludingTax, 0)).toBe(f.I);
    expect(f.perWorkItem).toEqual([
      { workItemId: "wi1", contractValue: 1000000, completedValue: 750000, invoicedValue: 750000, notInvoicedValue: 0 },
      { workItemId: "wi2", contractValue: 120000, completedValue: 90000, invoicedValue: 90000, notInvoicedValue: 0 },
    ]);
    // R equals the final invoice HT
    expect(f.R).toBe(steps.final.ht);

    const at85 = computeProjectFinancials({
      workItems: itemsAfterP2.map((wi) => (wi.id === "wi1" ? { ...wi, completedQuantity: 85 } : wi)),
      amendments,
      invoices: invoicesAfter4,
      creditNotes: [],
      payments,
    });
    expect(at85.W).toBe(940000);
    expect(at85.WNI).toBe(expected.WNI_at_85);
  });

  it("step 5: final = 2,800.00 − 621.43 = 2,178.57 / 370.36 / 2,548.93; Σ = CT and Σ TTC = CT × 1.17", () => {
    const final = buildProgressInvoice({ workItems: itemsAfterP2, CT: 1120000, ADV: 300000, REC: 237857, recoveryMode: "prorata", isFinal: true });
    expect(final.workBilled).toBe(steps.final.workBilled);
    expect(final.recovery).toBe(steps.final.recovery);
    expect(final.totals).toEqual({ totalExcludingTax: steps.final.ht, totalVat: steps.final.vat, totalIncludingTax: steps.final.ttc });
    const all = [advance.totals, p1.totals, p2.totals, final.totals];
    expect(all.reduce((s, t) => s + t.totalExcludingTax, 0)).toBe(fixture.totals.ht);
    expect(all.reduce((s, t) => s + t.totalVat, 0)).toBe(fixture.totals.vat);
    expect(all.reduce((s, t) => s + t.totalIncludingTax, 0)).toBe(fixture.totals.ttc);

    const done = computeProjectFinancials({
      workItems: applyInvoiced(itemsAfterP2, final),
      amendments,
      invoices: [...invoicesAfter4, progressInvoiceDoc("fin", final, "final")],
      creditNotes: [],
      payments: [],
    });
    expect(done.R).toBe(0);
    expect(done.REC).toBe(done.ADV);
    expect(done.I).toBe(done.CT);
  });

  it("fixture b: credit note 2 m² (200.00) on progress #1 → I 8,821.43, R 2,378.57, WB 8,200.00, WNI 200.00", () => {
    const b = fixture.fixtureB_creditNote;
    const credit = buildCreditNote({
      original: { invoiceKind: "progress", totalExcludingTax: p1.totals.totalExcludingTax, vatByRate: invoiceVatBases({ invoiceKind: "progress", progressLines: p1.progressLines, advanceRecovery: { vatByRate: p1.recoveryByRate } }), progressLines: p1.progressLines },
      lines: [{ workItemId: "wi1", quantity: b.quantity }],
    });
    expect(credit.amountExclTax).toBe(b.ht);
    expect(credit.totals).toEqual({ totalExcludingTax: 20000, totalVat: 3400, totalIncludingTax: 23400 });
    expect(credit.quantityReductions).toEqual([{ workItemId: "wi1", quantity: 2 }]);
    expect(credit.progressLines[0]).toEqual(expect.objectContaining({ previousQuantity: 38, cumulativeQuantity: 40, thisQuantity: 2, thisAmountExclTax: 20000 }));

    const itemsAfterCredit = itemsAfterP2.map((wi) => (wi.id === "wi1" ? { ...wi, invoicedQuantity: (wi.invoicedQuantity ?? 0) - 2 } : wi));
    expect(itemsAfterCredit[0].invoicedQuantity).toBe(b.wi1InvoicedQuantity);
    const f = computeProjectFinancials({
      workItems: itemsAfterCredit,
      amendments,
      invoices: invoicesAfter4,
      creditNotes: [{ id: "cn1", invoiceKind: "credit_note", creditNoteOfInvoiceId: "p1", totalExcludingTax: 20000, totalIncludingTax: 23400 }],
      payments,
    });
    expect([f.I, f.R, f.WB, f.WNI]).toEqual([b.I, b.R, b.WB, b.WNI]);
    expect(f.INV_TTC).toBe(1055507 - 23400);
    // the next progress invoice bills the 2 m² again
    const next = buildProgressInvoice({ workItems: itemsAfterCredit, CT: 1120000, ADV: 300000, REC: 237857, recoveryMode: "prorata", isFinal: false });
    expect(next.progressLines).toEqual([expect.objectContaining({ workItemId: "wi1", previousQuantity: 73, cumulativeQuantity: 75, thisAmountExclTax: 20000 })]);
  });

  it("fixture c: removing 10 m² of WI-1 before any invoice → A −1,000.00, CT 9,000.00 (10,200.00 with the add)", () => {
    const c = fixture.fixtureC_removal;
    const removal = applyAmendment({ workItems: [wi1], lines: [{ action: "remove", workItemId: "wi1", description: "Less waterproofing", quantityDelta: c.removeQuantity, unitPriceExclTax: 1, vatRate: 3 }] });
    expect(removal.totals.netExclTax).toBe(c.A);
    // M07-D9: the work item's own price and VAT rate are used, whatever the line said
    expect(removal.lines[0]).toEqual(expect.objectContaining({ unitPriceExclTax: 10000, vatRate: 17, totalExclTax: -100000, vatAmount: -17000, totalInclTax: -117000 }));
    expect(removal.updates).toEqual([{ workItemId: "wi1", previousContractQuantity: 100, contractQuantity: 90, removed: false }]);
    const after = [{ ...wi1, contractQuantity: 90 }];
    const f = computeProjectFinancials({ workItems: after, amendments: [{ id: "r", status: "accepted", netExclTax: c.A }], invoices: [], creditNotes: [], payments: [] });
    expect(f.CT).toBe(c.CT);
    expect(contractTotalFromWorkItems(after)).toBe(c.CT);

    const combined = applyAmendment({
      workItems: [wi1],
      lines: [
        { action: "remove", workItemId: "wi1", description: "Less", quantityDelta: -10, unitPriceExclTax: 10000, vatRate: 17 },
        { action: "add", description: "Drainage", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 },
      ],
    });
    expect(1000000 + combined.totals.netExclTax).toBe(c.CTWithAdd);
  });

  it("removing more than contract − invoiced → REMOVAL_EXCEEDS_UNINVOICED", () => {
    const invoiced = [{ ...wi1, invoicedQuantity: 40 }];
    expectFinanceError(
      () => applyAmendment({ workItems: invoiced, lines: [{ action: "remove", workItemId: "wi1", description: "x", quantityDelta: -61, unitPriceExclTax: 10000, vatRate: 17 }] }),
      "REMOVAL_EXCEEDS_UNINVOICED"
    );
    const ok = applyAmendment({ workItems: invoiced, lines: [{ action: "remove", workItemId: "wi1", description: "x", quantityDelta: -60, unitPriceExclTax: 10000, vatRate: 17 }] });
    expect(ok.updates[0].contractQuantity).toBe(40);
  });
});

describe("normaliseProgress", () => {
  const base = { contractQuantity: 120, previousCumulative: 54, invoicedQuantity: 40 };

  it("quantity mode: 45 of 120 m² → 37.5 %; lower than before = correction", () => {
    expect(normaliseProgress({ ...base, mode: "quantity", inputValue: 45 })).toEqual({ cumulativeQuantity: 45, cumulativePercent: 37.5, isCorrection: true, overrun: false });
    expect(normaliseProgress({ ...base, mode: "quantity", inputValue: 60.12345 }).cumulativeQuantity).toBe(60.123);
  });

  it("percent mode: quantity rounded to 3 decimals, percent to 2", () => {
    expect(normaliseProgress({ mode: "percent", inputValue: 33.333, contractQuantity: 10, previousCumulative: 0 })).toEqual({
      cumulativeQuantity: 3.333,
      cumulativePercent: 33.33,
      isCorrection: false,
      overrun: false,
    });
  });

  it("errors: percent out of range, negative / invalid quantity, overrun, below invoiced", () => {
    expectFinanceError(() => normaliseProgress({ ...base, mode: "percent", inputValue: -1 }), "PERCENT_OUT_OF_RANGE");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "percent", inputValue: Number.NaN }), "PERCENT_OUT_OF_RANGE");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "percent", inputValue: 1001, allowOverrun: true }), "PERCENT_OUT_OF_RANGE");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "percent", inputValue: "50" as unknown as number }), "PERCENT_OUT_OF_RANGE");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "percent", inputValue: 101 }), "OVERRUN_NOT_ALLOWED");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "quantity", inputValue: -0.5 }), "QUANTITY_NEGATIVE");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "quantity", inputValue: Number.POSITIVE_INFINITY }), "QUANTITY_NEGATIVE");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "quantity", inputValue: null as unknown as number }), "QUANTITY_NEGATIVE");
    expectFinanceError(() => normaliseProgress({ ...base, mode: "quantity", inputValue: 121 }), "OVERRUN_NOT_ALLOWED");
    const below = expectFinanceError(() => normaliseProgress({ ...base, mode: "quantity", inputValue: 39.999 }), "BELOW_INVOICED");
    expect(below.details).toEqual({ cumulativeQuantity: 39.999, invoicedQuantity: 40 });
  });

  it("overrun allowed: > 100 % and > contract are flagged", () => {
    expect(normaliseProgress({ ...base, mode: "percent", inputValue: 110, allowOverrun: true })).toEqual({ cumulativeQuantity: 132, cumulativePercent: 110, isCorrection: false, overrun: true });
    expect(normaliseProgress({ ...base, mode: "quantity", inputValue: 130, allowOverrun: true }).overrun).toBe(true);
  });

  it("contract 0: percent is 0 for nothing done, 100 when something is done; missing values default to 0", () => {
    expect(normaliseProgress({ mode: "quantity", inputValue: 0, contractQuantity: 0, previousCumulative: 0 }).cumulativePercent).toBe(0);
    expect(normaliseProgress({ mode: "quantity", inputValue: 2, contractQuantity: 0, previousCumulative: Number.NaN, allowOverrun: true })).toEqual({
      cumulativeQuantity: 2,
      cumulativePercent: 100,
      isCorrection: false,
      overrun: true,
    });
    expect(normaliseProgress({ mode: "percent", inputValue: 50, contractQuantity: Number.NaN, previousCumulative: 0, invoicedQuantity: null }).cumulativeQuantity).toBe(0);
  });
});

describe("computeProjectFinancials edges", () => {
  it("CT = 0 → percentComplete 0; sections/notes are ignored; refused/sent amendments do not count", () => {
    const f = computeProjectFinancials({
      workItems: [
        { id: "s", kind: "section", contractQuantity: 0, unitPriceExclTax: 0, vatRate: 0 },
        { id: "n", kind: "note", contractQuantity: 5, unitPriceExclTax: 100, vatRate: 17 },
      ],
      amendments: [
        { id: "a", status: "refused", netExclTax: 500 },
        { id: "b", status: "sent", netExclTax: 700 },
      ],
      invoices: [],
      creditNotes: [],
      payments: [],
    });
    expect(f).toEqual({ C0: 0, A: 0, CT: 0, W: 0, ADV: 0, WB: 0, REC: 0, I: 0, INV_TTC: 0, PAID: 0, OUT: 0, R: 0, WNI: 0, percentComplete: 0, perWorkItem: [] });
  });

  it("standard project invoices count as work billed; credit notes on advances reduce ADV; overpaid → OUT 0", () => {
    const f = computeProjectFinancials({
      workItems: [{ id: "w", contractQuantity: 10, unitPriceExclTax: 1000, vatRate: 17, completedQuantity: 5, invoicedQuantity: 0, status: "in_progress" }],
      amendments: [],
      invoices: [
        { id: "std", totalExcludingTax: 3000, totalIncludingTax: 3510 },
        { id: "adv", invoiceKind: "advance", totalExcludingTax: 2000, totalIncludingTax: 2340, advanceRecovery: null },
        { id: "cnIgnored", invoiceKind: "credit_note", totalExcludingTax: 999999, totalIncludingTax: 999999 },
        { id: "prog", invoiceKind: "progress", totalExcludingTax: 0, totalIncludingTax: 0, progressLines: null, advanceRecovery: { amountExclTax: null } },
      ],
      creditNotes: [
        { id: "cn1", invoiceKind: "credit_note", creditNoteOfInvoiceId: "adv", totalExcludingTax: 500, totalIncludingTax: 585 },
        { id: "cn2", invoiceKind: "credit_note", creditNoteOfInvoiceId: null, totalExcludingTax: 100, totalIncludingTax: 117 },
      ],
      payments: [{ invoiceId: "std", amount: 100000, status: "succeeded" }],
    });
    expect(f.ADV).toBe(1500);
    expect(f.WB).toBe(2900);
    expect(f.I).toBe(4400);
    expect(f.INV_TTC).toBe(3510 + 2340 - 585 - 117);
    expect(f.OUT).toBe(0);
    expect(f.R).toBe(10000 - 4400);
    expect(f.WNI).toBe(2100);
  });

  it("workBilledOf by kind", () => {
    expect(workBilledOf({ id: "a", invoiceKind: "advance", totalExcludingTax: 5, totalIncludingTax: 6 })).toBe(0);
    expect(workBilledOf({ id: "f", invoiceKind: "final", totalExcludingTax: 5, totalIncludingTax: 6, progressLines: [{ thisAmountExclTax: 7 }, { thisAmountExclTax: Number.NaN }] })).toBe(7);
    expect(workBilledOf({ id: "s", invoiceKind: null, totalExcludingTax: Number.NaN, totalIncludingTax: 0 })).toBe(0);
  });

  it("removed items keep the value of what was done, capped at their (reduced) contract", () => {
    const f = computeProjectFinancials({
      workItems: [{ id: "r", status: "removed", contractQuantity: 2, originalContractQuantity: 10, unitPriceExclTax: 100, vatRate: 17, completedQuantity: 3, invoicedQuantity: 2 }],
      amendments: [{ id: "a", status: "accepted", netExclTax: -800 }],
      invoices: [],
      creditNotes: [],
      payments: [],
    });
    expect([f.C0, f.CT, f.W]).toEqual([1000, 200, 200]);
    expect(f.perWorkItem[0]).toEqual({ workItemId: "r", contractValue: 200, completedValue: 200, invoicedValue: 200, notInvoicedValue: 0 });
  });
});

describe("advance invoice", () => {
  it("fixed amount, guard ADV + new ≤ CT, and (ADV − REC) + new ≤ CT − WB after progress (M07-D11)", () => {
    const fixed = buildAdvanceInvoice({ CT: 100000, ADV: 0, mode: "fixed", value: 25000.4, vatRate: 8 });
    expect(fixed.totals).toEqual({ totalExcludingTax: 25000, totalVat: 2000, totalIncludingTax: 27000 });
    expectFinanceError(() => buildAdvanceInvoice({ CT: 100000, ADV: 80000, mode: "percent", value: 30, vatRate: 17 }), "ADVANCE_EXCEEDS_CONTRACT");
    expect(buildAdvanceInvoice({ CT: 100000, ADV: 80000, mode: "percent", value: 20, vatRate: 17 }).amountExclTax).toBe(20000);
    expectFinanceError(() => buildAdvanceInvoice({ CT: 100000, ADV: 0, mode: "fixed", value: 30000, vatRate: 17, WB: 80000, REC: 0 }), "ADVANCE_EXCEEDS_CONTRACT");
    expect(buildAdvanceInvoice({ CT: 100000, ADV: 30000, mode: "fixed", value: 20000, vatRate: 17, WB: 80000, REC: 30000 }).amountExclTax).toBe(20000);
  });

  it("invalid values", () => {
    for (const value of [0, -5, Number.NaN, 101]) {
      expectFinanceError(() => buildAdvanceInvoice({ CT: 100000, ADV: 0, mode: "percent", value, vatRate: 17 }), "INVALID_AMOUNT");
    }
    expectFinanceError(() => buildAdvanceInvoice({ CT: 100000, ADV: 0, mode: "fixed", value: 0.4, vatRate: 17 }), "INVALID_AMOUNT");
    expectFinanceError(() => buildAdvanceInvoice({ CT: 0, ADV: 0, mode: "percent", value: 10, vatRate: 17 }), "INVALID_AMOUNT");
    expectFinanceError(() => buildAdvanceInvoice({ CT: 100, ADV: 0, mode: "fixed", value: "5" as unknown as number, vatRate: 17 }), "INVALID_AMOUNT");
  });

  it("dominantVatRate: largest contract value, ties → highest rate; removed/sections ignored; fallback", () => {
    const items: FinanceWorkItem[] = [
      { id: "a", contractQuantity: 1, unitPriceExclTax: 500, vatRate: 8 },
      { id: "b", contractQuantity: 1, unitPriceExclTax: 500, vatRate: 17 },
      { id: "c", contractQuantity: 1, unitPriceExclTax: 400, vatRate: 3 },
      { id: "d", contractQuantity: 1, unitPriceExclTax: 999999, vatRate: 14, status: "removed" },
      { id: "e", kind: "section", contractQuantity: 1, unitPriceExclTax: 999999, vatRate: 0 },
    ];
    expect(dominantVatRate(items)).toBe(17);
    expect(dominantVatRate([items[0], items[2]])).toBe(8);
    expect(dominantVatRate([{ id: "x", contractQuantity: 1, unitPriceExclTax: 1, vatRate: 3 }, { id: "y", contractQuantity: 1, unitPriceExclTax: 1, vatRate: 0 }])).toBe(3);
    expect(dominantVatRate([], 14)).toBe(14);
    expect(dominantVatRate([])).toBe(17);
  });
});

describe("progress / final invoice edges", () => {
  const wi = (over: Partial<FinanceWorkItem>): FinanceWorkItem => ({ id: "w", contractQuantity: 10, unitPriceExclTax: 1000, vatRate: 17, completedQuantity: 0, invoicedQuantity: 0, ...over });

  it("nothing to invoice → NOTHING_TO_INVOICE; a lower completion than invoiced is excluded with a warning", () => {
    expectFinanceError(() => buildProgressInvoice({ workItems: [wi({})], CT: 10000, ADV: 0, REC: 0, recoveryMode: "prorata", isFinal: false }), "NOTHING_TO_INVOICE");
    const error = expectFinanceError(
      () => buildProgressInvoice({ workItems: [wi({ completedQuantity: 2, invoicedQuantity: 4 })], CT: 10000, ADV: 0, REC: 0, recoveryMode: "prorata", isFinal: false }),
      "NOTHING_TO_INVOICE"
    );
    expect(error.details.warnings).toEqual([{ code: "NEGATIVE_PROGRESS_EXCLUDED", workItemId: "w", previousQuantity: 4, cumulativeQuantity: 2 }]);
    const mixed = buildProgressInvoice({
      workItems: [wi({ completedQuantity: 2, invoicedQuantity: 4 }), wi({ id: "v", completedQuantity: 5 })],
      CT: 20000,
      ADV: 0,
      REC: 0,
      recoveryMode: "prorata",
      isFinal: false,
    });
    expect(mixed.progressLines.map((line) => line.workItemId)).toEqual(["v"]);
    expect(mixed.warnings).toHaveLength(1);
    expect(mixed.recovery).toBe(0);
    expect(mixed.recoveryByRate).toEqual([]);
  });

  it("recovery mode 'final': progress invoices recover nothing until the remaining work cannot absorb the advance", () => {
    const items = [wi({ completedQuantity: 5 })];
    const first = buildProgressInvoice({ workItems: items, CT: 10000, ADV: 3000, REC: 0, recoveryMode: "final", isFinal: false });
    expect(first.recovery).toBe(0);
    expect(first.totals.totalExcludingTax).toBe(5000);
    // 9 of 10 done: 1,000 of work left < 3,000 advance → the floor recovers 2,000 now (M07-D11)
    const second = buildProgressInvoice({ workItems: [wi({ completedQuantity: 9, invoicedQuantity: 5 })], CT: 10000, ADV: 3000, REC: 0, recoveryMode: "final", isFinal: false });
    expect(second.recovery).toBe(2000);
    const final = buildProgressInvoice({ workItems: [wi({ completedQuantity: 9, invoicedQuantity: 9 })], CT: 10000, ADV: 3000, REC: 2000, recoveryMode: "final", isFinal: true });
    expect(final.recovery).toBe(1000);
    expect(final.totals.totalExcludingTax).toBe(0);
    expect(5000 + second.totals.totalExcludingTax + final.totals.totalExcludingTax + 3000).toBe(10000);
  });

  it("a progress invoice reaching the full contract recovers the whole remaining advance (no stuck cent)", () => {
    const items = [wi({ completedQuantity: 10, invoicedQuantity: 3, contractQuantity: 10, unitPriceExclTax: 333 })];
    const inv = buildProgressInvoice({ workItems: items, CT: 3330, ADV: 1000, REC: 299, recoveryMode: "prorata", isFinal: false });
    expect(inv.recovery).toBe(701);
  });

  it("CT 0 with prorata recovers nothing; full invoice (no progress) = final with everything", () => {
    const zero = buildProgressInvoice({ workItems: [wi({ completedQuantity: 5 })], CT: 0, ADV: 0, REC: 0, recoveryMode: "prorata", isFinal: false });
    expect(zero.recovery).toBe(0);
    const full = buildProgressInvoice({ workItems: [wi({}), wi({ id: "s", kind: "section" })], CT: 10000, ADV: 0, REC: 0, recoveryMode: "prorata", isFinal: true });
    expect(full.totals).toEqual({ totalExcludingTax: 10000, totalVat: 1700, totalIncludingTax: 11700 });
    expect(full.progressLines[0].cumulativePercent).toBe(100);
  });

  it("contract-0 item (fully removed) bills nothing; an item with contract 0 but billed via final shows 100 %", () => {
    const inv = buildProgressInvoice({
      workItems: [wi({ completedQuantity: 3, contractQuantity: 0, status: "removed" }), wi({ id: "v", completedQuantity: 1 })],
      CT: 10000,
      ADV: 0,
      REC: 0,
      recoveryMode: "prorata",
      isFinal: false,
    });
    expect(inv.progressLines.map((l) => l.workItemId)).toEqual(["v"]);
    const odd = buildProgressInvoice({ workItems: [wi({ contractQuantity: Number.NaN, invoicedQuantity: -1 }), wi({ id: "v" })], CT: 10000, ADV: 0, REC: 0, recoveryMode: "prorata", isFinal: true });
    expect(odd.progressLines.map((l) => [l.workItemId, l.cumulativePercent])).toEqual([["v", 100]]);
  });

  it("a free (price 0) item at its own VAT rate gets a 0 base and no recovery share", () => {
    const inv = buildProgressInvoice({
      workItems: [wi({ id: "free", unitPriceExclTax: 0, vatRate: 3, completedQuantity: 1 }), wi({ completedQuantity: 5 })],
      CT: 10000,
      ADV: 2000,
      REC: 0,
      recoveryMode: "prorata",
      isFinal: false,
    });
    expect(inv.vatByRate).toEqual([
      { vatRate: 3, amountExclTax: 0, vatAmount: 0 },
      { vatRate: 17, amountExclTax: 4000, vatAmount: 680 },
    ]);
    expect(inv.recoveryByRate).toEqual([{ vatRate: 17, amountExclTax: 1000, vatAmount: 170 }]);
  });

  it("missing description/number/unit become empty/null on the snapshot", () => {
    const inv = buildProgressInvoice({ workItems: [{ id: "w", contractQuantity: 1, unitPriceExclTax: 100, vatRate: 0, completedQuantity: 1 }], CT: 100, ADV: 0, REC: 0, recoveryMode: "prorata", isFinal: false });
    expect(inv.progressLines[0]).toEqual(expect.objectContaining({ number: null, description: "", unit: null }));
  });
});

describe("multi-VAT recovery split (17 % + 8 % + 3 %)", () => {
  it("Σ recovery per rate = recovery exactly; the last rate takes the remainder", () => {
    const items: FinanceWorkItem[] = [
      { id: "a", contractQuantity: 7, unitPriceExclTax: 13333, vatRate: 17, completedQuantity: 3 },
      { id: "b", contractQuantity: 11, unitPriceExclTax: 7777, vatRate: 8, completedQuantity: 5 },
      { id: "c", contractQuantity: 13, unitPriceExclTax: 3131, vatRate: 3, completedQuantity: 7 },
    ];
    const CT = contractTotalFromWorkItems(items);
    const advance = buildAdvanceInvoice({ CT, ADV: 0, mode: "percent", value: 27, vatRate: dominantVatRate(items) });
    const inv = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC: 0, recoveryMode: "prorata", isFinal: false });
    expect(inv.recoveryByRate.reduce((s, r) => s + r.amountExclTax, 0)).toBe(inv.recovery);
    expect(inv.vatByRate.map((v) => v.vatRate)).toEqual([3, 8, 17]);
    expect(inv.totals.totalExcludingTax).toBe(inv.workBilled - inv.recovery);
    for (const entry of inv.vatByRate) expect(entry.vatAmount).toBe(vatOf(entry.amountExclTax, entry.vatRate));
    const parts = splitRecoveryByVatRate(inv.recovery, new Map([[17, 39999], [8, 38885], [3, 21917]]));
    expect([...parts.values()].reduce((s, v) => s + v, 0)).toBe(inv.recovery);
    expect([...parts.keys()]).toEqual([3, 8, 17]);
  });

  it("splitRecoveryByVatRate degenerate inputs", () => {
    expect([...splitRecoveryByVatRate(0, new Map([[17, 100]]))]).toEqual([[17, 0]]);
    expect([...splitRecoveryByVatRate(50, new Map([[17, 0]]))]).toEqual([]);
    expect([...splitRecoveryByVatRate(50, new Map([[17, 100], [8, -100]]))]).toEqual([[8, 0], [17, 0]]);
    expect([...splitRecoveryByVatRate(10, new Map([[17, 1], [3, 2]]))]).toEqual([[3, 7], [17, 3]]);
  });
});

describe("rounding stress: 3 items × unit price 0.33 € / 33.33 € with quantities in 1/3 steps, 10 progress invoices", () => {
  it("Σ of every invoice HT = CT exactly and REC = ADV after the final invoice", () => {
    let items: FinanceWorkItem[] = [
      { id: "a", contractQuantity: 10, unitPriceExclTax: 33, vatRate: 17 },
      { id: "b", contractQuantity: 7.333, unitPriceExclTax: 3333, vatRate: 8 },
      { id: "c", contractQuantity: 3.667, unitPriceExclTax: 33, vatRate: 3 },
    ].map((wi) => ({ ...wi, completedQuantity: 0, invoicedQuantity: 0 }));
    const CT = contractTotalFromWorkItems(items);
    const advance = buildAdvanceInvoice({ CT, ADV: 0, mode: "percent", value: 33.333, vatRate: 17 });
    let REC = 0;
    let sumHt = advance.amountExclTax;
    for (let step = 1; step <= 10; step += 1) {
      items = items.map((wi) => ({ ...wi, completedQuantity: Math.min(wi.contractQuantity, Math.round(((wi.contractQuantity * step) / 11) * 3) / 3) }));
      const inv = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC, recoveryMode: "prorata", isFinal: false });
      for (const line of inv.progressLines) expect(line.thisAmountExclTax).toBeGreaterThanOrEqual(0);
      REC += inv.recovery;
      sumHt += inv.totals.totalExcludingTax;
      items = applyInvoiced(items, inv);
    }
    const final = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC, recoveryMode: "prorata", isFinal: true });
    REC += final.recovery;
    sumHt += final.totals.totalExcludingTax;
    expect(sumHt).toBe(CT);
    expect(REC).toBe(advance.amountExclTax);
  });
});

describe("credit notes", () => {
  const original = { invoiceKind: "standard", totalExcludingTax: 10000, creditedAmountExclTax: 2000, vatByRate: [{ vatRate: 17, amountExclTax: 6000 }, { vatRate: 3, amountExclTax: 4000 }] };

  it("partial amount split like the original's VAT; ≤ total − already credited", () => {
    const credit = buildCreditNote({ original, amountExclTax: 5000 });
    expect(credit.vatByRate).toEqual([
      { vatRate: 3, amountExclTax: 2000, vatAmount: 60 },
      { vatRate: 17, amountExclTax: 3000, vatAmount: 510 },
    ]);
    expect(credit.totals).toEqual({ totalExcludingTax: 5000, totalVat: 570, totalIncludingTax: 5570 });
    expect(credit.quantityReductions).toEqual([]);
    expect(buildCreditNote({ original, amountExclTax: 8000 }).amountExclTax).toBe(8000);
    expectFinanceError(() => buildCreditNote({ original, amountExclTax: 8001 }), "CREDIT_EXCEEDS_INVOICE");
    expectFinanceError(() => buildCreditNote({ original, amountExclTax: 0 }), "INVALID_AMOUNT");
    expectFinanceError(() => buildCreditNote({ original, amountExclTax: null }), "INVALID_AMOUNT");
    expectFinanceError(() => buildCreditNote({ original, amountExclTax: Number.NaN, lines: [] }), "INVALID_AMOUNT");
  });

  it("an original without VAT breakdown is credited at 0 %; missing credited amount = 0", () => {
    const credit = buildCreditNote({ original: { totalExcludingTax: 500, vatByRate: [] }, amountExclTax: 500 });
    expect(credit.vatByRate).toEqual([{ vatRate: 0, amountExclTax: 500, vatAmount: 0 }]);
  });

  it("lines mode: only progress/final invoices; quantity ≤ billed − already credited; several lines for one item add up", () => {
    const progressLines = [
      { workItemId: "w", number: "1", description: "d", unit: "m²", contractQuantity: 10, unitPriceExclTax: 1000, vatRate: 17, previousQuantity: 2, cumulativeQuantity: 6, thisQuantity: 4 },
      { workItemId: "z", number: null, description: "", unit: null, contractQuantity: 0, unitPriceExclTax: 50, vatRate: 3, previousQuantity: 0, cumulativeQuantity: 2, thisQuantity: 2 },
    ];
    const orig = { invoiceKind: "final", totalExcludingTax: 4100, vatByRate: [], progressLines };
    const credit = buildCreditNote({ original: orig, lines: [{ workItemId: "w", quantity: 1 }, { workItemId: "w", quantity: 0.5 }, { workItemId: "z", quantity: 2 }], alreadyCredited: new Map([["w", 1]]) });
    expect(credit.quantityReductions).toEqual([{ workItemId: "w", quantity: 1.5 }, { workItemId: "z", quantity: 2 }]);
    expect(credit.progressLines[0]).toEqual(expect.objectContaining({ cumulativeQuantity: 5, previousQuantity: 3.5, thisAmountExclTax: 1500 }));
    expect(credit.progressLines[1]).toEqual(expect.objectContaining({ cumulativePercent: 100, thisAmountExclTax: 100 }));
    expect(credit.totals).toEqual({ totalExcludingTax: 1600, totalVat: 3 + 255, totalIncludingTax: 1858 });
    expectFinanceError(() => buildCreditNote({ original: orig, lines: [{ workItemId: "w", quantity: 3.5 }], alreadyCredited: new Map([["w", 1]]) }), "CREDIT_LINE_INVALID");
    expectFinanceError(() => buildCreditNote({ original: orig, lines: [{ workItemId: "nope", quantity: 1 }] }), "CREDIT_LINE_INVALID");
    expectFinanceError(() => buildCreditNote({ original: orig, lines: [{ workItemId: "w", quantity: -1 }] }), "CREDIT_LINE_INVALID");
    expectFinanceError(() => buildCreditNote({ original: orig, lines: [{ workItemId: "w", quantity: Number.NaN }] }), "CREDIT_LINE_INVALID");
    expectFinanceError(() => buildCreditNote({ original: { ...orig, invoiceKind: "standard" }, lines: [{ workItemId: "w", quantity: 1 }] }), "CREDIT_LINE_INVALID");
    expectFinanceError(() => buildCreditNote({ original: { ...orig, totalExcludingTax: 1000 }, lines: [{ workItemId: "w", quantity: 2 }] }), "CREDIT_EXCEEDS_INVOICE");
    expectFinanceError(() => buildCreditNote({ original: { ...orig, progressLines: null }, lines: [{ workItemId: "w", quantity: 1 }] }), "CREDIT_LINE_INVALID");
    const zeroPrice = { ...orig, progressLines: [{ ...progressLines[0], unitPriceExclTax: 0 }] };
    expectFinanceError(() => buildCreditNote({ original: zeroPrice, lines: [{ workItemId: "w", quantity: 1 }] }), "INVALID_AMOUNT");
    const legacy = { ...orig, progressLines: [{ ...progressLines[0], description: undefined as unknown as string }] };
    expect(buildCreditNote({ original: legacy, lines: [{ workItemId: "w", quantity: 1 }] }).progressLines[0].description).toBe("");
  });

  it("invoiceVatBases: progress = lines − recovery; standard = item lines; other kinds of lines skipped", () => {
    expect(
      invoiceVatBases({
        invoiceKind: "progress",
        progressLines: [{ vatRate: 17, thisAmountExclTax: 400000 }, { vatRate: 8, thisAmountExclTax: 1000 }, { vatRate: 17, thisAmountExclTax: 5 }],
        advanceRecovery: { vatByRate: [{ vatRate: 17, amountExclTax: 120000 }] },
      })
    ).toEqual([{ vatRate: 8, amountExclTax: 1000 }, { vatRate: 17, amountExclTax: 280005 }]);
    expect(invoiceVatBases({ invoiceKind: "final", progressLines: [{ vatRate: 3, thisAmountExclTax: 9 }], advanceRecovery: null })).toEqual([{ vatRate: 3, amountExclTax: 9 }]);
    expect(
      invoiceVatBases({
        lineItems: [
          { kind: "item", vatRate: 17, totalExcludingTax: 100 },
          { vatRate: 17, totalExcludingTax: 50 },
          { kind: "section", vatRate: 0, totalExcludingTax: 0 },
          { kind: "item", vatRate: null, totalExcludingTax: null },
        ],
      })
    ).toEqual([{ vatRate: 0, amountExclTax: 0 }, { vatRate: 17, amountExclTax: 150 }]);
    expect(invoiceVatBases({ invoiceKind: "progress", progressLines: null, lineItems: null })).toEqual([]);
    // a recovery at a rate the lines do not have (corrupt data) still nets out
    expect(invoiceVatBases({ invoiceKind: "progress", progressLines: [{ vatRate: 17, thisAmountExclTax: 10 }], advanceRecovery: { vatByRate: [{ vatRate: 3, amountExclTax: 4 }] } })).toEqual([
      { vatRate: 3, amountExclTax: -4 },
      { vatRate: 17, amountExclTax: 10 },
    ]);
  });
});

describe("amendments", () => {
  const items: FinanceWorkItem[] = [
    { id: "a", number: "1.1", contractQuantity: 10, unitPriceExclTax: 1000, vatRate: 17, invoicedQuantity: 2 },
    { id: "s", kind: "section", contractQuantity: 0, unitPriceExclTax: 0, vatRate: 0 },
    { id: "r", status: "removed", contractQuantity: 0, unitPriceExclTax: 1000, vatRate: 17 },
  ];

  it("modify ± and several lines on one item chain (difference of rounded values); full removal flags removed", () => {
    const applied = applyAmendment({
      workItems: items,
      lines: [
        { action: "modify_quantity", workItemId: "a", description: "more", quantityDelta: 2.5, unitPriceExclTax: 0, vatRate: 0 },
        { action: "modify_quantity", workItemId: "a", number: "X", description: "less", quantityDelta: -0.5, unitPriceExclTax: 0, vatRate: 0 },
      ],
    });
    expect(applied.lines.map((l) => [l.number, l.totalExclTax, l.vatAmount])).toEqual([
      ["1.1", 2500, 425],
      ["X", -500, -85],
    ]);
    expect(applied.updates).toEqual([{ workItemId: "a", previousContractQuantity: 10, contractQuantity: 12, removed: false }]);
    expect(applied.totals).toEqual({ netExclTax: 2000, vat: 340, netInclTax: 2340 });

    const free = [{ id: "f", contractQuantity: 3, unitPriceExclTax: 100, vatRate: 3 }] as FinanceWorkItem[];
    const all = applyAmendment({ workItems: free, lines: [{ action: "remove", workItemId: "f", description: "gone", quantityDelta: -3, unitPriceExclTax: 100, vatRate: 3 }] });
    expect(all.updates[0]).toEqual({ workItemId: "f", previousContractQuantity: 3, contractQuantity: 0, removed: true });
    expect(all.lines[0].number).toBeNull();
  });

  it("errors: empty, unknown / removed / section item, zero or wrong-signed deltas, negative contract", () => {
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [] }), "AMENDMENT_EMPTY");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "remove", workItemId: "zz", description: "x", quantityDelta: -1, unitPriceExclTax: 0, vatRate: 0 }] }), "WORKITEM_NOT_FOUND");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "modify_quantity", workItemId: null, description: "x", quantityDelta: 1, unitPriceExclTax: 0, vatRate: 0 }] }), "WORKITEM_NOT_FOUND");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "modify_quantity", workItemId: "r", description: "x", quantityDelta: 1, unitPriceExclTax: 0, vatRate: 0 }] }), "WORKITEM_REMOVED");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "modify_quantity", workItemId: "s", description: "x", quantityDelta: 1, unitPriceExclTax: 0, vatRate: 0 }] }), "WORKITEM_NOT_BILLABLE");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "modify_quantity", workItemId: "a", description: "x", quantityDelta: 0, unitPriceExclTax: 0, vatRate: 0 }] }), "QUANTITY_NEGATIVE");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "remove", workItemId: "a", description: "x", quantityDelta: 1, unitPriceExclTax: 0, vatRate: 0 }] }), "QUANTITY_NEGATIVE");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "add", description: "x", quantityDelta: 0, unitPriceExclTax: 10, vatRate: 0 }] }), "QUANTITY_NEGATIVE");
    expectFinanceError(() => applyAmendment({ workItems: items, lines: [{ action: "add", description: "x", quantityDelta: Number.NaN, unitPriceExclTax: 10, vatRate: 0 }] }), "QUANTITY_NEGATIVE");
    const neg = [{ id: "n", contractQuantity: 1, unitPriceExclTax: 10, vatRate: 0, invoicedQuantity: -5 }] as FinanceWorkItem[];
    expectFinanceError(() => applyAmendment({ workItems: neg, lines: [{ action: "modify_quantity", workItemId: "n", description: "x", quantityDelta: -2, unitPriceExclTax: 0, vatRate: 0 }] }), "QUANTITY_NEGATIVE");
  });

  it("add lines: negative prices clamp to 0, numbers kept; amendmentTotals / work item numbers", () => {
    const applied = applyAmendment({ workItems: [], lines: [{ action: "add", number: "A1.1", description: "x", unit: "u", quantityDelta: 1.5, unitPriceExclTax: -10, vatRate: 17 }] });
    expect(applied.newItems).toEqual([{ lineIndex: 0, number: "A1.1", description: "x", unit: "u", contractQuantity: 1.5, unitPriceExclTax: 0, vatRate: 17 }]);
    const noNumber = applyAmendment({ workItems: [], lines: [{ action: "add", description: "y", quantityDelta: 1, unitPriceExclTax: Number.NaN, vatRate: 3 }] });
    expect(noNumber.newItems[0]).toEqual(expect.objectContaining({ number: null, unit: null, unitPriceExclTax: 0 }));
    expect(amendmentTotals([{ totalExclTax: 100, vatAmount: 17 }, { totalExclTax: Number.NaN, vatAmount: Number.NaN }])).toEqual({ netExclTax: 100, vat: 17, netInclTax: 117 });
    expect(amendmentWorkItemNumber(1, 0)).toBe("A1.1");
    expect(amendmentWorkItemNumber(0, -3)).toBe("A1.1");
    expect(amendmentWorkItemNumber(12.7, 2)).toBe("A12.3");
  });
});

// ── Property test: 500 seeded random projects (no extra library) ───────────────

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("property: 500 random projects (seeded PRNG)", () => {
  it("after the final invoice Σ HT = CT, REC = ADV, R = CT − I at every step, no negative line or invoice", () => {
    const rand = mulberry32(20261205);
    const pick = <T>(values: readonly T[]) => values[Math.floor(rand() * values.length)];
    for (let project = 0; project < 500; project += 1) {
      let items: FinanceWorkItem[] = Array.from({ length: 1 + Math.floor(rand() * 8) }, (_, index) => ({
        id: `w${index}`,
        contractQuantity: Math.round((0.001 + rand() * 500) * 1000) / 1000,
        unitPriceExclTax: 1 + Math.floor(rand() * 500000),
        vatRate: pick([0, 3, 8, 14, 17]),
        completedQuantity: 0,
        invoicedQuantity: 0,
      }));
      let CT = contractTotalFromWorkItems(items);
      const recoveryMode = pick(["prorata", "final"] as const);
      const invoices: FinanceInvoice[] = [];
      const amendments: Array<{ id: string; status: string; netExclTax: number }> = [];
      let ADV = 0;
      let REC = 0;

      if (rand() < 0.7) {
        const advance = buildAdvanceInvoice({ CT, ADV, mode: "percent", value: 1 + Math.floor(rand() * 50), vatRate: dominantVatRate(items) });
        ADV += advance.amountExclTax;
        invoices.push({ id: "adv", invoiceKind: "advance", totalExcludingTax: advance.totals.totalExcludingTax, totalIncludingTax: advance.totals.totalIncludingTax });
      }

      const steps = Math.floor(rand() * 7);
      for (let step = 0; step < steps; step += 1) {
        items = items.map((wi) => ({ ...wi, completedQuantity: Math.min(wi.contractQuantity, Math.round((wi.completedQuantity! + rand() * wi.contractQuantity * 0.4) * 1000) / 1000) }));
        if (rand() < 0.15) {
          const applied = applyAmendment({ workItems: items, lines: [{ action: "add", description: "extra", quantityDelta: 1 + Math.floor(rand() * 20), unitPriceExclTax: 1 + Math.floor(rand() * 100000), vatRate: pick([3, 8, 17]) }] });
          amendments.push({ id: `am${step}`, status: "accepted", netExclTax: applied.totals.netExclTax });
          items = [...items, { id: `am${step}`, source: "amendment", originalContractQuantity: 0, ...applied.newItems[0], completedQuantity: 0, invoicedQuantity: 0 }];
          CT = computeProjectFinancials({ workItems: items, amendments, invoices: [], creditNotes: [], payments: [] }).CT;
          expect(CT).toBe(contractTotalFromWorkItems(items));
        }
        try {
          const inv = buildProgressInvoice({ workItems: items, CT, ADV, REC, recoveryMode, isFinal: false });
          for (const line of inv.progressLines) expect(line.thisAmountExclTax).toBeGreaterThanOrEqual(0);
          expect(inv.totals.totalExcludingTax).toBeGreaterThanOrEqual(0);
          REC += inv.recovery;
          invoices.push(progressInvoiceDoc(`p${step}`, inv));
          items = applyInvoiced(items, inv);
        } catch (error) {
          expect((error as FinanceError).code).toBe("NOTHING_TO_INVOICE");
        }
        const f = computeProjectFinancials({ workItems: items, amendments, invoices, creditNotes: [], payments: [] });
        expect(f.R).toBe(f.CT - f.I);
        expect(f.REC).toBe(REC);
      }

      let finalRecovery = 0;
      try {
        const final = buildProgressInvoice({ workItems: items, CT, ADV, REC, recoveryMode, isFinal: true });
        expect(final.totals.totalExcludingTax).toBeGreaterThanOrEqual(0);
        finalRecovery = final.recovery;
        invoices.push(progressInvoiceDoc("final", final, "final"));
        items = applyInvoiced(items, final);
      } catch (error) {
        // Everything was already invoiced by progress invoices: nothing left, and the advance must be fully recovered.
        expect((error as FinanceError).code).toBe("NOTHING_TO_INVOICE");
      }
      const done = computeProjectFinancials({ workItems: items, amendments, invoices, creditNotes: [], payments: [] });
      expect(invoices.reduce((sum, inv) => sum + inv.totalExcludingTax, 0)).toBe(CT);
      expect(REC + finalRecovery).toBe(ADV);
      expect(done.REC).toBe(done.ADV);
      expect(done.R).toBe(0);
    }
  });
});
