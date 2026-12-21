/**
 * Test report (Construction / Étanchéité): pure helpers behind items C4 (work items added by hand), C6 (retenue de
 * garantie) and C8 (company details required on a sent quote).
 */
import { describe, expect, it } from "vitest";

import { computeRetention, normaliseRetentionPercent, payableTotalOf, retainedAmountOf, retentionTotals, withholdsRetention } from "@/lib/construction/retention";
import { COMPANY_INFO_FIELDS, missingCompanyInfo } from "@/lib/quotes/company-info";
import { scheduleUpdateSchema } from "@/validators/project-billing.schema";
import { createWorkItemSchema } from "@/validators/work-item.schema";

describe("C6 retenue de garantie", () => {
  // Client spec 21 Dec 2026 §4.1: « % libre » (10 % stays a warning in the UI), clamped to 0–100.
  it("normalises the percentage to 0–100 with 2 decimals", () => {
    expect(normaliseRetentionPercent(5)).toBe(5);
    expect(normaliseRetentionPercent(5.125)).toBe(5.13);
    expect(normaliseRetentionPercent(25)).toBe(25);
    expect(normaliseRetentionPercent(250)).toBe(100);
    expect(normaliseRetentionPercent(-1)).toBe(0);
    expect(normaliseRetentionPercent("5")).toBe(0);
    expect(normaliseRetentionPercent(Number.NaN)).toBe(0);
  });

  it("only withholds on progress and final invoices", () => {
    expect(withholdsRetention("progress")).toBe(true);
    expect(withholdsRetention("final")).toBe(true);
    expect(withholdsRetention("advance")).toBe(false);
    expect(withholdsRetention("full")).toBe(false);
    expect(withholdsRetention(null)).toBe(false);
  });

  it("withholds the percentage of the total including VAT, rounded once to the cent", () => {
    expect(computeRetention({ invoiceKind: "progress", totalIncludingTax: 117_000, percent: 5 })).toEqual({ percent: 5, amount: 5_850 });
    // 5 % of 333.33 € = 16.6665 € → 16.67 €
    expect(computeRetention({ invoiceKind: "final", totalIncludingTax: 33_333, percent: 5 })).toEqual({ percent: 5, amount: 1_667 });
    expect(computeRetention({ invoiceKind: "advance", totalIncludingTax: 117_000, percent: 5 })).toBeNull();
    expect(computeRetention({ invoiceKind: "progress", totalIncludingTax: 117_000, percent: 0 })).toBeNull();
    expect(computeRetention({ invoiceKind: "progress", totalIncludingTax: 0, percent: 5 })).toBeNull();
  });

  it("makes only the net due until the retention is released", () => {
    const withheld = { totalIncludingTax: 117_000, retention: { percent: 5, amount: 5_850, releasedAt: null } };
    expect(retainedAmountOf(withheld)).toBe(5_850);
    expect(payableTotalOf(withheld)).toBe(111_150);
    const released = { totalIncludingTax: 117_000, retention: { percent: 5, amount: 5_850, releasedAt: "2027-06-01T00:00:00.000Z" } };
    expect(retainedAmountOf(released)).toBe(0);
    expect(payableTotalOf(released)).toBe(117_000);
    expect(payableTotalOf({ totalIncludingTax: 50_000, retention: null })).toBe(50_000);
    expect(payableTotalOf(null)).toBe(0);
  });

  it("sums withheld and released retention", () => {
    expect(
      retentionTotals([
        { retention: { percent: 5, amount: 1_000, releasedAt: null } },
        { retention: { percent: 5, amount: 2_000, releasedAt: new Date("2027-01-01") } },
        { retention: null },
        {},
      ])
    ).toEqual({ withheld: 1_000, released: 2_000, total: 3_000 });
  });

  it("accepts a retention of 0 to 100 % and a release date on the schedule", () => {
    expect(scheduleUpdateSchema.safeParse({ entries: [], retentionPercent: 5, retentionReleaseDate: "2027-06-30" }).success).toBe(true);
    expect(scheduleUpdateSchema.safeParse({ entries: [], retentionPercent: 5.1 }).success).toBe(true);
    expect(scheduleUpdateSchema.safeParse({ entries: [], retentionPercent: 0, retentionReleaseDate: null }).success).toBe(true);
    expect(scheduleUpdateSchema.safeParse({ entries: [] }).success).toBe(true);
    expect(scheduleUpdateSchema.safeParse({ entries: [], retentionPercent: 12 }).success).toBe(true);
    expect(scheduleUpdateSchema.safeParse({ entries: [], retentionPercent: 101 }).success).toBe(false);
    expect(scheduleUpdateSchema.safeParse({ entries: [], retentionPercent: -1 }).success).toBe(false);
    expect(scheduleUpdateSchema.safeParse({ entries: [], retentionPercent: 5.123 }).success).toBe(false);
  });
});

describe("C4 work items added by hand", () => {
  it("needs a description and, for an item, a positive quantity with 3 decimals at most", () => {
    expect(createWorkItemSchema.safeParse({ description: "Étanchéité toiture", contractQuantity: 12.5, unit: "m2", unitPriceExcludingTax: 4_500, vatRate: 17 }).success).toBe(true);
    expect(createWorkItemSchema.safeParse({ description: "Pose", contractQuantity: 1.005 }).success).toBe(true);
    expect(createWorkItemSchema.safeParse({ description: "Pose", contractQuantity: 1.0005 }).success).toBe(false);
    expect(createWorkItemSchema.safeParse({ description: "Pose" }).success).toBe(false);
    expect(createWorkItemSchema.safeParse({ description: "Pose", contractQuantity: 0 }).success).toBe(false);
    expect(createWorkItemSchema.safeParse({ description: "   ", contractQuantity: 1 }).success).toBe(false);
    expect(createWorkItemSchema.safeParse({ description: "Pose", contractQuantity: 1, unitPriceExcludingTax: 12.5 }).success).toBe(false);
  });

  it("accepts a section without a quantity and refuses other kinds", () => {
    const section = createWorkItemSchema.safeParse({ kind: "section", description: "Lot 1 – Toiture" });
    expect(section.success).toBe(true);
    expect(createWorkItemSchema.safeParse({ kind: "subtotal", description: "x", contractQuantity: 1 }).success).toBe(false);
    const item = createWorkItemSchema.parse({ description: "Pose", contractQuantity: 2, unit: "" });
    expect(item.kind).toBe("item");
    expect(item.unit ?? null).toBeNull();
  });
});

describe("C8 company details on a sent quote", () => {
  it("lists every missing detail without a profile", () => {
    expect(missingCompanyInfo(null)).toEqual([...COMPANY_INFO_FIELDS]);
  });

  it("lists the empty phone, address and VAT number", () => {
    expect(missingCompanyInfo({ phone: "  ", address: "", vatNumber: null })).toEqual(["phone", "address", "vatNumber"]);
    expect(missingCompanyInfo({ phone: "+352 123", address: "1 rue X, Luxembourg", vatNumber: "LU12345678" })).toEqual([]);
  });

  it("accepts a structured address instead of the one-line address", () => {
    expect(missingCompanyInfo({ phone: "+352 123", address: null, city: "Luxembourg", vatNumber: "LU12345678" })).toEqual([]);
  });
});
