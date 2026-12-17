/**
 * Client report 17 Dec 2026 — B5 (browser re-test). The « Nouvelle facture » wizard links a deposit to its schedule
 * step even when it is typed as an amount (66 640,19 € = 30 % of 222 133,96 €), and warns when that amount is the
 * one of a step already « Facturée ».
 */
import { describe, expect, it } from "vitest";

import { alreadyInvoicedScheduleStep, preselectedScheduleStep, wizardRequest } from "@/lib/construction/billing-ui";

const entry = (id: string, value: number, plannedDate: string, status = "planned") => ({ _id: id, type: "advance", mode: "percent", value, label: null, plannedDate, status });
const CONTRACT = 22_213_396;
const THIRTY = 6_664_019;

describe("B5 schedule step of a deposit typed as an amount", () => {
  it("preselects the earliest open % step the amount equals", () => {
    const entries = [entry("s3", 20, "2027-02-01"), entry("s1", 30, "2026-12-17"), entry("s2", 30, "2027-01-15")];
    const request = wizardRequest("advance_fixed", "66640,19");
    expect(preselectedScheduleStep(entries, "advance_fixed", request, { amountExclTax: THIRTY, contractTotal: CONTRACT })).toBe("s1");
    // Without the preview (amount not computed yet) nothing is guessed.
    expect(preselectedScheduleStep(entries, "advance_fixed", request, null)).toBe("");
  });

  it("moves on to the next open step once the first is invoiced, without a warning", () => {
    const entries = [entry("s1", 30, "2026-12-17", "issued"), entry("s2", 30, "2027-01-15")];
    const preview = { amountExclTax: THIRTY, contractTotal: CONTRACT };
    expect(preselectedScheduleStep(entries, "advance_fixed", wizardRequest("advance_fixed", "66640,19"), preview)).toBe("s2");
    expect(alreadyInvoicedScheduleStep(entries, "advance_fixed", preview)).toBeNull();
  });

  it("warns when the amount is only that of a step already invoiced", () => {
    const entries = [entry("s1", 30, "2026-12-17", "issued"), entry("s3", 20, "2027-02-01")];
    const preview = { amountExclTax: THIRTY, contractTotal: CONTRACT };
    expect(alreadyInvoicedScheduleStep(entries, "advance_fixed", preview)?._id).toBe("s1");
    expect(alreadyInvoicedScheduleStep(entries, "advance_percent", preview)?._id).toBe("s1");
    expect(alreadyInvoicedScheduleStep(entries, "progress", preview)).toBeNull();
    expect(alreadyInvoicedScheduleStep(entries, "advance_fixed", { amountExclTax: 1_000_000, contractTotal: CONTRACT })).toBeNull();
  });
});
