/**
 * Client spec 21 Dec 2026 §4 (invoicing): schedule steps and types, monthly situations, retention (free % and
 * months, release from the PV de réception, bank guarantee), reminders, the situation PDF (overall progress) and the
 * VAT breakdown by rate.
 */
import { describe, expect, it } from "vitest";

import { buildVatRateBreakdown, invoiceVatByRate, nearestRate } from "@/lib/accounting/vat-rates";
import { monthlySituations, monthsBetween } from "@/lib/construction/monthly-schedule";
import { bankGuaranteeReminderDue, retentionReminderDue } from "@/lib/construction/retention-reminder-pass";
import { addMonthsToDay, computeRetention, effectiveRetentionPercent, retentionReleaseInfo } from "@/lib/construction/retention";
import { overallProgressPercent } from "@/lib/pdf/project-billing-pdf";
import { PAYMENT_STEPS_MAX, paymentStepTypeOfLabel, termsErrors, termsPayload, termsFromQuote } from "@/lib/quotes/terms";
import { SCHEDULE_ENTRIES_MAX, scheduleUpdateSchema } from "@/validators/project-billing.schema";

describe("§4.1 invoice schedule: no 50-step limit, types kept from the quote", () => {
  it("accepts far more than 50 steps", () => {
    expect(SCHEDULE_ENTRIES_MAX).toBeGreaterThanOrEqual(120);
    expect(PAYMENT_STEPS_MAX).toBeGreaterThanOrEqual(120);
    const entries = Array.from({ length: 60 }, (_, index) => ({ type: "progress", mode: "from_progress", value: null, label: null, plannedDate: `2027-${String((index % 12) + 1).padStart(2, "0")}-28`, autoPropose: true }));
    const parsed = scheduleUpdateSchema.safeParse({ advanceRecoveryMode: "prorata", retentionPercent: 5, entries });
    expect(parsed.success).toBe(true);
  });

  it("keeps the chosen type of each quote step (Acompte / Situation / Solde), not « Acompte » everywhere", () => {
    const state = termsFromQuote({ paymentSchedule: [{ label: "À la commande", percent: 30 }, { label: "Mi-chantier", percent: 40 }, { label: "Fin", percent: 30, type: "final" }] } as never);
    expect(state.paymentSchedule.map((step) => step.type)).toEqual(["advance", "progress", "final"]);
    state.paymentSchedule[0].type = "progress";
    const payload = termsPayload(state) as { paymentSchedule: Array<{ type: string }> };
    expect(payload.paymentSchedule.map((step) => step.type)).toEqual(["progress", "progress", "final"]);
  });

  it("guesses the type from the label when none was chosen", () => {
    expect(paymentStepTypeOfLabel("Acompte à la commande")).toBe("advance");
    expect(paymentStepTypeOfLabel("Situation n° 2")).toBe("progress");
    expect(paymentStepTypeOfLabel("Solde à la réception")).toBe("final");
  });
});

describe("§4.1 « Générer des situations mensuelles du mois X au mois Y »", () => {
  it("one situation per month, on the last day, numbered after the existing ones", () => {
    const result = monthlySituations({ from: "2027-01", to: "2027-04", existingSituations: 2, locale: "fr" });
    expect(result.map((entry) => entry.plannedDate)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(result[0].label).toBe("Situation n° 3 – janvier 2027");
    expect(result.every((entry) => entry.type === "progress" && entry.mode === "from_progress")).toBe(true);
  });

  it("skips months that already have a situation and refuses a reversed range", () => {
    const result = monthlySituations({ from: "2027-01", to: "2027-03", existingSituations: 1, takenMonths: ["2027-02"], locale: "fr" });
    expect(result.map((entry) => entry.plannedDate)).toEqual(["2027-01-31", "2027-03-31"]);
    expect(result.map((entry) => entry.label)).toEqual(["Situation n° 2 – janvier 2027", "Situation n° 3 – mars 2027"]);
    expect(monthsBetween("2027-05", "2027-01")).toEqual([]);
    expect(monthsBetween("2027-11", "2028-02")).toEqual(["2027-11", "2027-12", "2028-01", "2028-02"]);
  });
});

describe("§4.1 retention: free %, free duration, release from the PV de réception", () => {
  it("accepts any % (10 % is advice, not a limit) and any whole number of months", () => {
    expect(computeRetention({ invoiceKind: "progress", totalIncludingTax: 100_000, percent: 15 })).toEqual({ percent: 15, amount: 15_000 });
    const state = termsFromQuote({ retentionPercent: 12, retentionMonths: 36 } as never);
    expect(termsErrors(state).retentionPercent).toBeUndefined();
    expect(termsErrors(state).retentionMonths).toBeUndefined();
    expect(termsErrors({ ...state, retentionMonths: "1.5" }).retentionMonths).toBe("quoteTerms.validation.retentionMonthsRange");
  });

  it("release = PV de réception + X months; before the PV: « à la réception + X mois »", () => {
    expect(retentionReleaseInfo({ months: 12, receptionDay: "2027-03-15" })).toEqual({ releaseDay: "2028-03-15", basis: "reception" });
    expect(retentionReleaseInfo({ months: 2, receptionDay: null })).toEqual({ releaseDay: null, basis: "awaitingReception" });
    expect(retentionReleaseInfo({ months: null, receptionDay: "2027-03-15", legacyReleaseDay: "2027-12-31" })).toEqual({ releaseDay: "2027-12-31", basis: "fixedDate" });
    expect(addMonthsToDay("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsToDay("2027-08-31", 6)).toBe("2028-02-29");
  });

  it("a bank guarantee replaces the retention: nothing is withheld", () => {
    expect(effectiveRetentionPercent("bank_guarantee", 5)).toBe(0);
    expect(effectiveRetentionPercent("retention", 5)).toBe(5);
  });

  it("reminds on the release day once, and 30 days before the bank guarantee expires", () => {
    expect(retentionReminderDue("2028-03-14", "2028-03-15", null)).toBe(false);
    expect(retentionReminderDue("2028-03-15", "2028-03-15", null)).toBe(true);
    expect(retentionReminderDue("2028-04-01", "2028-03-15", "2028-03-15")).toBe(false);
    // A new PV date → a new release day → a new reminder.
    expect(retentionReminderDue("2028-05-01", "2028-04-20", "2028-03-15")).toBe(true);
    expect(bankGuaranteeReminderDue("2027-05-01", "2027-06-15", null)).toBe(false);
    expect(bankGuaranteeReminderDue("2027-05-16", "2027-06-15", null)).toBe(true);
    expect(bankGuaranteeReminderDue("2027-05-20", "2027-06-15", "2027-06-15")).toBe(false);
    expect(bankGuaranteeReminderDue("2027-06-16", "2027-06-15", null)).toBe(false);
  });
});

describe("§4.2 situation / décompte: overall progress", () => {
  it("weights each line's cumulative % by its contract value", () => {
    const lines = [
      { contractQuantity: 120, unitPriceExclTax: 5_000, cumulativePercent: 25 },
      { contractQuantity: 1, unitPriceExclTax: 400_000, cumulativePercent: 50 },
    ];
    // (600 000 × 25 % + 400 000 × 50 %) / 1 000 000 = 35 %
    expect(overallProgressPercent(lines)).toBe(35);
    expect(overallProgressPercent([])).toBeNull();
  });
});

describe("§4.3 VAT summary broken down by rate", () => {
  it("splits an invoice by its line rates and keeps its exact totals", () => {
    const parts = invoiceVatByRate({ lines: [{ vatRate: 17, excl: 100_000 }, { vatRate: 3, excl: 50_000 }], totalExcl: 150_000, totalVat: 18_500 });
    expect(parts).toEqual([{ rate: 17, excl: 100_000, vat: 17_000 }, { rate: 3, excl: 50_000, vat: 1_500 }]);
    // Overall discount: lines say 150 000, the invoice 135 000 → pro rata, parts still add up to the invoice.
    const discounted = invoiceVatByRate({ lines: [{ vatRate: 17, excl: 100_000 }, { vatRate: 3, excl: 50_000 }], totalExcl: 135_000, totalVat: 16_650 });
    expect(discounted.reduce((sum, part) => sum + part.excl, 0)).toBe(135_000);
    expect(discounted.reduce((sum, part) => sum + part.vat, 0)).toBe(16_650);
    expect(invoiceVatByRate({ lines: [], totalExcl: 10_000, totalVat: 1_700 })).toEqual([{ rate: 17, excl: 10_000, vat: 1_700 }]);
    expect(nearestRate(16.98)).toBe(17);
  });

  it("lists 17 / 14 / 8 / 3 / 0 % with base, collected, deductible and balance", () => {
    const rows = buildVatRateBreakdown([
      { type: "sale", vatByRate: [{ rate: 17, excl: 100_000, vat: 17_000 }, { rate: 3, excl: 50_000, vat: 1_500 }] },
      { type: "sale", vatByRate: [{ rate: 17, excl: -10_000, vat: -1_700 }] },
      { type: "purchase", vatByRate: [{ rate: 17, excl: 20_000, vat: 3_400 }, { rate: 8, excl: 5_000, vat: 400 }] },
    ]);
    expect(rows.map((row) => row.rate)).toEqual([17, 14, 8, 3, 0]);
    expect(rows[0]).toEqual({ rate: 17, salesBase: 90_000, collected: 15_300, purchaseBase: 20_000, deductible: 3_400, balance: 11_900 });
    expect(rows[2]).toMatchObject({ rate: 8, deductible: 400, balance: -400 });
    expect(rows[3]).toMatchObject({ rate: 3, collected: 1_500, balance: 1_500 });
  });
});
