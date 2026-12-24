/**
 * Client spec 21 Dec 2026 §3.3 (CH3): pure helpers of the client progress reports — the frequency intervals and the
 * next due day, the progress per main section, the end date estimate.
 */
import { describe, expect, it } from "vitest";

import { estimateLateDays, frequencyDays, nextReportDue, sectionPercents, type SectionSource } from "@/lib/client-reports/helpers";

describe("CH3 — frequency and due day", () => {
  it("never / weekly / 15 days / monthly / every X days", () => {
    expect(frequencyDays("never")).toBeNull();
    expect(frequencyDays("weekly")).toBe(7);
    expect(frequencyDays("biweekly")).toBe(15);
    expect(frequencyDays("monthly")).toBe(30);
    expect(frequencyDays("custom", 10)).toBe(10);
    expect(frequencyDays("custom", null)).toBeNull();
  });

  it("due = last report sent + interval, else the start + interval", () => {
    expect(nextReportDue({ frequency: "weekly", lastSentDay: "2026-12-14", startDay: "2026-11-01" })).toBe("2026-12-21");
    expect(nextReportDue({ frequency: "biweekly", lastSentDay: null, startDay: "2026-12-01" })).toBe("2026-12-16");
    expect(nextReportDue({ frequency: "never", lastSentDay: "2026-12-14", startDay: null })).toBeNull();
    expect(nextReportDue({ frequency: "weekly", lastSentDay: null, startDay: null })).toBeNull();
  });
});

describe("CH3 — progress per main section", () => {
  const rows: SectionSource[] = [
    { _id: "s1", kind: "section", parentId: null, number: "8", description: "ÉTANCHÉITÉ", contractQuantity: 0, completedQuantity: 0, completedPercent: 0 },
    { _id: "a", kind: "item", parentId: "s1", number: "8.1", description: "Membrane", contractQuantity: 120, completedQuantity: 30, completedPercent: 25, contractValue: 120000, completedValue: 30000 },
    { _id: "s1b", kind: "section", parentId: "s1", number: "8.2", description: "Relevés", contractQuantity: 0, completedQuantity: 0, completedPercent: 0 },
    { _id: "b", kind: "item", parentId: "s1b", number: "8.2.1", description: "Relevé", contractQuantity: 10, completedQuantity: 10, completedPercent: 100, contractValue: 40000, completedValue: 40000 },
    { _id: "s2", kind: "section", parentId: null, number: "9", description: "ISOLATION", contractQuantity: 0, completedQuantity: 0, completedPercent: 0 },
    { _id: "c", kind: "item", parentId: "s2", number: "9.1", description: "Panneaux", contractQuantity: 50, completedQuantity: 0, completedPercent: 0 },
    { _id: "d", kind: "item", parentId: null, number: "10", description: "Nettoyage", contractQuantity: 1, completedQuantity: 1, completedPercent: 100 },
  ];

  it("value-weighted under the top-level section (nested sections roll up), one row per item outside a section", () => {
    expect(sectionPercents(rows, "Autres travaux")).toEqual([
      { workItemId: "s1", label: "8 ÉTANCHÉITÉ", percent: 43.75 },
      { workItemId: "s2", label: "9 ISOLATION", percent: 0 },
      { workItemId: "d", label: "10 Nettoyage", percent: 100 },
    ]);
  });
});

describe("CH3 — end date estimate", () => {
  it("on time when the pace keeps up; late by the projected overrun; past the end → days since the end", () => {
    expect(estimateLateDays({ startDay: "2026-12-01", plannedEndDay: "2026-12-31", today: "2026-12-16", percent: 50 })).toBe(0);
    expect(estimateLateDays({ startDay: "2026-12-01", plannedEndDay: "2026-12-31", today: "2026-12-16", percent: 25 })).toBe(30);
    expect(estimateLateDays({ startDay: "2026-12-01", plannedEndDay: "2026-12-10", today: "2026-12-16", percent: 80 })).toBe(6);
    expect(estimateLateDays({ startDay: "2026-12-01", plannedEndDay: null, today: "2026-12-16", percent: 10 })).toBe(0);
    expect(estimateLateDays({ startDay: "2026-12-01", plannedEndDay: "2026-12-10", today: "2026-12-16", percent: 100 })).toBe(0);
  });
});
