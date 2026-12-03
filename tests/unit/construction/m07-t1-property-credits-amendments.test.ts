/**
 * M07/T1: seeded property test (500 random projects, no extra library) that goes further than the B2 one: multi-VAT
 * items, add / modify / remove amendments between invoices (contract changes, M07-D9), second advances through the
 * (ADV − REC) + new ≤ CT − WB guard (M07-D11), credit notes by integer quantities (reduce invoicedQuantity, D10, and
 * are billed again later) and by amount (do not), and both recovery modes. Checked after EVERY step:
 *   - every invoice: lines ≥ 0, HT = work − recovery ≥ 0, Σ recovery per rate = recovery, Σ HT per rate = HT,
 *     VAT per rate = round(HT_r × r), TTC = HT + VAT; every credit note likewise;
 *   - §5: CT = C0 + A = Σ lineValue(contract) both ways; I = Σ issued HT − Σ credit notes HT = ADV + WB − REC;
 *     INV_TTC = Σ TTC − Σ credit TTC; R = CT − I; WNI = max(0, W − WB); 0 ≤ REC ≤ ADV.
 * After the final invoice: every quantity is invoiced up to the contract and R = (credited by amount) − (ADV − REC);
 * without removals after an advance, REC = ADV and so R = credited by amount (0 when none).
 */
import { describe, expect, it } from "vitest";

import {
  applyAmendment,
  buildAdvanceInvoice,
  buildCreditNote,
  buildProgressInvoice,
  computeProjectFinancials,
  contractTotalFromWorkItems,
  dominantVatRate,
  FinanceError,
  invoiceVatBases,
  vatOf,
  type CreditNote,
  type FinanceInvoice,
  type FinanceWorkItem,
  type ProgressInvoice,
} from "@/lib/construction/project-finance";
import { roundQty } from "@/lib/money";

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Issued = { doc: FinanceInvoice; inv?: ProgressInvoice; credited: number; creditedQty: Map<string, number> };

function expectInvoiceConsistent(inv: ProgressInvoice, label: string) {
  for (const line of inv.progressLines) expect(line.thisAmountExclTax, label).toBeGreaterThanOrEqual(0);
  expect(inv.totals.totalExcludingTax, label).toBe(inv.workBilled - inv.recovery);
  expect(inv.totals.totalExcludingTax, label).toBeGreaterThanOrEqual(0);
  expect(inv.recoveryByRate.reduce((sum, row) => sum + row.amountExclTax, 0), label).toBe(inv.recovery);
  expect(inv.vatByRate.reduce((sum, row) => sum + row.amountExclTax, 0), label).toBe(inv.totals.totalExcludingTax);
  for (const row of inv.vatByRate) expect(row.vatAmount, label).toBe(vatOf(row.amountExclTax, row.vatRate));
  expect(inv.totals.totalIncludingTax, label).toBe(inv.totals.totalExcludingTax + inv.totals.totalVat);
}

function expectCreditConsistent(credit: CreditNote, label: string) {
  expect(credit.amountExclTax, label).toBeGreaterThan(0);
  expect(credit.vatByRate.reduce((sum, row) => sum + row.amountExclTax, 0), label).toBe(credit.amountExclTax);
  for (const row of credit.vatByRate) expect(row.vatAmount, label).toBe(vatOf(row.amountExclTax, row.vatRate));
  expect(credit.totals.totalIncludingTax, label).toBe(credit.totals.totalExcludingTax + credit.totals.totalVat);
}

describe("property: 500 random multi-VAT projects with amendments, second advances and credit notes (seeded PRNG)", () => {
  it("every §5 identity holds after every step, and the final invoice closes the contract", () => {
    const rand = mulberry32(20261206);
    const pick = <T>(values: readonly T[]) => values[Math.floor(rand() * values.length)];
    const stats = { amendments: 0, removals: 0, creditLines: 0, creditAmounts: 0, secondAdvances: 0, refusedAdvances: 0, finals: 0 };

    for (let project = 0; project < 500; project += 1) {
      const label = `project ${project}`;
      let items: FinanceWorkItem[] = Array.from({ length: 1 + Math.floor(rand() * 6) }, (_, index) => {
        const contractQuantity = rand() < 0.5 ? 1 + Math.floor(rand() * 200) : roundQty(0.001 + rand() * 300);
        return {
          id: `w${index}`,
          source: "quote",
          originalContractQuantity: contractQuantity,
          contractQuantity,
          unitPriceExclTax: 1 + Math.floor(rand() * 300000),
          vatRate: pick([0, 3, 8, 14, 17]),
          completedQuantity: 0,
          invoicedQuantity: 0,
        };
      });
      const recoveryMode = pick(["prorata", "final"] as const);
      const amendments: Array<{ id: string; status: string; netExclTax: number }> = [];
      const issued: Issued[] = [];
      const creditNotes: FinanceInvoice[] = [];
      let creditedByAmountOnWork = 0;
      let removalAfterAdvance = false;
      let ADV = 0;
      let REC = 0;
      let WB = 0;

      const financials = () =>
        computeProjectFinancials({ workItems: items, amendments, invoices: issued.map((row) => row.doc), creditNotes, payments: [] });

      const check = (step: string) => {
        const f = financials();
        const where = `${label} ${step}`;
        expect(f.CT, where).toBe(contractTotalFromWorkItems(items));
        expect(f.CT, where).toBe(f.C0 + f.A);
        const issuedHt = issued.reduce((sum, row) => sum + row.doc.totalExcludingTax, 0);
        const issuedTtc = issued.reduce((sum, row) => sum + row.doc.totalIncludingTax, 0);
        expect(f.I, where).toBe(issuedHt - creditNotes.reduce((sum, row) => sum + row.totalExcludingTax, 0));
        expect(f.I, where).toBe(f.ADV + f.WB - f.REC);
        expect(f.INV_TTC, where).toBe(issuedTtc - creditNotes.reduce((sum, row) => sum + row.totalIncludingTax, 0));
        expect(f.R, where).toBe(f.CT - f.I);
        expect(f.WNI, where).toBe(Math.max(0, f.W - f.WB));
        expect([f.ADV, f.REC, f.WB], where).toEqual([ADV, REC, WB]);
        expect(f.REC, where).toBeGreaterThanOrEqual(0);
        expect(f.REC, where).toBeLessThanOrEqual(f.ADV);
        return f;
      };

      const issueAdvance = (percent: number) => {
        const f = check("before advance");
        try {
          const advance = buildAdvanceInvoice({ CT: f.CT, ADV, WB, REC, mode: "percent", value: percent, vatRate: dominantVatRate(items) });
          expect(ADV - REC + advance.amountExclTax).toBeLessThanOrEqual(f.CT - WB);
          ADV += advance.amountExclTax;
          issued.push({ doc: { id: `adv${issued.length}`, invoiceKind: "advance", totalExcludingTax: advance.totals.totalExcludingTax, totalIncludingTax: advance.totals.totalIncludingTax }, credited: 0, creditedQty: new Map() });
          return true;
        } catch (error) {
          expect((error as FinanceError).code, label).toBe("ADVANCE_EXCEEDS_CONTRACT");
          return false;
        }
      };

      const issueProgress = (isFinal: boolean) => {
        const f = check(isFinal ? "before final" : "before progress");
        try {
          const inv = buildProgressInvoice({ workItems: items, CT: f.CT, ADV, REC, recoveryMode, isFinal });
          expectInvoiceConsistent(inv, label);
          REC += inv.recovery;
          WB += inv.workBilled;
          const id = `${isFinal ? "fin" : "p"}${issued.length}`;
          issued.push({
            doc: { id, invoiceKind: isFinal ? "final" : "progress", totalExcludingTax: inv.totals.totalExcludingTax, totalIncludingTax: inv.totals.totalIncludingTax, progressLines: inv.progressLines, advanceRecovery: { amountExclTax: inv.recovery } },
            inv,
            credited: 0,
            creditedQty: new Map(),
          });
          const after = new Map(inv.progressLines.map((line) => [line.workItemId, line.cumulativeQuantity]));
          items = items.map((wi) => (after.has(wi.id) ? { ...wi, invoicedQuantity: after.get(wi.id)! } : wi));
        } catch (error) {
          expect((error as FinanceError).code, label).toBe("NOTHING_TO_INVOICE");
        }
      };

      const amend = (step: number) => {
        const active = items.filter((wi) => wi.status !== "removed");
        const lines = [];
        const roll = rand();
        if (roll < 0.4 || active.length === 0) {
          lines.push({ action: "add" as const, description: "extra", quantityDelta: 1 + Math.floor(rand() * 30), unitPriceExclTax: 1 + Math.floor(rand() * 100000), vatRate: pick([3, 8, 17]) });
        } else {
          const wi = pick(active);
          const free = roundQty(wi.contractQuantity - (wi.invoicedQuantity ?? 0));
          if (roll < 0.7) {
            lines.push({ action: "modify_quantity" as const, workItemId: wi.id, description: "more", quantityDelta: 1 + Math.floor(rand() * 10), unitPriceExclTax: 1, vatRate: 0 });
          } else if (free > 0) {
            // remove between 0.001 and everything not yet invoiced
            const delta = -Math.max(0.001, roundQty(free * (rand() < 0.3 ? 1 : rand())));
            lines.push({ action: "remove" as const, workItemId: wi.id, description: "less", quantityDelta: delta, unitPriceExclTax: 1, vatRate: 0 });
            if (ADV > 0) removalAfterAdvance = true;
            stats.removals += 1;
          } else return;
        }
        const applied = applyAmendment({ workItems: items, lines });
        stats.amendments += 1;
        const id = `am${step}`;
        amendments.push({ id, status: "accepted", netExclTax: applied.totals.netExclTax });
        const updates = new Map(applied.updates.map((update) => [update.workItemId, update]));
        items = items.map((wi) => {
          const update = updates.get(wi.id);
          return update ? { ...wi, contractQuantity: update.contractQuantity, status: update.removed ? "removed" : wi.status } : wi;
        });
        for (const created of applied.newItems) {
          items.push({ id: `${id}.${created.lineIndex}`, source: "amendment", originalContractQuantity: 0, ...created, completedQuantity: 0, invoicedQuantity: 0 });
        }
        check(`after amendment ${step}`);
      };

      const creditOne = () => {
        const candidates = issued.filter((row) => row.inv && row.doc.totalExcludingTax - row.credited > 0);
        if (candidates.length === 0) return;
        const target = pick(candidates);
        const original = {
          invoiceKind: target.doc.invoiceKind,
          totalExcludingTax: target.doc.totalExcludingTax,
          creditedAmountExclTax: target.credited,
          vatByRate: invoiceVatBases({ invoiceKind: target.doc.invoiceKind, progressLines: target.inv!.progressLines, advanceRecovery: { vatByRate: target.inv!.recoveryByRate } }),
          progressLines: target.inv!.progressLines,
        };
        let credit: CreditNote;
        const lineCandidates = target.inv!.progressLines
          .map((line) => ({ line, room: Math.floor(roundQty(line.thisQuantity - (target.creditedQty.get(line.workItemId) ?? 0))) }))
          .filter((entry) => entry.room >= 1);
        try {
          if (rand() < 0.6 && lineCandidates.length > 0) {
            // Integer quantities: with integer-cent prices the credited value equals the value billed again later.
            const { line, room } = pick(lineCandidates);
            const quantity = 1 + Math.floor(rand() * room);
            credit = buildCreditNote({ original, lines: [{ workItemId: line.workItemId, quantity }], alreadyCredited: target.creditedQty });
            target.creditedQty.set(line.workItemId, (target.creditedQty.get(line.workItemId) ?? 0) + quantity);
            items = items.map((wi) => (wi.id === line.workItemId ? { ...wi, invoicedQuantity: roundQty((wi.invoicedQuantity ?? 0) - quantity) } : wi));
            stats.creditLines += 1;
          } else {
            const available = target.doc.totalExcludingTax - target.credited;
            credit = buildCreditNote({ original, amountExclTax: 1 + Math.floor(rand() * available) });
            creditedByAmountOnWork += credit.amountExclTax;
            stats.creditAmounts += 1;
          }
        } catch (error) {
          // A credit by quantities worth more than what is left of the invoice (its advance recovery lowered it).
          expect((error as FinanceError).code, label).toBe("CREDIT_EXCEEDS_INVOICE");
          return;
        }
        expectCreditConsistent(credit, label);
        expect(credit.amountExclTax).toBeLessThanOrEqual(target.doc.totalExcludingTax - target.credited);
        target.credited += credit.amountExclTax;
        WB -= credit.amountExclTax;
        creditNotes.push({ id: `cn${creditNotes.length}`, invoiceKind: "credit_note", creditNoteOfInvoiceId: target.doc.id, totalExcludingTax: credit.totals.totalExcludingTax, totalIncludingTax: credit.totals.totalIncludingTax });
        check("after credit note");
      };

      if (rand() < 0.7) issueAdvance(1 + Math.floor(rand() * 50));
      const steps = Math.floor(rand() * 7);
      for (let step = 0; step < steps; step += 1) {
        items = items.map((wi) => ({ ...wi, completedQuantity: roundQty(Math.min(wi.contractQuantity, (wi.completedQuantity ?? 0) + rand() * wi.contractQuantity * 0.4)) }));
        if (rand() < 0.25) amend(step);
        // No advance after a credit note BY AMOUNT on work: the (ADV − REC) + new ≤ CT − WB guard then counts the
        // credited money as work still to invoice although its quantities stay invoiced (D10), so the final cannot
        // recover that advance (reported to the lead with a reproducer in the M07/T1 report; engine owned by the lead).
        if (rand() < 0.15 && creditedByAmountOnWork === 0) {
          if (issueAdvance(1 + Math.floor(rand() * 20))) stats.secondAdvances += 1;
          else stats.refusedAdvances += 1;
        }
        issueProgress(false);
        if (rand() < 0.3) creditOne();
      }

      items = items.map((wi) => ({ ...wi, completedQuantity: wi.contractQuantity }));
      issueProgress(true);
      stats.finals += 1;
      const done = check("after final");
      for (const wi of items) expect(wi.invoicedQuantity ?? 0, label).toBe(roundQty(Math.max(0, wi.contractQuantity)));
      expect(done.R, label).toBe(creditedByAmountOnWork - (done.ADV - done.REC));
      if (!removalAfterAdvance) {
        expect(done.REC, label).toBe(done.ADV);
        expect(done.R, label).toBe(creditedByAmountOnWork);
      }
    }

    // The generator really exercised every path (guards against a silently degenerate PRNG walk).
    expect(stats.finals).toBe(500);
    for (const [key, count] of Object.entries(stats)) expect(count, key).toBeGreaterThan(0);
  });
});

describe("rounding stress: 0.33 € and 33.33 € unit prices, 1/3-step quantities, credits by 1 unit between 10 progress invoices", () => {
  it("Σ invoices HT − Σ credit notes HT = CT after the final; REC = ADV; no line ever negative", () => {
    let items: FinanceWorkItem[] = [
      { id: "a", contractQuantity: 10, unitPriceExclTax: 33, vatRate: 17 },
      { id: "b", contractQuantity: 7.333, unitPriceExclTax: 3333, vatRate: 8 },
      { id: "c", contractQuantity: 3.667, unitPriceExclTax: 33, vatRate: 3 },
    ].map((wi) => ({ ...wi, completedQuantity: 0, invoicedQuantity: 0 }));
    const CT = contractTotalFromWorkItems(items);
    const advance = buildAdvanceInvoice({ CT, ADV: 0, mode: "percent", value: 33.333, vatRate: dominantVatRate(items) });
    let REC = 0;
    let net = advance.amountExclTax;
    for (let step = 1; step <= 10; step += 1) {
      items = items.map((wi) => ({ ...wi, completedQuantity: Math.min(wi.contractQuantity, roundQty(Math.round(((wi.contractQuantity * step) / 11) * 3) / 3)) }));
      const inv = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC, recoveryMode: "prorata", isFinal: false });
      expectInvoiceConsistent(inv, `step ${step}`);
      REC += inv.recovery;
      net += inv.totals.totalExcludingTax;
      const after = new Map(inv.progressLines.map((line) => [line.workItemId, line.cumulativeQuantity]));
      items = items.map((wi) => (after.has(wi.id) ? { ...wi, invoicedQuantity: after.get(wi.id)! } : wi));
      // Every third invoice: credit 1 unit of item "a" when this invoice billed at least one unit of it.
      const lineA = inv.progressLines.find((line) => line.workItemId === "a");
      if (step % 3 === 0 && lineA && lineA.thisQuantity >= 1) {
        const credit = buildCreditNote({
          original: { invoiceKind: "progress", totalExcludingTax: inv.totals.totalExcludingTax, vatByRate: invoiceVatBases({ invoiceKind: "progress", progressLines: inv.progressLines, advanceRecovery: { vatByRate: inv.recoveryByRate } }), progressLines: inv.progressLines },
          lines: [{ workItemId: "a", quantity: 1 }],
        });
        expect(credit.amountExclTax).toBe(33);
        net -= credit.amountExclTax;
        items = items.map((wi) => (wi.id === "a" ? { ...wi, invoicedQuantity: roundQty(wi.invoicedQuantity! - 1) } : wi));
      }
    }
    const final = buildProgressInvoice({ workItems: items, CT, ADV: advance.amountExclTax, REC, recoveryMode: "prorata", isFinal: true });
    expectInvoiceConsistent(final, "final");
    REC += final.recovery;
    net += final.totals.totalExcludingTax;
    expect(net).toBe(CT);
    expect(REC).toBe(advance.amountExclTax);
  });
});
