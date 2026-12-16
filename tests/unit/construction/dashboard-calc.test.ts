/**
 * M08/B1 (T1): construction dashboard maths. Golden dataset of M08 §5 (money in integer cents, M08-D2), every
 * formula of §4 table-driven, the edge cases of B1, and the proof that the dashboard reuses the M07 engine
 * (identical numbers to computeProjectFinancials for an asOf after every dated input).
 */
import { describe, expect, it } from "vitest";

import {
  absentUsersOn,
  addDayString,
  aggregateDashboard,
  assignedUsersByProject,
  completedQuantityAt,
  computeProjectDashboardFinancials,
  contractOf,
  computeScheduleStatus,
  computeTeam,
  computeWorkItemCompleted,
  delayAlertOf,
  displayPct,
  isActiveAt,
  isUpcomingAt,
  materialAlerts,
  monthlySeries,
  progressBucketOf,
  progressDistribution,
  progressPctOf,
  projectFlowsBetween,
  projectSnapshotAt,
  round4,
  shortageOf,
  sortDelayAlerts,
  statusBreakdown,
  type AlertProject,
  type AlertPurchaseOrderLine,
  type AlertRequirement,
  type ComputedProject,
  type DashboardProjectInputs,
} from "@/lib/construction/dashboard-calc";
import type { DashboardDelayAlert } from "@/lib/construction/dashboard-types";
import { computeProjectFinancials, type FinanceWorkItem } from "@/lib/construction/project-finance";
import { buildRollingMonthRanges } from "@/lib/financial-periods";

const d = (iso: string) => new Date(iso.length === 10 ? `${iso}T10:00:00.000Z` : iso);
const ASOF = new Date("2026-12-15T12:00:00.000Z");
const ASOF_DAY = "2026-12-15";
const EUR = (euros: number) => Math.round(euros * 100);

function item(id: string, qty: number, priceEuros: number, extra: Partial<FinanceWorkItem> = {}): FinanceWorkItem {
  return { id, contractQuantity: qty, unitPriceExclTax: EUR(priceEuros), vatRate: 17, completedQuantity: 0, invoicedQuantity: 0, ...extra };
}

// ── Golden dataset (M08 §5) ─────────────────────────────────────────────────

const P1: DashboardProjectInputs = {
  workItems: [
    item("W1", 100, 40, { completedQuantity: 50 }),
    item("W2", 10, 300, { completedQuantity: 10 }),
    item("W3", 1, 1000),
    item("W4", 1, 1000, { source: "amendment", originalContractQuantity: 0, completedQuantity: 0.5 }),
  ],
  progress: new Map([
    ["W1", [{ at: d("2026-11-10"), cumulativeQuantity: 20 }, { at: d("2026-11-25"), cumulativeQuantity: 50 }]],
    ["W2", [{ at: d("2026-12-02"), cumulativeQuantity: 10 }]],
    ["W4", [{ at: d("2026-12-08"), cumulativeQuantity: 0.5 }]],
  ]),
  amendments: [
    { id: "A1", status: "accepted", netExclTax: EUR(1000), acceptedAt: d("2026-12-01") },
    { id: "A2", status: "refused", netExclTax: EUR(700), acceptedAt: null },
  ],
  invoices: [
    { id: "INV-ADV", invoiceKind: "advance", totalExcludingTax: EUR(2000), totalIncludingTax: EUR(2340), date: d("2026-11-05") },
    { id: "INV-PRG", invoiceKind: "progress", totalExcludingTax: EUR(2500), totalIncludingTax: EUR(2925), progressLines: [{ thisAmountExclTax: EUR(2500) }], date: d("2026-12-05") },
  ],
  creditNotes: [{ id: "AV-1", invoiceKind: "credit_note", totalExcludingTax: EUR(200), totalIncludingTax: EUR(234), creditNoteOfInvoiceId: "INV-PRG", date: d("2026-12-10") }],
  payments: [
    { invoiceId: "INV-ADV", amount: EUR(2340), status: "succeeded", paidAt: d("2026-11-20") },
    { invoiceId: "INV-PRG", amount: EUR(660), status: "succeeded", paidAt: d("2026-12-12") },
  ],
};

const P2: DashboardProjectInputs = {
  workItems: [item("W5", 1, 12000)],
  progress: new Map(),
  amendments: [],
  invoices: [],
  creditNotes: [],
  payments: [],
};

const P3: DashboardProjectInputs = {
  workItems: [item("W6", 1, 5000, { completedQuantity: 1 })],
  progress: new Map([["W6", [{ at: d("2026-09-30"), cumulativeQuantity: 1 }]]]),
  amendments: [],
  invoices: [{ id: "INV-P3", invoiceKind: "standard", totalExcludingTax: EUR(5000), totalIncludingTax: EUR(5850), date: d("2026-10-01") }],
  creditNotes: [],
  payments: [{ invoiceId: "INV-P3", amount: EUR(5850), status: "succeeded", paidAt: d("2026-10-15") }],
};

const YEAR_START = new Date("2026-01-01T00:00:00.000Z");
const DEC_START = new Date("2026-12-01T00:00:00.000Z");
const PERIOD_END = new Date(ASOF.getTime() + 1); // flows stop at asOf (M08-D5)

function computed(id: string, status: ComputedProject["status"], inputs: DashboardProjectInputs, start = YEAR_START, extra: Partial<ComputedProject> = {}): ComputedProject {
  const financials = computeProjectDashboardFinancials(inputs, ASOF);
  return {
    id,
    status,
    active: false,
    upcoming: false,
    delayed: false,
    progressPct: financials.progressPct,
    financials,
    flows: projectFlowsBetween(inputs, start, PERIOD_END),
    ...extra,
  };
}

describe("golden dataset M08 §5", () => {
  it("P1: contract 9,000, completed 5,500, progress 61.1111, invoiced 4,300 (TTC 5,031), paid 3,000, outstanding 2,031", () => {
    expect(computeProjectDashboardFinancials(P1, ASOF)).toEqual({
      contractualHT: EUR(9000),
      completedHT: EUR(5500),
      progressPct: 61.1111,
      invoicedHT: EUR(4300),
      invoicedTTC: EUR(5031),
      paymentsToDateTTC: EUR(3000),
      outstandingTTC: EUR(2031),
      completedNotInvoicedHT: EUR(1200),
      remainingToInvoiceOnContractHT: EUR(4700),
    });
  });

  it("a chantier made by hand (no work item) takes its budget as contract (report v3 I12)", () => {
    const handMade: DashboardProjectInputs = { workItems: [], progress: new Map(), amendments: [], invoices: [], creditNotes: [], payments: [], budgetHT: EUR(12000) };
    expect(computeProjectDashboardFinancials(handMade, ASOF)).toMatchObject({ contractualHT: EUR(12000), completedHT: 0, progressPct: 0, remainingToInvoiceOnContractHT: EUR(12000) });
    // With work items, their value stays the contract; without budget either, the contract is 0.
    expect(computeProjectDashboardFinancials({ ...P1, budgetHT: EUR(1) }, ASOF).contractualHT).toBe(EUR(9000));
    expect(computeProjectDashboardFinancials({ ...handMade, budgetHT: null }, ASOF).contractualHT).toBe(0);
    expect(contractOf({ workItems: [], budgetHT: 0 }, 0)).toBe(0);
  });

  it("P1 is behind schedule (expected 73.3333, gap 12.2222 > 10) and not overdue", () => {
    expect(
      computeScheduleStatus({ status: "in_progress", startDate: "2026-11-01", endDate: "2026-12-31", progressPct: 61.1111, asOfDay: ASOF_DAY, behindThresholdPts: 10 })
    ).toEqual({ expectedPct: 73.3333, gapPts: 12.2222, overdue: false, behind: true, scheduleStatus: "behind" });
  });

  it("P2: contract 12,000, nothing completed or invoiced; upcoming in 26 days", () => {
    expect(computeProjectDashboardFinancials(P2, ASOF)).toMatchObject({ contractualHT: EUR(12000), completedHT: 0, invoicedHT: 0, remainingToInvoiceOnContractHT: EUR(12000) });
    expect(isUpcomingAt({ status: "planned", startDate: "2027-01-10" }, ASOF_DAY, 30)).toBe(true);
    expect(isActiveAt({ status: "planned", startDate: "2027-01-10" }, ASOF_DAY)).toBe(false);
  });

  it("default response (planned, active, on_hold): the §5 table", () => {
    const totals = aggregateDashboard([
      computed("P1", "in_progress", P1, YEAR_START, { active: true, delayed: true }),
      computed("P2", "planned", P2, YEAR_START, { upcoming: true }),
    ]);
    expect(totals).toEqual({
      projects: { activeCount: 1, upcomingCount: 1, delayedCount: 1 },
      money: {
        contractualHT: EUR(21000),
        completedHT: EUR(5500),
        invoicedHT: EUR(4300),
        invoicedInPeriodHT: EUR(4300),
        paymentsReceivedTTC: EUR(3000),
        paymentsReceivedToDateTTC: EUR(3000),
        outstandingTTC: EUR(2031),
        completedNotInvoicedHT: EUR(1200),
        remainingToInvoiceOnContractHT: EUR(16700),
      },
    });
  });

  it("status=all adds P3: contract 26,000, completed 10,500, invoiced 9,300, payments 8,850, not invoiced still 1,200", () => {
    const { money } = aggregateDashboard([computed("P1", "in_progress", P1), computed("P2", "planned", P2), computed("P3", "completed", P3)]);
    expect(money).toMatchObject({
      contractualHT: EUR(26000),
      completedHT: EUR(10500),
      invoicedHT: EUR(9300),
      paymentsReceivedTTC: EUR(8850),
      completedNotInvoicedHT: EUR(1200),
    });
  });

  it("December period: invoiced in period 2,500 − 200 = 2,300; payments 660; snapshots unchanged", () => {
    const december = aggregateDashboard([computed("P1", "in_progress", P1, DEC_START), computed("P2", "planned", P2, DEC_START)]);
    expect(december.money.invoicedInPeriodHT).toBe(EUR(2300));
    expect(december.money.paymentsReceivedTTC).toBe(EUR(660));
    expect(december.money.invoicedHT).toBe(EUR(4300));
    expect(december.money.contractualHT).toBe(EUR(21000));
  });

  it("team: S1, E1, E2 on P1 and S2 on P2 → 4 assigned, E2 absent (approved 14 → 16 Dec), 3 available", () => {
    const assigned = assignedUsersByProject(
      [
        { projectId: "P1", userId: "S1", startDate: "2026-11-01", endDate: "2026-12-31" },
        { projectId: "P1", userId: "E1", startDate: "2026-11-01", endDate: "2026-12-31" },
        { projectId: "P1", userId: "E2", startDate: "2026-11-01", endDate: "2026-12-31" },
        { projectId: "P2", userId: "S2", startDate: "2026-12-01", endDate: "2027-02-28" },
        { projectId: "P2", userId: "E1", startDate: "2027-01-10", endDate: "2027-02-28" }, // not active at asOf
      ],
      ASOF_DAY
    );
    const absent = absentUsersOn([{ userId: "E2", startDate: "2026-12-14", endDate: "2026-12-16" }, { userId: "S1", startDate: "2026-12-16", endDate: "2026-12-18" }], ASOF_DAY);
    expect(computeTeam(assigned, absent)).toEqual({ assignedEmployees: 4, absentToday: 1, available: 3 });
    expect([...assigned.get("P1")!].sort()).toEqual(["E1", "E2", "S1"]);
  });

  it("materials: P2 shortage 30 (needed 8 Jan) and PO-1 delivery risk (expected 12 Jan > needed by)", () => {
    const projects = new Map<string, AlertProject>([
      ["P1", { id: "P1", name: "Résidence Les Tilleuls", number: "PRJ-1", status: "in_progress", startDate: "2026-11-01" }],
      ["P2", { id: "P2", name: "Bureau Kirchberg", number: "PRJ-2", status: "planned", startDate: "2027-01-10" }],
    ]);
    const requirements: AlertRequirement[] = [
      { id: "M1", projectId: "P2", materialName: "Membrane", unit: "m²", status: "ordered", requiredQty: 40, reservedQty: 10, consumedQty: 0, neededBy: "2027-01-08" },
    ];
    const lines: AlertPurchaseOrderLine[] = [
      { purchaseOrderId: "PO1", purchaseOrderNumber: "BC-2026-001", lineId: "L1", projectId: "P2", requirementId: "M1", materialName: "Membrane", unit: "m²", quantity: 30, receivedQty: 0, expectedDate: "2027-01-12" },
    ];
    const alerts = materialAlerts({ projects, requirements, lines, asOfDay: ASOF_DAY, horizonDays: 30 });
    expect(alerts.map((alert) => [alert.id, alert.kind, alert.quantity, alert.reason, alert.href])).toEqual([
      ["shortage:M1", "shortage", 30, "shortage", "/projects/P2?tab=materials"],
      ["risk:PO1:L1", "delivery_risk", 30, "late", "/projects/P2?tab=materials"],
    ]);
    for (const alert of alerts) expect(Object.keys(alert).some((key) => /price|cost|total|amount/i.test(key))).toBe(false);
  });

  it("reuses the M07 engine: for an asOf after every dated input the numbers equal computeProjectFinancials", () => {
    const later = new Date("2030-01-01T00:00:00.000Z");
    for (const inputs of [P1, P2, P3]) {
      const m07 = computeProjectFinancials(inputs);
      const snapshot = projectSnapshotAt(inputs, later);
      expect(snapshot).toEqual({ CT: m07.CT, W: m07.W, I: m07.I, INV_TTC: m07.INV_TTC, PAID: m07.PAID, OUT: m07.OUT });
      const dashboard = computeProjectDashboardFinancials(inputs, later);
      expect(dashboard.contractualHT).toBe(m07.CT);
      expect(dashboard.invoicedHT).toBe(Math.max(0, m07.I));
      expect(dashboard.remainingToInvoiceOnContractHT).toBe(Math.max(0, m07.R));
      expect(dashboard.outstandingTTC).toBe(m07.OUT);
    }
  });
});

describe("K8 computeWorkItemCompleted", () => {
  it.each([
    { name: "quantity mode", contract: 100, price: 4000, progress: { mode: "quantity" as const, value: 50 }, qty: 50, ht: 200000 },
    { name: "percent mode", contract: 10, price: 30000, progress: { mode: "percent" as const, value: 100 }, qty: 10, ht: 300000 },
    { name: "percent > 100 clamped", contract: 4, price: 1000, progress: { mode: "percent" as const, value: 150 }, qty: 4, ht: 4000 },
    { name: "negative percent → 0", contract: 4, price: 1000, progress: { mode: "percent" as const, value: -5 }, qty: 0, ht: 0 },
    { name: "quantity over contract capped (M07-D8)", contract: 2, price: 1000, progress: { mode: "quantity" as const, value: 3 }, qty: 2, ht: 2000 },
    { name: "no progress", contract: 2, price: 1000, progress: null, qty: 0, ht: 0 },
    { name: "fractional rounding once per line", contract: 3, price: 333, progress: { mode: "percent" as const, value: 33.33 }, qty: 1, ht: 333 },
    { name: "non-finite value → 0", contract: 3, price: 333, progress: { mode: "quantity" as const, value: Number.NaN }, qty: 0, ht: 0 },
    { name: "non-finite contract → 0", contract: Number.POSITIVE_INFINITY, price: 333, progress: { mode: "quantity" as const, value: 2 }, qty: 0, ht: 0 },
  ])("$name", ({ contract, price, progress, qty, ht }) => {
    expect(computeWorkItemCompleted({ contractQuantity: contract, unitPriceExclTax: price, progress })).toEqual({ completedQty: qty, completedHT: ht });
  });
});

describe("history as of a date", () => {
  const history = [
    { at: d("2026-12-10"), cumulativeQuantity: 8 },
    { at: d("2026-12-01"), cumulativeQuantity: 3 },
    { at: d("2026-12-20"), cumulativeQuantity: 12 },
  ];
  it.each([
    { at: "2026-11-30", expected: 0 },
    { at: "2026-12-05", expected: 3 },
    { at: "2026-12-15", expected: 8 },
    { at: "2027-01-01", expected: 12 },
  ])("at $at → $expected (any order)", ({ at, expected }) => {
    expect(completedQuantityAt(history, d(at))).toBe(expected);
  });
  it("same instant: the later entry in the list wins (a correction recorded at the same time)", () => {
    expect(completedQuantityAt([{ at: d("2026-12-01"), cumulativeQuantity: 3 }, { at: d("2026-12-01"), cumulativeQuantity: 2 }], d("2026-12-02"))).toBe(2);
  });
  it("no history → null (the stored completedQuantity is used)", () => {
    expect(completedQuantityAt(undefined, ASOF)).toBeNull();
    expect(completedQuantityAt([], ASOF)).toBeNull();
  });

  it("snapshots before a date ignore later invoices, credit notes, payments, amendments and progress", () => {
    expect(projectSnapshotAt(P1, d("2026-11-30"))).toEqual({ CT: EUR(8000), W: EUR(2000), I: EUR(2000), INV_TTC: EUR(2340), PAID: EUR(2340), OUT: 0 });
  });

  it("an accepted amendment without a date is always counted", () => {
    const inputs: DashboardProjectInputs = { ...P2, amendments: [{ id: "A", status: "accepted", netExclTax: 500, acceptedAt: null }] };
    expect(projectSnapshotAt(inputs, d("2020-01-01")).CT).toBe(EUR(12000) + 500);
  });
});

describe("edge cases (B1)", () => {
  it("zero-contract project: progress 0, no division by zero", () => {
    const inputs: DashboardProjectInputs = { ...P2, workItems: [] };
    expect(computeProjectDashboardFinancials(inputs, ASOF)).toMatchObject({ contractualHT: 0, completedHT: 0, progressPct: 0, completedNotInvoicedHT: 0 });
    expect(progressPctOf(100, 0)).toBe(0);
    expect(progressPctOf(100, -5)).toBe(0);
    expect(progressPctOf(150, 100)).toBe(100);
  });

  it("over-invoiced project: completedNotInvoiced and remaining are 0, never negative", () => {
    const inputs: DashboardProjectInputs = {
      ...P2,
      invoices: [{ id: "ADV", invoiceKind: "advance", totalExcludingTax: EUR(15000), totalIncludingTax: EUR(17550), date: d("2026-11-01") }],
    };
    expect(computeProjectDashboardFinancials(inputs, ASOF)).toMatchObject({ invoicedHT: EUR(15000), completedNotInvoicedHT: 0, remainingToInvoiceOnContractHT: 0 });
  });

  it("credit note larger than the invoices: invoiced floors at 0", () => {
    const inputs: DashboardProjectInputs = {
      ...P2,
      invoices: [{ id: "S", invoiceKind: "standard", totalExcludingTax: 1000, totalIncludingTax: 1170, date: d("2026-11-01") }],
      creditNotes: [{ id: "C", invoiceKind: "credit_note", totalExcludingTax: 3000, totalIncludingTax: 3510, creditNoteOfInvoiceId: "S", date: d("2026-11-02") }],
    };
    expect(computeProjectDashboardFinancials(inputs, ASOF)).toMatchObject({ invoicedHT: 0, invoicedTTC: 0, remainingToInvoiceOnContractHT: EUR(12000) });
  });

  it("one project's over-invoicing never hides another's under-invoicing (per project, then sum)", () => {
    const over: DashboardProjectInputs = {
      workItems: [item("O", 1, 100, { completedQuantity: 1 })],
      progress: new Map(),
      amendments: [],
      invoices: [{ id: "O-ADV", invoiceKind: "advance", totalExcludingTax: EUR(100), totalIncludingTax: EUR(117), date: d("2026-11-01") }],
      creditNotes: [],
      payments: [],
    };
    const overStd = { ...over, invoices: [...over.invoices, { id: "O-S", invoiceKind: "standard", totalExcludingTax: EUR(500), totalIncludingTax: EUR(585), date: d("2026-11-02") }] };
    const under: DashboardProjectInputs = { ...over, invoices: [] };
    const { money } = aggregateDashboard([computed("O", "in_progress", overStd), computed("U", "in_progress", under)]);
    expect(money.completedNotInvoicedHT).toBe(EUR(100));
  });

  it("payments of other invoices or not succeeded are ignored (M07 engine)", () => {
    const inputs: DashboardProjectInputs = {
      ...P3,
      payments: [
        { invoiceId: "INV-P3", amount: 100, status: "pending", paidAt: d("2026-10-15") },
        { invoiceId: "OTHER", amount: 100, status: "succeeded", paidAt: d("2026-10-15") },
      ],
    };
    expect(computeProjectDashboardFinancials(inputs, ASOF).paymentsToDateTTC).toBe(0);
  });
});

describe("K19 computeScheduleStatus", () => {
  const base = { status: "in_progress", startDate: "2026-11-01", endDate: "2026-12-31", progressPct: 50, asOfDay: ASOF_DAY, behindThresholdPts: 10 };
  it.each([
    { name: "asOf before start → expected 0", patch: { asOfDay: "2026-10-01", progressPct: 0 }, expected: { expectedPct: 0, gapPts: 0, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "after end and < 100 → overdue", patch: { asOfDay: "2027-01-05", progressPct: 90 }, expected: { expectedPct: 100, gapPts: 10, overdue: true, behind: false, scheduleStatus: "overdue" } },
    { name: "after end but 100 → not overdue", patch: { asOfDay: "2027-01-05", progressPct: 100 }, expected: { expectedPct: 100, gapPts: 0, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "overdue and behind → overdue wins", patch: { asOfDay: "2027-01-05", progressPct: 10 }, expected: { expectedPct: 100, gapPts: 90, overdue: true, behind: true, scheduleStatus: "overdue" } },
    { name: "gap exactly at threshold is not behind", patch: { asOfDay: "2026-12-01", progressPct: 40 }, expected: { expectedPct: 50, gapPts: 10, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "planned but started and nothing done → behind (report v3 I12)", patch: { status: "planned", asOfDay: "2026-12-01", progressPct: 0 }, expected: { expectedPct: 50, gapPts: 50, overdue: false, behind: true, scheduleStatus: "behind" } },
    { name: "planned, not started yet → on track", patch: { status: "planned", asOfDay: "2026-10-20", progressPct: 0 }, expected: { expectedPct: 0, gapPts: 0, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "started, expected 7.4 % and 0 % done → behind (report v3 I12)", patch: { startDate: "2026-12-10", endDate: "2027-03-28", asOfDay: "2026-12-18", progressPct: 0 }, expected: { expectedPct: 7.4074, gapPts: 7.4074, overdue: false, behind: true, scheduleStatus: "behind" } },
    { name: "started, a little done, gap under the threshold → on track", patch: { startDate: "2026-12-10", endDate: "2027-03-28", asOfDay: "2026-12-18", progressPct: 2 }, expected: { expectedPct: 7.4074, gapPts: 5.4074, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "on hold is never behind", patch: { status: "on_hold", asOfDay: "2026-12-01", progressPct: 0 }, expected: { expectedPct: 50, gapPts: 50, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "completed project is never overdue", patch: { status: "completed", asOfDay: "2027-02-01", progressPct: 80 }, expected: { expectedPct: 100, gapPts: 20, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "cancelled project is never overdue", patch: { status: "cancelled", asOfDay: "2027-02-01", progressPct: 80 }, expected: { expectedPct: 100, gapPts: 20, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "start = end, on that day → 100", patch: { startDate: "2026-12-15", endDate: "2026-12-15", progressPct: 100 }, expected: { expectedPct: 100, gapPts: 0, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "start = end, before → 0", patch: { startDate: "2026-12-20", endDate: "2026-12-20", progressPct: 0 }, expected: { expectedPct: 0, gapPts: 0, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "no dates → null expected, no gap", patch: { startDate: null, endDate: null }, expected: { expectedPct: null, gapPts: null, overdue: false, behind: false, scheduleStatus: "on_track" } },
    { name: "end only, past → overdue", patch: { startDate: null, endDate: "2026-12-01", progressPct: 20 }, expected: { expectedPct: null, gapPts: null, overdue: true, behind: false, scheduleStatus: "overdue" } },
  ])("$name", ({ patch, expected }) => {
    expect(computeScheduleStatus({ ...base, ...patch })).toEqual(expected);
  });
});

describe("K1 / K2", () => {
  it.each([
    { project: { status: "in_progress", startDate: "2026-12-15" }, active: true, upcoming: false },
    { project: { status: "in_progress", startDate: null }, active: true, upcoming: false },
    // Client report B6: one « en cours » rule (status in_progress), even when the planned start is later.
    { project: { status: "in_progress", startDate: "2026-12-20" }, active: true, upcoming: false },
    { project: { status: "planned", startDate: "2027-01-14" }, active: false, upcoming: true },
    { project: { status: "planned", startDate: "2027-01-15" }, active: false, upcoming: false },
    { project: { status: "planned", startDate: null }, active: false, upcoming: false },
    { project: { status: "on_hold", startDate: "2026-12-20" }, active: false, upcoming: false },
    { project: { status: "planned", startDate: "2026-12-15" }, active: false, upcoming: false },
  ])("$project.status from $project.startDate → active $active, upcoming $upcoming (30 d)", ({ project, active, upcoming }) => {
    expect(isActiveAt(project, ASOF_DAY)).toBe(active);
    expect(isUpcomingAt(project, ASOF_DAY, 30)).toBe(upcoming);
  });
});

describe("K18 material alerts", () => {
  const projects = new Map<string, AlertProject>([
    ["A", { id: "A", name: "Active", number: "PRJ-A", status: "in_progress", startDate: "2026-10-01" }],
    ["F", { id: "F", name: "Far", number: "PRJ-F", status: "planned", startDate: "2027-03-01" }],
    ["C", { id: "C", name: "Done", number: "PRJ-C", status: "completed", startDate: "2026-01-01" }],
    ["S", { id: "S", name: "Soon", number: "PRJ-S", status: "planned", startDate: "2026-12-20" }],
  ]);
  const req = (id: string, projectId: string, patch: Partial<AlertRequirement> = {}): AlertRequirement => ({
    id,
    projectId,
    materialName: id,
    unit: "u",
    status: "open",
    requiredQty: 10,
    reservedQty: 0,
    consumedQty: 0,
    neededBy: "2026-12-30",
    ...patch,
  });
  const line = (lineId: string, patch: Partial<AlertPurchaseOrderLine> = {}): AlertPurchaseOrderLine => ({
    purchaseOrderId: "PO",
    purchaseOrderNumber: "BC-2026-009",
    lineId,
    projectId: "A",
    requirementId: null,
    materialName: lineId,
    unit: "u",
    quantity: 5,
    receivedQty: 0,
    expectedDate: "2026-12-20",
    ...patch,
  });

  it("keeps shortages of in-scope projects only, skips closed and satisfied requirements", () => {
    const alerts = materialAlerts({
      projects,
      requirements: [
        req("active", "A", { neededBy: null }),
        req("soon", "S", { neededBy: "2026-12-18" }),
        req("far", "F"),
        req("done", "C"),
        req("cancelled", "A", { status: "cancelled" }),
        req("consumed", "A", { status: "consumed" }),
        req("covered", "A", { reservedQty: 6, consumedQty: 4 }),
        req("orphan", "missing"),
      ],
      lines: [],
      asOfDay: ASOF_DAY,
      horizonDays: 14,
    });
    expect(alerts.map((alert) => alert.id)).toEqual(["shortage:soon", "shortage:active"]);
  });

  it("delivery risks: overdue before asOf, late after neededBy, otherwise none", () => {
    const alerts = materialAlerts({
      projects,
      requirements: [req("r1", "A", { reservedQty: 10, neededBy: "2026-12-18" }), req("r2", "A", { reservedQty: 10, neededBy: null })],
      lines: [
        line("overdue", { expectedDate: "2026-12-10" }),
        line("late", { requirementId: "r1", expectedDate: "2026-12-19" }),
        line("fine", { requirementId: "r1", expectedDate: "2026-12-17" }),
        line("no-needed-by", { requirementId: "r2", expectedDate: "2026-12-30" }),
        line("unknown-requirement", { requirementId: "zz", expectedDate: "2026-12-30" }),
        line("received", { receivedQty: 5, expectedDate: "2026-12-01" }),
        line("no-date", { expectedDate: null }),
        line("orphan", { projectId: "missing", expectedDate: "2026-12-01" }),
      ],
      asOfDay: ASOF_DAY,
      horizonDays: 14,
    });
    expect(alerts.map((alert) => [alert.id, alert.reason])).toEqual([
      ["risk:PO:late", "late"],
      ["risk:PO:overdue", "overdue"],
    ]);
  });

  it("sorts by neededBy (nulls last), then shortage before risk, then expected date, then id", () => {
    const alerts = materialAlerts({
      projects,
      requirements: [req("b", "A", { neededBy: "2026-12-20" }), req("a", "A", { neededBy: "2026-12-20" }), req("r", "A", { reservedQty: 10, neededBy: "2026-12-20" })],
      lines: [
        line("y", { expectedDate: "2026-12-02" }),
        line("x", { expectedDate: "2026-12-01" }),
        line("x2", { expectedDate: "2026-12-01" }),
        line("late", { requirementId: "r", expectedDate: "2026-12-22" }),
      ],
      asOfDay: ASOF_DAY,
      horizonDays: 14,
    });
    expect(alerts.map((alert) => alert.id)).toEqual(["shortage:a", "shortage:b", "risk:PO:late", "risk:PO:x", "risk:PO:x2", "risk:PO:y"]);
  });

  it("shortage = required − reserved − consumed (an order does not cancel it), floored at 0, 3 decimals", () => {
    expect(shortageOf({ requiredQty: 40, reservedQty: 10, consumedQty: 0 })).toBe(30);
    expect(shortageOf({ requiredQty: 1, reservedQty: 2, consumedQty: 0 })).toBe(0);
    expect(shortageOf({ requiredQty: 1.0005, reservedQty: 0.0001, consumedQty: 0 })).toBe(1);
  });
});

describe("delay alerts", () => {
  const project = { id: "P", name: "P", number: "PRJ-P", endDate: "2026-12-01" };
  it("builds overdue / behind alerts and nothing on track", () => {
    const overdue = computeScheduleStatus({ status: "in_progress", startDate: "2026-11-01", endDate: "2026-12-01", progressPct: 50, asOfDay: ASOF_DAY, behindThresholdPts: 10 });
    expect(delayAlertOf(project, overdue, 50)).toMatchObject({ id: "delay:P", kind: "overdue", href: "/projects/P?tab=progress" });
    const behind = { expectedPct: 80, gapPts: 30, overdue: false, behind: true, scheduleStatus: "behind" as const };
    expect(delayAlertOf(project, behind, 50)?.kind).toBe("behind");
    expect(delayAlertOf(project, { ...behind, behind: false, scheduleStatus: "on_track" }, 50)).toBeNull();
  });

  it("sorts overdue first (by end date), then behind by largest gap", () => {
    const alert = (id: string, kind: "overdue" | "behind", endDate: string | null, gapPts: number | null): DashboardDelayAlert => ({
      id,
      kind,
      projectId: id,
      projectName: id,
      projectNumber: id,
      expectedPct: null,
      progressPct: 0,
      gapPts,
      endDate,
      href: "",
    });
    const sorted = sortDelayAlerts([
      alert("b1", "behind", null, 12),
      alert("o2", "overdue", "2026-12-10", 5),
      alert("b2", "behind", null, 30),
      alert("o1", "overdue", "2026-12-01", 5),
      alert("o0", "overdue", null, 5),
      alert("o3", "overdue", "2026-12-10", 5),
      alert("bn", "behind", null, null),
      alert("bm", "behind", null, null),
    ]);
    expect(sorted.map((a) => a.id)).toEqual(["o0", "o1", "o2", "o3", "b2", "b1", "bm", "bn"]);
    // Both comparison directions of a missing end date.
    expect(sortDelayAlerts([alert("o0", "overdue", null, 1), alert("o1", "overdue", "2026-12-01", 1)]).map((a) => a.id)).toEqual(["o0", "o1"]);
    expect(sortDelayAlerts([alert("o1", "overdue", "2026-12-01", 1), alert("o0", "overdue", null, 1)]).map((a) => a.id)).toEqual(["o0", "o1"]);
  });
});

describe("charts", () => {
  it("K21 counts per status in canonical order, empty statuses omitted", () => {
    expect(statusBreakdown([{ status: "completed" }, { status: "planned" }, { status: "planned" }])).toEqual([
      { status: "planned", count: 2 },
      { status: "completed", count: 1 },
    ]);
  });

  it.each([
    [0, "0-25"],
    [24.9999, "0-25"],
    [25, "25-50"],
    [50, "50-75"],
    [75, "75-100"],
    [99.9999, "75-100"],
    [100, "100"],
  ])("progress %s → bucket %s", (pct, bucket) => {
    expect(progressBucketOf(pct)).toBe(bucket);
  });

  it("progress distribution lists every bucket", () => {
    expect(progressDistribution([{ progressPct: 61.1 }, { progressPct: 0 }, { progressPct: 100 }])).toEqual([
      { bucket: "0-25", count: 1 },
      { bucket: "25-50", count: 0 },
      { bucket: "50-75", count: 1 },
      { bucket: "75-100", count: 0 },
      { bucket: "100", count: 1 },
    ]);
  });

  it("K20 monthly: completed delta, invoiced net of credit notes and payments per month; months after asOf are 0", () => {
    const months = buildRollingMonthRanges(new Date("2027-02-01T00:00:00.000Z"), 4); // Nov, Dec, Jan, (none after asOf beyond)
    const series = monthlySeries([P1, P2, P3], months, ASOF);
    expect(series.map((point) => [point.key, point.completedHT, point.invoicedHT, point.paymentsTTC])).toEqual([
      ["2026-10", 0, EUR(5000), EUR(5850)],
      ["2026-11", EUR(2000), EUR(2000), EUR(2340)],
      ["2026-12", EUR(3500), EUR(2300), EUR(660)],
      ["2027-01", 0, 0, 0],
    ]);
  });

  it("K20 totals over the year equal the snapshot difference", () => {
    const months = buildRollingMonthRanges(new Date("2027-01-01T00:00:00.000Z"), 12);
    const series = monthlySeries([P1], months, ASOF);
    const sum = series.reduce((acc, point) => acc + point.invoicedHT, 0);
    expect(sum).toBe(projectSnapshotAt(P1, ASOF).I - projectSnapshotAt(P1, new Date("2025-12-31T23:59:59.999Z")).I);
  });
});

describe("small helpers", () => {
  it("round4 / displayPct / addDayString", () => {
    expect(round4(61.111111)).toBe(61.1111);
    expect(round4(Number.NaN)).toBe(0);
    expect(Object.is(round4(-0.00001), 0)).toBe(true);
    expect(displayPct(61.1111)).toBe(61.1);
    expect(addDayString("2026-12-15", 30)).toBe("2027-01-14");
    expect(addDayString("2026-03-28", 2)).toBe("2026-03-30");
  });
});

describe("K20 fast path equals the M07 engine snapshots (perf rewrite)", () => {
  function rng(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }
  const months = buildRollingMonthRanges(new Date("2027-01-01T00:00:00.000Z"), 12);
  const reference = (projects: DashboardProjectInputs[]) =>
    months.map((month) => {
      const end = new Date(Math.min(month.endDateExclusive.getTime(), ASOF.getTime() + 1));
      let completedHT = 0;
      let invoicedHT = 0;
      let paymentsTTC = 0;
      for (const project of projects) {
        if (end.getTime() <= month.startDate.getTime()) continue;
        const before = projectSnapshotAt(project, new Date(month.startDate.getTime() - 1));
        const after = projectSnapshotAt(project, new Date(end.getTime() - 1));
        completedHT += after.W - before.W;
        invoicedHT += after.I - before.I;
        paymentsTTC += after.PAID - before.PAID;
      }
      return { key: month.key, label: month.label, completedHT, invoicedHT, paymentsTTC };
    });

  it("golden P1–P3", () => {
    expect(monthlySeries([P1, P2, P3], months, ASOF)).toEqual(reference([P1, P2, P3]));
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])("random projects, seed %i", (seed) => {
    const random = rng(seed);
    const pick = (min: number, max: number) => Math.floor(min + random() * (max - min + 1));
    const day = () => new Date(Date.UTC(2026, pick(0, 11), pick(1, 28), pick(0, 23)));
    const projects: DashboardProjectInputs[] = Array.from({ length: 4 }, (_, p) => {
      const workItems = Array.from({ length: pick(1, 6) }, (_, i) =>
        item(`p${p}w${i}`, pick(1, 50) + (random() < 0.3 ? 0.125 : 0), pick(1, 999) + 0.37, {
          completedQuantity: pick(0, 60),
          kind: random() < 0.15 ? "section" : "item",
          status: random() < 0.1 ? "removed" : "in_progress",
        })
      );
      const progress = new Map(
        workItems
          .filter(() => random() < 0.8)
          .map((wi) => [wi.id, Array.from({ length: pick(1, 5) }, () => ({ at: day(), cumulativeQuantity: pick(0, 70) + random() }))] as const)
      );
      const invoices = Array.from({ length: pick(0, 4) }, (_, i) => {
        const ht = pick(100, 100000);
        const kind = (["advance", "progress", "standard", "final"] as const)[pick(0, 3)];
        return { id: `p${p}i${i}`, invoiceKind: kind, totalExcludingTax: ht, totalIncludingTax: Math.round(ht * 1.17), progressLines: [{ thisAmountExclTax: ht }], date: day() };
      });
      const creditNotes = invoices
        .filter(() => random() < 0.3)
        .map((invoice, i) => ({ id: `p${p}c${i}`, invoiceKind: "credit_note", totalExcludingTax: 50, totalIncludingTax: 59, creditNoteOfInvoiceId: invoice.id, date: day() }));
      const payments = invoices.map((invoice) => ({ invoiceId: invoice.id, amount: pick(0, invoice.totalIncludingTax), status: random() < 0.9 ? "succeeded" : "pending", paidAt: day() }));
      return { workItems, progress, amendments: [], invoices, creditNotes, payments };
    });
    expect(monthlySeries(projects, months, ASOF)).toEqual(reference(projects));
  });
});
