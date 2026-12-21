/**
 * Client spec 21 Dec 2026 §3.2 (CH2): the site journal's « Travaux réalisés » → progress, entered once.
 * planReportProgress: first validation adds today's quantity; validating again after an unlock writes only the
 * difference (a correction when lower), never a duplicate; « terminé » → 100 % and back; a removed line is taken back.
 */
import { describe, expect, it } from "vitest";

import { planReportProgress, type ProgressItemState } from "@/lib/daily-reports/progress-sync";

const A = "64b0000000000000000000aa";
const B = "64b0000000000000000000bb";
const items = (a: Partial<ProgressItemState> = {}, b: Partial<ProgressItemState> = {}) =>
  new Map<string, ProgressItemState>([
    [A, { contractQuantity: 120, completedQuantity: 10, completedPercent: 8.33, ...a }],
    [B, { contractQuantity: 1, completedQuantity: 0, completedPercent: 40, ...b }],
  ]);

describe("CH2 — journal → progress", () => {
  it("first validation: +20 m² on top of 10 → cumulative 30", () => {
    const plan = planReportProgress({ lines: [{ workItemId: A, quantity: 20, completed: false }], applied: [], items: items() });
    expect(plan.entries).toEqual([{ workItemId: A, mode: "quantity", value: 30, correction: false }]);
    expect(plan.applied).toEqual([{ workItemId: A, quantity: 20, completed: false, previousPercent: null }]);
  });

  it("validated again unchanged → nothing written (no duplicate)", () => {
    const plan = planReportProgress({ lines: [{ workItemId: A, quantity: 20, completed: false }], applied: [{ workItemId: A, quantity: 20, completed: false, previousPercent: null }], items: items({ completedQuantity: 30 }) });
    expect(plan.entries).toEqual([]);
    expect(plan.applied).toHaveLength(1);
  });

  it("corrected after an unlock 20 → 15: a -5 correction (30 → 25)", () => {
    const plan = planReportProgress({ lines: [{ workItemId: A, quantity: 15, completed: false }], applied: [{ workItemId: A, quantity: 20, completed: false, previousPercent: null }], items: items({ completedQuantity: 30 }) });
    expect(plan.entries).toEqual([{ workItemId: A, mode: "quantity", value: 25, correction: true }]);
  });

  // Browser re-test 22 Dec 2026: 5 → 8 after an unlock is a +3 « Correction », not new work.
  it("corrected upwards after an unlock 20 → 23: +3, flagged as a correction", () => {
    const plan = planReportProgress({ lines: [{ workItemId: A, quantity: 23, completed: false }], applied: [{ workItemId: A, quantity: 20, completed: false, previousPercent: null }], items: items({ completedQuantity: 30 }) });
    expect(plan.entries).toEqual([{ workItemId: A, mode: "quantity", value: 33, correction: true }]);
  });

  it("a line removed after it was counted is taken back", () => {
    const plan = planReportProgress({ lines: [], applied: [{ workItemId: A, quantity: 20, completed: false, previousPercent: null }], items: items({ completedQuantity: 30 }) });
    expect(plan.entries).toEqual([{ workItemId: A, mode: "quantity", value: 10, correction: true }]);
    expect(plan.applied).toEqual([]);
  });

  it("« terminé » → 100 %, remembered with the percent before; un-ticked → back to it", () => {
    const done = planReportProgress({ lines: [{ workItemId: B, quantity: null, completed: true }], applied: [], items: items() });
    expect(done.entries).toEqual([{ workItemId: B, mode: "percent", value: 100, correction: false }]);
    expect(done.applied).toEqual([{ workItemId: B, quantity: 0, completed: true, previousPercent: 40 }]);
    const again = planReportProgress({ lines: [{ workItemId: B, quantity: null, completed: true }], applied: done.applied, items: items({}, { completedPercent: 100 }) });
    expect(again.entries).toEqual([]);
    const undone = planReportProgress({ lines: [], applied: done.applied, items: items({}, { completedPercent: 100 }) });
    expect(undone.entries).toEqual([{ workItemId: B, mode: "percent", value: 40, correction: true }]);
  });

  it("unknown / deleted work items are ignored", () => {
    const plan = planReportProgress({ lines: [{ workItemId: "64b0000000000000000000cc", quantity: 5, completed: false }], applied: [], items: items() });
    expect(plan).toEqual({ entries: [], applied: [] });
  });
});
