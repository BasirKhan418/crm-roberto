/**
 * M08/F3, F4, F6: pure helpers of the dashboard widgets (lib/construction/dashboard-widgets.ts), 100 % branches.
 * Golden values from M08 §5 (P1 / P2, asOf 2026-12-15T12:00:00Z), money in integer cents.
 */
import { describe, expect, it } from "vitest";

import type { DashboardDelayAlert, DashboardKpis, DashboardMaterialAlert } from "@/lib/construction/dashboard-types";
import {
  ALERTS_COLLAPSED_LIMIT,
  alertDay,
  alertWhen,
  buildKpiTiles,
  chartTotal,
  collapseAlerts,
  completedRatio,
  daysFromAsOf,
  delayReason,
  formatCount,
  formatLongDay,
  formatMoneyAxis,
  formatMoneyCompact,
  formatMoneyFull,
  formatPct,
  formatQuantity,
  formatRelativeDays,
  formatShortDay,
  isDelayAlert,
  materialReason,
  progressBucketLabel,
  progressChartRows,
  sortDelayAlerts,
  sortMaterialAlerts,
  statusChartRows,
  upcomingDaysOf,
} from "@/lib/construction/dashboard-widgets";
import { m08Messages } from "@/lib/i18n/m08-messages";
import { translate } from "@/lib/i18n/messages";

/** Intl uses (narrow) no-break spaces in French: compare with plain spaces. */
const plain = (text: string) => text.replace(/[  ]/g, " ");
const AS_OF = "2026-12-15T12:00:00.000Z";

const GOLDEN_KPIS: DashboardKpis = {
  projects: { activeCount: 1, upcomingCount: 1, delayedCount: 1 },
  team: { assignedEmployees: 4, absentToday: 1, available: 3 },
  money: {
    contractualHT: 2_100_000,
    completedHT: 550_000,
    invoicedHT: 430_000,
    invoicedInPeriodHT: 430_000,
    paymentsReceivedTTC: 300_000,
    paymentsReceivedToDateTTC: 300_000,
    outstandingTTC: 203_100,
    completedNotInvoicedHT: 120_000,
    remainingToInvoiceOnContractHT: 1_670_000,
  },
};

function delay(overrides: Partial<DashboardDelayAlert> = {}): DashboardDelayAlert {
  return {
    id: "delay:p1",
    kind: "behind",
    projectId: "p1",
    projectName: "Résidence Les Tilleuls",
    projectNumber: "PRJ-001",
    expectedPct: 73.3333,
    progressPct: 61.1111,
    gapPts: 12.2222,
    endDate: "2026-12-31",
    href: "/projects/p1?tab=progress",
    ...overrides,
  };
}

function material(overrides: Partial<DashboardMaterialAlert> = {}): DashboardMaterialAlert {
  return {
    id: "shortage:m1",
    kind: "shortage",
    projectId: "p2",
    projectName: "Bureau Kirchberg",
    projectNumber: "PRJ-002",
    requirementId: "m1",
    purchaseOrderId: null,
    purchaseOrderNumber: null,
    materialName: "membrane",
    unit: "m²",
    quantity: 30,
    neededBy: "2027-01-08",
    expectedDate: null,
    reason: "shortage",
    href: "/projects/p2?tab=materials",
    ...overrides,
  };
}

describe("formatting", () => {
  it("formats tile money in whole euros, full money with 2 decimals, axis money compact", () => {
    expect(plain(formatMoneyCompact("fr", 2_100_000))).toBe("21 000 €");
    expect(formatMoneyCompact("en", 2_100_000)).toBe("€21,000");
    expect(formatMoneyCompact("en", 120_050)).toBe("€1,201");
    expect(formatMoneyCompact("en", Number.NaN)).toBe("€0");
    expect(plain(formatMoneyFull("fr", 203_100))).toBe("2 031,00 €");
    expect(formatMoneyFull("en", Number.POSITIVE_INFINITY)).toBe("€0.00");
    expect(formatMoneyAxis("en", 1_200_000)).toBe("€12k");
    expect(plain(formatMoneyAxis("fr", 1_250_000))).toBe("12,5 k €");
  });

  it("formats counts, percentages (1 decimal) and days", () => {
    expect(formatCount("en", 1234)).toBe("1,234");
    expect(plain(formatCount("fr", 1234))).toBe("1 234");
    expect(formatPct("en", 61.1111)).toBe("61.1 %");
    expect(formatPct("fr", 61.1111)).toBe("61,1 %");
    expect(formatPct("en", Number.NaN)).toBe("0 %");
    expect(formatShortDay("fr", "2027-01-08")).toBe("08/01");
    expect(formatShortDay("en", "2027-01-08")).toBe("08/01");
    expect(formatLongDay("en", "2027-01-08")).toBe("08/01/2027");
  });

  it("counts whole days from asOf's Luxembourg day", () => {
    expect(daysFromAsOf(AS_OF, "2026-12-31")).toBe(16);
    expect(daysFromAsOf(AS_OF, "2026-12-15")).toBe(0);
    expect(daysFromAsOf(AS_OF, "2026-12-10")).toBe(-5);
    // 23:30 UTC on the 15th is already the 16th in Luxembourg.
    expect(daysFromAsOf("2026-12-15T23:30:00.000Z", "2026-12-16")).toBe(0);
    expect(daysFromAsOf(null, "2026-12-31")).toBeNull();
    expect(daysFromAsOf(undefined, "2026-12-31")).toBeNull();
    expect(daysFromAsOf(AS_OF, null)).toBeNull();
    expect(daysFromAsOf(AS_OF, "2026-02-30")).toBeNull();
    expect(daysFromAsOf("not a date", "2026-12-31")).toBeNull();
  });

  it("formats relative days in both locales", () => {
    expect(formatRelativeDays("en", 16)).toBe("in 16 days");
    expect(formatRelativeDays("en", -1)).toBe("yesterday");
    expect(plain(formatRelativeDays("fr", 16))).toBe("dans 16 jours");
    expect(formatRelativeDays("fr", 0)).toBe("aujourd’hui");
  });

  it("formats quantities with or without a unit", () => {
    expect(formatQuantity("en", 30, "m²")).toBe("30 m²");
    expect(formatQuantity("fr", 12.5, null)).toBe("12,5");
    expect(formatQuantity("en", Number.NaN, null)).toBe("0");
  });
});

describe("F3 KPI tiles", () => {
  it("builds only the operational row without kpis.money (no €0 and no lock for a technician)", () => {
    const { money, ...withoutMoney } = GOLDEN_KPIS;
    expect(money).toBeDefined();
    const rows = buildKpiTiles(withoutMoney);
    expect(rows.money).toBeNull();
    expect(rows.operational.map((tile) => [tile.apiKey, tile.action, tile.kind, tile.value])).toEqual([
      ["activeCount", "active", "count", 1],
      ["upcomingCount", "upcoming", "count", 1],
      ["delayedCount", "delayed", "count", 1],
      ["assignedEmployees", "team", "count", 4],
      ["absentToday", "team", "count", 1],
      ["available", "team", "count", 3],
    ]);
    expect(rows.operational.find((tile) => tile.apiKey === "delayedCount")?.variant).toBe("red-bold");
  });

  it("builds the golden money row (§5) with footnotes, ring and the emphasised not-invoiced tile", () => {
    const rows = buildKpiTiles(GOLDEN_KPIS);
    expect(rows.money?.map((tile) => [tile.apiKey, tile.action, tile.value])).toEqual([
      ["contractualHT", "contract", 2_100_000],
      ["completedHT", "completed", 550_000],
      ["invoicedHT", "invoiced", 430_000],
      ["paymentsReceivedTTC", "payments", 300_000],
      ["outstandingTTC", "outstanding", 203_100],
      ["completedNotInvoicedHT", "notInvoiced", 120_000],
    ]);
    const byKey = Object.fromEntries((rows.money ?? []).map((tile) => [tile.apiKey, tile]));
    expect(byKey.contractualHT.footnote).toEqual({ apiKey: "remainingToInvoiceOnContractHT", labelKey: "remainingToInvoice", cents: 1_670_000 });
    expect(byKey.invoicedHT.footnote?.apiKey).toBe("invoicedInPeriodHT");
    expect(byKey.paymentsReceivedTTC.footnote?.apiKey).toBe("paymentsReceivedToDateTTC");
    expect(byKey.completedHT.ring).toBeCloseTo(550_000 / 2_100_000, 6);
    expect(byKey.completedHT.footnote).toBeUndefined();
    expect(byKey.completedNotInvoicedHT).toMatchObject({ variant: "orange-bold", emphasis: true });
    expect(byKey.outstandingTTC).toMatchObject({ variant: "default", emphasis: false });
  });

  it("uses neutral variants at zero and shows the margin when the API sends it", () => {
    const rows = buildKpiTiles({
      projects: { activeCount: 0, upcomingCount: 0, delayedCount: 0 },
      team: { assignedEmployees: 0, absentToday: 0, available: 0 },
      money: { ...GOLDEN_KPIS.money!, completedNotInvoicedHT: 0, marginIndicator: -5_000 },
    });
    expect(rows.operational.find((tile) => tile.apiKey === "delayedCount")?.variant).toBe("default");
    const notInvoiced = rows.money?.find((tile) => tile.apiKey === "completedNotInvoicedHT");
    expect(notInvoiced?.variant).toBe("green");
    expect(rows.money?.find((tile) => tile.apiKey === "completedHT")?.footnote).toEqual({ apiKey: "marginIndicator", labelKey: "margin", cents: -5_000 });
  });

  it("test report v3 I12: no progress ring without a contract amount (an empty ring read as a loader)", () => {
    const rows = buildKpiTiles({ ...GOLDEN_KPIS, money: { ...GOLDEN_KPIS.money!, contractualHT: 0 } });
    expect(rows.money?.find((tile) => tile.apiKey === "completedHT")?.ring).toBeUndefined();
  });

  it("clamps the completed / contract ratio", () => {
    expect(completedRatio(0, 100)).toBe(0);
    expect(completedRatio(-10, 100)).toBe(0);
    expect(completedRatio(100, 150)).toBe(1);
    expect(completedRatio(100, -5)).toBe(0);
    expect(completedRatio(200, 50)).toBe(0.25);
  });

  it("reads the upcoming horizon of the filters", () => {
    expect(upcomingDaysOf(14)).toBe(14);
    expect(upcomingDaysOf(0)).toBe(30);
    expect(upcomingDaysOf(null)).toBe(30);
    expect(upcomingDaysOf(undefined)).toBe(30);
  });

  it("has an EN and FR label for every tile and footnote, money labels saying HT / TTC", () => {
    const rows = buildKpiTiles({ ...GOLDEN_KPIS, money: { ...GOLDEN_KPIS.money!, marginIndicator: 1 } });
    for (const tile of [...rows.operational, ...(rows.money ?? [])]) {
      for (const locale of ["en", "fr"] as const) {
        expect(translate(locale, `construction.kpi.${tile.apiKey}`, { days: 30 })).not.toContain("construction.");
      }
      if (tile.kind === "money") expect(translate("fr", `construction.kpi.${tile.apiKey}`)).toMatch(/\b(HT|TTC)\b/);
    }
    const footnotes = [...(rows.money ?? [])].flatMap((tile) => (tile.footnote ? [tile.footnote.labelKey] : []));
    expect(footnotes.sort()).toEqual(["invoicedInPeriod", "margin", "paymentsToDate", "remainingToInvoice"]);
    for (const key of footnotes) expect(translate("fr", `construction.kpi.${key}`, { amount: "1 €" })).toMatch(/\b(HT|TTC)\b/);
  });
});

describe("F4 alerts", () => {
  it("sorts delays: overdue first (oldest deadline, unknown last), then behind by gap; ties by name then id", () => {
    const sorted = sortDelayAlerts([
      delay({ id: "b-small", projectName: "B", gapPts: 11 }),
      delay({ id: "b-null", projectName: "N", gapPts: null }),
      delay({ id: "o-late", kind: "overdue", projectName: "O2", endDate: "2026-12-10" }),
      delay({ id: "b-big", projectName: "A", gapPts: 20 }),
      delay({ id: "o-null", kind: "overdue", projectName: "O3", endDate: null }),
      delay({ id: "o-early", kind: "overdue", projectName: "O1", endDate: "2026-11-30" }),
      delay({ id: "o-null2", kind: "overdue", projectName: "O3", endDate: null }),
      delay({ id: "b-tie-z", projectName: "Z", gapPts: 11 }),
      delay({ id: "b-tie-a", projectName: "B", gapPts: 11 }),
    ]);
    expect(sorted.map((alert) => alert.id)).toEqual(["o-early", "o-late", "o-null", "o-null2", "b-big", "b-small", "b-tie-a", "b-tie-z", "b-null"]);
    // the input is not mutated
    const input = [delay({ id: "x", kind: "behind" }), delay({ id: "y", kind: "overdue" })];
    sortDelayAlerts(input);
    expect(input.map((alert) => alert.id)).toEqual(["x", "y"]);
  });

  it("sorts materials by need date (unknown last), shortage before delivery risk, then id", () => {
    const sorted = sortMaterialAlerts([
      material({ id: "risk:po1:l1", kind: "delivery_risk", reason: "late", neededBy: "2027-01-08" }),
      material({ id: "shortage:none", neededBy: null }),
      material({ id: "shortage:m1", neededBy: "2027-01-08" }),
      material({ id: "shortage:early", neededBy: "2026-12-20" }),
      material({ id: "shortage:m0", neededBy: "2027-01-08" }),
    ]);
    expect(sorted.map((alert) => alert.id)).toEqual(["shortage:early", "shortage:m0", "shortage:m1", "risk:po1:l1", "shortage:none"]);
  });

  it("describes delay reasons", () => {
    expect(delayReason("en", delay())).toEqual({ key: "reason.behind", vars: { expected: "73.3 %", actual: "61.1 %" } });
    expect(delayReason("en", delay({ expectedPct: null }))).toEqual({ key: "reason.behindNoPlan", vars: { actual: "61.1 %" } });
    expect(delayReason("fr", delay({ kind: "overdue", endDate: "2026-12-10" }))).toEqual({ key: "reason.overdue", vars: { date: "10/12", actual: "61,1 %" } });
    expect(delayReason("en", delay({ kind: "overdue", endDate: null }))).toEqual({ key: "reason.overdueNoDate", vars: { actual: "61.1 %" } });
    expect(translate("en", "construction.alerts.reason.behind", delayReason("en", delay()).vars)).toBe("Expected 73.3 %, actual 61.1 %");
  });

  it("describes material reasons (golden P2: shortage 30 needed 08/01, delivery 12/01)", () => {
    const shortage = materialReason("en", material());
    expect(shortage).toEqual({ key: "reason.shortage", vars: { quantity: "30 m²", material: "membrane", neededBy: "08/01" } });
    expect(translate("en", `construction.alerts.${shortage.key}`, shortage.vars)).toBe("30 m² membrane missing, needed 08/01");
    expect(materialReason("en", material({ neededBy: null })).key).toBe("reason.shortageNoDate");

    const late = materialReason("fr", material({ kind: "delivery_risk", reason: "late", expectedDate: "2027-01-12" }));
    expect(late).toEqual({ key: "reason.late", vars: { quantity: "30 m²", material: "membrane", expectedDate: "12/01", neededBy: "08/01" } });
    // "late" without one of its dates falls back to the not-received wording
    expect(materialReason("en", material({ kind: "delivery_risk", reason: "late", expectedDate: "2027-01-12", neededBy: null })).key).toBe("reason.notReceived");
    expect(materialReason("en", material({ kind: "delivery_risk", reason: "late", expectedDate: null })).key).toBe("reason.notReceivedNoDate");
    expect(materialReason("en", material({ kind: "delivery_risk", reason: "overdue", expectedDate: "2026-12-02" }))).toEqual({
      key: "reason.notReceived",
      vars: { quantity: "30 m²", material: "membrane", expectedDate: "02/12" },
    });
    expect(materialReason("en", material({ kind: "delivery_risk", reason: "overdue", expectedDate: null })).key).toBe("reason.notReceivedNoDate");
  });

  it("dates alerts relative to asOf", () => {
    expect(isDelayAlert(delay())).toBe(true);
    expect(isDelayAlert(delay({ kind: "overdue" }))).toBe(true);
    expect(isDelayAlert(material())).toBe(false);
    expect(alertDay(delay())).toBe("2026-12-31");
    expect(alertDay(material())).toBe("2027-01-08");
    expect(alertWhen("en", AS_OF, delay())).toEqual({ key: "when.deadline", vars: { when: "in 16 days" }, day: "2026-12-31" });
    expect(alertWhen("en", AS_OF, material())).toEqual({ key: "when.needed", vars: { when: "in 24 days" }, day: "2027-01-08" });
    expect(alertWhen("en", null, material())).toBeNull();
    expect(alertWhen("en", AS_OF, material({ neededBy: null }))).toBeNull();
  });

  it("collapses to the first 3 on phones until expanded", () => {
    expect(ALERTS_COLLAPSED_LIMIT).toBe(3);
    const five = ["a", "b", "c", "d", "e"];
    expect(collapseAlerts(five, false).items.map((entry) => entry.hiddenOnMobile)).toEqual([false, false, false, true, true]);
    expect(collapseAlerts(five, false).hasMore).toBe(true);
    expect(collapseAlerts(five, true).items.every((entry) => !entry.hiddenOnMobile)).toBe(true);
    expect(collapseAlerts(["a", "b", "c"], false)).toEqual({ items: ["a", "b", "c"].map((item) => ({ item, hiddenOnMobile: false })), hasMore: false });
    expect(collapseAlerts(["a", "b"], false, 1).hasMore).toBe(true);
  });

  it("has EN and FR texts for every reason, severity and relative-date key", () => {
    const keys = [
      ...Object.keys(m08Messages.en.construction.alerts.reason).map((key) => `reason.${key}`),
      ...Object.keys(m08Messages.en.construction.alerts.severity).map((key) => `severity.${key}`),
      "when.deadline",
      "when.needed",
    ];
    for (const key of keys) {
      expect(translate("fr", `construction.alerts.${key}`)).not.toBe(translate("en", `construction.alerts.${key}`));
    }
  });
});

describe("F6 charts", () => {
  it("orders status rows by workflow, sums duplicates, drops empty statuses", () => {
    expect(
      statusChartRows([
        { status: "completed", count: 1 },
        { status: "in_progress", count: 1 },
        { status: "planned", count: 1 },
        { status: "on_hold", count: 0 },
        { status: "planned", count: 2 },
        { status: "draft", count: Number.NaN },
      ])
    ).toEqual([
      { status: "planned", count: 3 },
      { status: "in_progress", count: 1 },
      { status: "completed", count: 1 },
    ]);
    expect(statusChartRows([])).toEqual([]);
  });

  it("returns the five progress buckets in order, missing ones at 0", () => {
    const rows = progressChartRows([
      { bucket: "100", count: 1 },
      { bucket: "50-75", count: 1 },
    ]);
    expect(rows).toEqual([
      { bucket: "0-25", count: 0 },
      { bucket: "25-50", count: 0 },
      { bucket: "50-75", count: 1 },
      { bucket: "75-100", count: 0 },
      { bucket: "100", count: 1 },
    ]);
    expect(chartTotal(rows)).toBe(2);
    expect(chartTotal([])).toBe(0);
  });

  it("labels the buckets", () => {
    expect(progressBucketLabel("0-25")).toBe("0–25 %");
    expect(progressBucketLabel("75-100")).toBe("75–100 %");
    expect(progressBucketLabel("100")).toBe("100 %");
  });
});
