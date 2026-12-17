/**
 * Client report of 17 Dec 2026, project screens (pure helpers):
 * - R2: effective cost rate (snapshot, else the worker's current rate);
 * - R12: the « Marché HT » and « Facturé HT » tiles say which chantiers they cover;
 * - R14: « Prospect » (draft) is not a start status of a project made from a signed quote;
 * - R15: country names (FR / EN, any case or accents) become ISO codes, else the company's country.
 */
import { describe, expect, it } from "vitest";

import { initialProjectForm, isQuoteProjectStartStatus, type QuoteForProject } from "@/components/quotes/CreateProjectPanel";
import { buildKpiTiles, projectScopeKey } from "@/lib/construction/dashboard-widgets";
import type { DashboardKpis } from "@/lib/construction/dashboard-types";
import { countryCodeOrFallback } from "@/lib/countries";
import { effectiveCostRate } from "@/lib/profitability/compute";
import { createProjectFromQuoteSchema, QUOTE_PROJECT_START_STATUSES } from "@/validators/work-item.schema";

describe("R2: effective cost rate", () => {
  it("snapshot first, then the worker's rate, else null", () => {
    expect(effectiveCostRate(40, 50)).toBe(40);
    expect(effectiveCostRate(0, 50)).toBe(0);
    expect(effectiveCostRate(null, 50)).toBe(50);
    expect(effectiveCostRate(undefined, undefined)).toBeNull();
    expect(effectiveCostRate(null, Number.NaN)).toBeNull();
  });
});

describe("R12: money tiles scope", () => {
  const kpis: DashboardKpis = {
    projects: { activeCount: 1, upcomingCount: 0, delayedCount: 0 },
    team: { assignedEmployees: 0, absentToday: 0, available: 0 },
    money: {
      contractualHT: 100000,
      completedHT: 0,
      invoicedHT: 30000,
      invoicedInPeriodHT: 30000,
      paymentsReceivedTTC: 0,
      paymentsReceivedToDateTTC: 0,
      outstandingTTC: 0,
      completedNotInvoicedHT: 0,
      remainingToInvoiceOnContractHT: 70000,
    },
  };

  it("default / all / custom statuses", () => {
    expect(projectScopeKey(undefined)).toBe("default");
    expect(projectScopeKey(["on_hold", "planned", "in_progress"])).toBe("default");
    expect(projectScopeKey(["draft", "planned", "in_progress", "on_hold", "completed"])).toBe("all");
    expect(projectScopeKey(["completed"])).toBe("custom");
  });

  it("« Marché HT » and « Facturé HT » carry the same scope", () => {
    const tiles = buildKpiTiles(kpis, ["completed"]).money!;
    const scopeOf = (key: string) => tiles.find((tile) => tile.apiKey === key)?.scope;
    expect(scopeOf("contractualHT")).toBe("custom");
    expect(scopeOf("invoicedHT")).toBe("custom");
    expect(buildKpiTiles(kpis).money!.find((tile) => tile.apiKey === "invoicedHT")?.scope).toBe("default");
  });
});

describe("R14: start status of a project made from a signed quote", () => {
  it("draft is neither offered nor accepted", () => {
    expect(QUOTE_PROJECT_START_STATUSES).not.toContain("draft");
    expect(isQuoteProjectStartStatus("draft")).toBe(false);
    expect(isQuoteProjectStartStatus("planned")).toBe(true);
    expect(createProjectFromQuoteSchema.safeParse({ status: "draft" }).success).toBe(false);
    expect(createProjectFromQuoteSchema.safeParse({ status: "in_progress" }).success).toBe(true);
  });
});

describe("R15: site address country", () => {
  it("maps names to ISO codes with the company's country as fallback", () => {
    expect(countryCodeOrFallback("Luxembourg", null)).toBe("LU");
    expect(countryCodeOrFallback("ALLEMAGNE", null)).toBe("DE");
    expect(countryCodeOrFallback("belgique", null)).toBe("BE");
    expect(countryCodeOrFallback("Germany", null)).toBe("DE");
    expect(countryCodeOrFallback("Suède", null)).toBe("SE");
    expect(countryCodeOrFallback("fr", null)).toBe("FR");
    expect(countryCodeOrFallback("Atlantis", "Luxembourg")).toBe("LU");
    expect(countryCodeOrFallback("", "FR")).toBe("FR");
    expect(countryCodeOrFallback(null, null)).toBeNull();
  });

  it("the API takes a country name and stores the code", () => {
    const parsed = createProjectFromQuoteSchema.parse({ siteAddress: { country: "Luxembourg" } });
    expect(parsed.siteAddress?.country).toBe("LU");
  });

  it("the form prefills the code from the client's address, else the company's country", () => {
    const quote: QuoteForProject = {
      _id: "q1",
      quoteNumber: "DEV-1",
      clientSnapshot: { fullName: "Client", addressDetails: { streetName: "rue Haute", postalCode: "4210", city: "Esch", country: "Luxembourg" } },
    };
    expect(initialProjectForm(quote).country).toBe("LU");
    expect(initialProjectForm({ ...quote, clientSnapshot: { fullName: "Client", addressDetails: { country: "Atlantis" } } }, "France").country).toBe("FR");
    expect(initialProjectForm(quote).status).toBe("planned");
  });
});
