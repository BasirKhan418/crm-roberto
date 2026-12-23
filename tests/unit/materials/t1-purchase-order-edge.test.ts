/**
 * M06/T1: purchase orders, pure parts. State machine as a graph (every status reachable from draft, received and
 * cancelled terminal, every success lands on a known status, no path cancels an order with a delivery), the approval
 * rule with ObjectId-like ids, and the PO money of M06 §5 B4 / 00-GROUND-RULES §6: half-cent ties of quantity ×
 * price and of VAT (0 / 3 / 8 / 17 %) round half away from zero once per line, whole grids checked against an integer
 * reference, many lines summed without drift, 0 prices, incl. = excl. + VAT for every order.
 * (The tie grid exposed lib/money.ts rounding 2.5 × 19.99 = 49.974999… down to 49.97 and 48.50 € × 17 % down to
 * 8.24: fixed in roundTo, M06/T1.) lib/materials/po-state.ts and po-totals.ts stay at 100 % branches.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import { PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from "@/lib/materials/constants";
import { canApprove, nextPurchaseOrderStatus, PURCHASE_ORDER_ACTIONS, type TransitionContext } from "@/lib/materials/po-state";
import { computeLineTotals, computeOrderTotals, isFullyReceived, remainingOnLine, type PricedLine } from "@/lib/materials/po-totals";

const CONTEXTS: TransitionContext[] = [
  {},
  { actorId: "a", actorRole: "manager", submittedBy: "b", hasReceipts: false, complete: false },
  { actorId: "a", actorRole: "manager", submittedBy: "a", hasReceipts: true, complete: true },
  { actorId: "a", actorRole: "administrator", submittedBy: "a", hasReceipts: true, complete: false },
];

describe("state machine as a graph", () => {
  const edges = PURCHASE_ORDER_STATUSES.flatMap((from) =>
    PURCHASE_ORDER_ACTIONS.flatMap((action) =>
      CONTEXTS.map((context) => ({ from, action, context, result: nextPurchaseOrderStatus(from, action, context) }))
    )
  );

  it("every status is reachable from draft", () => {
    const seen = new Set<PurchaseOrderStatus>(["draft"]);
    const queue: PurchaseOrderStatus[] = ["draft"];
    while (queue.length) {
      const current = queue.shift()!;
      for (const edge of edges.filter((candidate) => candidate.from === current)) {
        if (edge.result.ok && !seen.has(edge.result.status)) {
          seen.add(edge.result.status);
          queue.push(edge.result.status);
        }
      }
    }
    expect([...seen].sort()).toEqual([...PURCHASE_ORDER_STATUSES].sort());
  });

  it("received and cancelled are terminal: no action succeeds from them, whatever the context", () => {
    for (const edge of edges.filter((candidate) => candidate.from === "received" || candidate.from === "cancelled")) {
      expect(edge.result, `${edge.from} ${edge.action}`).toEqual({ ok: false, reason: "invalid_transition" });
    }
  });

  it("every success lands on a known status; refusals only use the three documented reasons", () => {
    for (const edge of edges) {
      if (edge.result.ok) expect(PURCHASE_ORDER_STATUSES).toContain(edge.result.status);
      else expect(["invalid_transition", "approver_is_requester", "has_receipts"]).toContain(edge.result.reason);
    }
  });

  it("an order with a delivery can never be cancelled, and only orders being delivered can receive or close short", () => {
    for (const status of PURCHASE_ORDER_STATUSES) {
      expect(nextPurchaseOrderStatus(status, "cancel", { hasReceipts: true }).ok, status).toBe(["draft", "pending_approval", "approved"].includes(status));
      for (const action of ["receive", "close_short"] as const) {
        expect(nextPurchaseOrderStatus(status, action, { complete: true }).ok, `${status} ${action}`).toBe(status === "sent" || status === "partially_received");
      }
    }
  });

  it("money-relevant steps only move forward: edit/delete keep a draft, nothing goes back to draft except reject", () => {
    const backToDraft = edges.filter((edge) => edge.result.ok && edge.result.status === "draft" && edge.from !== "draft");
    expect([...new Set(backToDraft.map((edge) => `${edge.from}:${edge.action}`))]).toEqual(["pending_approval:reject"]);
  });
});

describe("approval rule with ObjectId-like ids", () => {
  const id = new mongoose.Types.ObjectId();

  it("the same user as two different ObjectId instances (or ObjectId vs string) is the requester", () => {
    const context = { actorId: String(id), actorRole: "manager", submittedBy: new mongoose.Types.ObjectId(String(id)) as unknown as string };
    expect(canApprove(context)).toBe(false);
    expect(nextPurchaseOrderStatus("pending_approval", "approve", context)).toEqual({ ok: false, reason: "approver_is_requester" });
  });

  it("another manager may approve; the role check is exact (\"Administrator\" is not administrator)", () => {
    expect(canApprove({ actorId: String(new mongoose.Types.ObjectId()), actorRole: "manager", submittedBy: String(id) })).toBe(true);
    expect(canApprove({ actorId: String(id), actorRole: "Administrator", submittedBy: String(id) })).toBe(false);
    expect(canApprove({ actorId: undefined, actorRole: undefined, submittedBy: undefined })).toBe(true);
  });
});

// ── money ───────────────────────────────────────────────────────────────────

/** Integer reference: q in thousandths × p in cents → cents half up; VAT on cents × rate% half up. */
function reference(qm: number, pc: number, rateHundredths: number) {
  const excl = Math.floor((qm * pc + 500) / 1000);
  const vat = Math.floor((excl * rateHundredths + 5_000) / 10_000);
  return { totalExclTax: excl / 100, vatAmount: vat / 100, totalInclTax: (excl + vat) / 100 };
}

const line = (quantity: number, unitPriceExclTax: number, vatRate: number): PricedLine => ({ quantity, unitPriceExclTax, vatRate });

describe("line totals: half-cent ties round half away from zero, once per line", () => {
  it.each<[string, PricedLine, { totalExclTax: number; vatAmount: number; totalInclTax: number }]>([
    ["0.5 × 0.01 = 0.005 → 0.01", line(0.5, 0.01, 0), { totalExclTax: 0.01, vatAmount: 0, totalInclTax: 0.01 }],
    ["2.5 × 19.99 = 49.975 → 49.98 (IEEE 49.974999…)", line(2.5, 19.99, 0), { totalExclTax: 49.98, vatAmount: 0, totalInclTax: 49.98 }],
    ["9.5 × 0.99 = 9.405 → 9.41 (IEEE 9.404999…)", line(9.5, 0.99, 0), { totalExclTax: 9.41, vatAmount: 0, totalInclTax: 9.41 }],
    ["0.5 × 20,000.01 = 10,000.005 → 10,000.01", line(0.5, 20000.01, 0), { totalExclTax: 10000.01, vatAmount: 0, totalInclTax: 10000.01 }],
    ["16.5 × 20,000.01 = 330,000.165 → 330,000.17", line(16.5, 20000.01, 0), { totalExclTax: 330000.17, vatAmount: 0, totalInclTax: 330000.17 }],
    ["0.125 × 1 = 0.125 → 0.13", line(0.125, 1, 0), { totalExclTax: 0.13, vatAmount: 0, totalInclTax: 0.13 }],
    ["0.124 × 1 = 0.124 → 0.12 (below the tie stays down)", line(0.124, 1, 0), { totalExclTax: 0.12, vatAmount: 0, totalInclTax: 0.12 }],
    ["VAT 3 %: 0.50 → 0.015 → 0.02", line(1, 0.5, 3), { totalExclTax: 0.5, vatAmount: 0.02, totalInclTax: 0.52 }],
    ["VAT 3 %: 139.50 → 4.185 → 4.19 (IEEE 4.184999…)", line(1, 139.5, 3), { totalExclTax: 139.5, vatAmount: 4.19, totalInclTax: 143.69 }],
    ["VAT 8 %: 12.34 → 0.9872 → 0.99", line(1, 12.34, 8), { totalExclTax: 12.34, vatAmount: 0.99, totalInclTax: 13.33 }],
    ["VAT 8 %: 0.06 → 0.0048 → 0", line(1, 0.06, 8), { totalExclTax: 0.06, vatAmount: 0, totalInclTax: 0.06 }],
    ["VAT 17 %: 0.50 → 0.085 → 0.09", line(1, 0.5, 17), { totalExclTax: 0.5, vatAmount: 0.09, totalInclTax: 0.59 }],
    ["VAT 17 %: 48.50 → 8.245 → 8.25 (IEEE 8.244999…)", line(1, 48.5, 17), { totalExclTax: 48.5, vatAmount: 8.25, totalInclTax: 56.75 }],
    ["VAT on the ROUNDED excl. amount: 2.5 × 19.99 at 17 % = 49.98 × 17 % = 8.4966 → 8.50", line(2.5, 19.99, 17), { totalExclTax: 49.98, vatAmount: 8.5, totalInclTax: 58.48 }],
    ["VAT 0 %", line(3, 33.33, 0), { totalExclTax: 99.99, vatAmount: 0, totalInclTax: 99.99 }],
    ["price 0 at any rate", line(12.5, 0, 17), { totalExclTax: 0, vatAmount: 0, totalInclTax: 0 }],
    ["smallest quantity × smallest price", line(0.001, 0.01, 17), { totalExclTax: 0, vatAmount: 0, totalInclTax: 0 }],
  ])("%s", (_label, input, expected) => {
    expect(computeLineTotals(input)).toEqual(expected);
  });

  it.each([0, 3, 8, 17])("VAT %i percent: every half-cent tie of quantity × price on a 3-decimal × 2-decimal grid equals the integer reference", (rate) => {
    const prices = [1, 13, 99, 101, 667, 1_999, 2_001, 4_850, 13_950, 33_333, 100_001, 2_000_001];
    const mismatches: string[] = [];
    let ties = 0;
    for (let qm = 1; qm <= 30_000; qm += 1) {
      for (const pc of prices) {
        if ((qm * pc) % 1000 !== 500 && qm % 997 !== 0) continue; // every tie, plus a sample of non-ties
        if ((qm * pc) % 1000 === 500) ties += 1;
        const actual = computeLineTotals(line(qm / 1000, pc / 100, rate));
        const expected = reference(qm, pc, rate * 100);
        if (JSON.stringify(actual) !== JSON.stringify(expected)) mismatches.push(`${qm / 1000} × ${pc / 100} @ ${rate}% → ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
      }
    }
    expect(ties).toBeGreaterThan(100);
    expect(mismatches.slice(0, 10)).toEqual([]);
  });

  it.each([3, 17])("VAT %i percent: every half-cent VAT tie on amounts up to 20,000 € equals the integer reference", (rate) => {
    const mismatches: string[] = [];
    for (let cents = 1; cents <= 2_000_000; cents += 1) {
      if ((cents * rate) % 100 !== 50) continue;
      const actual = computeLineTotals(line(1, cents / 100, rate)).vatAmount;
      const expected = Math.floor((cents * rate + 50) / 100) / 100;
      if (actual !== expected) mismatches.push(`${cents / 100} @ ${rate}% → ${actual} ≠ ${expected}`);
    }
    expect(mismatches.slice(0, 10)).toEqual([]);
  });
});

const withRate = (row: Parameters<typeof computeLineTotals>[0]) => ({ ...computeLineTotals(row), vatRate: row.vatRate });

describe("order totals", () => {
  it("1,000 identical tie lines sum without drift (each line rounded once: 1,000 × 49.98, not 2,500 × 19.99)", () => {
    const lines = Array.from({ length: 1000 }, () => withRate(line(2.5, 19.99, 17)));
    expect(computeOrderTotals(lines)).toEqual({ totalExclTax: 49_980, totalVat: 8_496.6, totalInclTax: 58_476.6 });
    expect(2.5 * 1000 * 19.99).not.toBe(49_980); // 49,975 rounded once would differ
  });

  it("mixed VAT rates 0 / 3 / 8 / 17 and 0-price lines: net = sum of the rounded lines, VAT once per rate and incl. = excl. + VAT", () => {
    const priced = [line(2.5, 19.99, 17), line(1, 139.5, 3), line(1, 12.34, 8), line(3, 33.33, 0), line(7, 0, 17), line(0.001, 0.01, 8)];
    const totals = computeOrderTotals(priced.map(withRate));
    expect(totals).toEqual({ totalExclTax: 301.81, totalVat: 13.68, totalInclTax: 315.49 });
    expect(Math.round((totals.totalExclTax + totals.totalVat) * 100)).toBe(Math.round(totals.totalInclTax * 100));
  });

  it("seeded random orders: incl. = excl. + VAT to the cent and the VAT is rounded once per rate (client list 23 Dec 2026 §2)", () => {
    let seed = 12345;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let order = 0; order < 200; order += 1) {
      const raw = Array.from({ length: 1 + Math.floor(random() * 40) }, () => ({ qm: 1 + Math.floor(random() * 50_000), pc: Math.floor(random() * 500_000), rate: [0, 3, 8, 17][Math.floor(random() * 4)] }));
      const totals = computeOrderTotals(raw.map(({ qm, pc, rate }) => withRate(line(qm / 1000, pc / 100, rate))));
      const expected = raw.map(({ qm, pc, rate }) => reference(qm, pc, rate * 100));
      const cents = (pick: (row: (typeof expected)[number]) => number) => expected.reduce((sum, row) => sum + Math.round(pick(row) * 100), 0) / 100;
      const vatCents = [3, 8, 17].reduce((sum, rate) => {
        const base = expected.reduce((total, row, index) => total + (raw[index].rate === rate ? Math.round(row.totalExclTax * 100) : 0), 0);
        return sum + Math.floor((base * rate + 50) / 100);
      }, 0);
      expect(totals).toEqual({ totalExclTax: cents((row) => row.totalExclTax), totalVat: vatCents / 100, totalInclTax: (Math.round(cents((row) => row.totalExclTax) * 100) + vatCents) / 100 });
    }
  });
});

describe("deliveries", () => {
  it("remaining and fully received use rounded quantities (0.3 − 0.1 − 0.2 is 0, not −2.8e-17)", () => {
    expect(remainingOnLine({ quantity: 0.3, receivedQty: 0.1 + 0.2 })).toBe(0);
    expect(isFullyReceived([{ quantity: 0.3, receivedQty: 0.1 + 0.2 }])).toBe(true);
    expect(remainingOnLine({ quantity: 10, receivedQty: 9.999 })).toBe(0.001);
    expect(remainingOnLine({ quantity: 10 })).toBe(10);
    expect(isFullyReceived([{ quantity: 10, receivedQty: 12 }, { quantity: 1, receivedQty: null }])).toBe(false);
  });
});
