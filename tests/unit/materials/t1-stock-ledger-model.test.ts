/**
 * M06/T1: the pure stock ledger against an independent reference model written in integer thousandths (no floats):
 * thousands of seeded random movements through applyMovement / applyRequirementMovement give exactly the reference
 * state or the reference refusal, never break the invariants (0 ≤ reserved ≤ onHand, at most 3 decimals) and never
 * drift (30 × 0.1 reservations = 3 exactly). deriveRequirementStatus is compared with a reference of M06-D8 over an
 * exhaustive grid around the boundaries, and every status is reachable. Complements stock-ledger.test.ts (B2), which
 * pins the individual cases; lib/materials/ledger-rules.ts stays at 100 % branches (coverage table in the T1 report).
 */
import { describe, expect, it } from "vitest";

import { MATERIAL_REQUIREMENT_STATUSES, STOCK_MOVEMENT_TYPES, type MaterialRequirementStatus, type StockMovementType } from "@/lib/materials/constants";
import {
  applyMovement,
  applyRequirementMovement,
  deriveRequirementStatus,
  isLedgerError,
  remainingNeed,
  type LedgerErrorCode,
  type RequirementQuantities,
} from "@/lib/materials/stock-ledger";

/** Deterministic PRNG (mulberry32) so a failure is reproducible from its seed. */
function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const milli = (value: number) => Math.round(value * 1000);
const fromMilli = (value: number) => value / 1000;

type Outcome<T> = { ok: true; value: T } | { ok: false; code: LedgerErrorCode };

function run<T>(fn: () => T): Outcome<T> {
  try {
    return { ok: true, value: fn() };
  } catch (error) {
    if (!isLedgerError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

/** Reference of M06 §4.1 in integer thousandths. */
function referenceMovement(state: { on: number; res: number }, type: StockMovementType, q: number, reservedForRequirement: number): Outcome<{ on: number; res: number; from: number }> {
  const available = state.on - state.res;
  switch (type) {
    case "receipt":
    case "return":
      return { ok: true, value: { on: state.on + q, res: state.res, from: 0 } };
    // Delivered to / used on the site itself: the depot does not move (client report 24 Dec 2026 P1-09).
    case "site_receipt":
    case "site_consumption":
      return { ok: true, value: { on: state.on, res: state.res, from: 0 } };
    case "reservation":
      return q > available ? { ok: false, code: "INSUFFICIENT_AVAILABLE" } : { ok: true, value: { on: state.on, res: state.res + q, from: 0 } };
    case "release":
      return q > state.res ? { ok: false, code: "INSUFFICIENT_RESERVED" } : { ok: true, value: { on: state.on, res: state.res - q, from: 0 } };
    case "consumption": {
      const from = Math.min(q, Math.max(0, Math.min(reservedForRequirement, state.res)));
      if (q - from > available) return { ok: false, code: "INSUFFICIENT_AVAILABLE" };
      return { ok: true, value: { on: state.on - q, res: state.res - from, from } };
    }
    case "adjustment": {
      const next = state.on + q;
      if (next < 0) return { ok: false, code: "NEGATIVE_ON_HAND" };
      if (next < state.res) return { ok: false, code: "INSUFFICIENT_AVAILABLE" };
      return { ok: true, value: { on: next, res: state.res, from: 0 } };
    }
    default:
      return { ok: false, code: "INVALID_MOVEMENT" };
  }
}

const threeDecimals = (value: number) => Math.abs(milli(value) - value * 1000) < 1e-6 && Number.isFinite(value);

describe("applyMovement equals the integer reference model (seeded random sequences)", () => {
  it.each([1, 2, 3, 42, 2026, 31337])("seed %i: 400 movements, same states / same refusals, invariants always hold", (seed) => {
    const random = prng(seed);
    let state = { onHand: 0, reserved: 0 };
    let ref = { on: 0, res: 0 };
    let applied = 0;
    let refused = 0;
    for (let step = 0; step < 400; step += 1) {
      const type = STOCK_MOVEMENT_TYPES[Math.floor(random() * STOCK_MOVEMENT_TYPES.length)];
      // 0.001 … 25.000 with every decimal position used; adjustments are signed.
      const magnitude = 1 + Math.floor(random() * 25_000);
      const q = type === "adjustment" && random() < 0.5 ? -magnitude : magnitude;
      const forRequirement = Math.floor(random() * 30_000) - 2_000;
      const actual = run(() => applyMovement(state, { type, quantity: fromMilli(q), reservedForRequirement: fromMilli(forRequirement) }));
      const expected = referenceMovement(ref, type, q, forRequirement);
      if (!expected.ok) {
        expect(actual, `step ${step} ${type} ${q}`).toEqual({ ok: false, code: expected.code });
        refused += 1;
        continue;
      }
      expect(actual.ok, `step ${step} ${type} ${q}`).toBe(true);
      if (!actual.ok) return;
      expect(actual.value, `step ${step} ${type} ${q}`).toEqual({ onHand: fromMilli(expected.value.on), reserved: fromMilli(expected.value.res), fromReserved: fromMilli(expected.value.from) });
      state = { onHand: actual.value.onHand, reserved: actual.value.reserved };
      ref = { on: expected.value.on, res: expected.value.res };
      applied += 1;
      expect(state.onHand).toBeGreaterThanOrEqual(0);
      expect(state.reserved).toBeGreaterThanOrEqual(0);
      expect(state.reserved).toBeLessThanOrEqual(state.onHand);
      expect(threeDecimals(state.onHand) && threeDecimals(state.reserved)).toBe(true);
    }
    // Both branches were exercised by every seed.
    expect(applied).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(10);
  });

  it("30 reservations of 0.1 on 3 units reach exactly 3 (no float drift); the 31st is refused", () => {
    let state = { onHand: 3, reserved: 0 };
    for (let index = 0; index < 30; index += 1) state = applyMovement(state, { type: "reservation", quantity: 0.1 });
    expect(state).toEqual({ onHand: 3, reserved: 3, fromReserved: 0 });
    expect(run(() => applyMovement(state, { type: "reservation", quantity: 0.001 }))).toEqual({ ok: false, code: "INSUFFICIENT_AVAILABLE" });
    // …and 30 consumptions of 0.1 from the reservation empty it exactly.
    for (let index = 0; index < 30; index += 1) state = applyMovement(state, { type: "consumption", quantity: 0.1, reservedForRequirement: state.reserved });
    expect(state).toEqual({ onHand: 0, reserved: 0, fromReserved: 0.1 });
  });

  it("available is computed on rounded values: 0.3 on hand − 0.1 reserved still allows a 0.2 reservation", () => {
    expect(applyMovement({ onHand: 0.3, reserved: 0.1 }, { type: "reservation", quantity: 0.2 })).toEqual({ onHand: 0.3, reserved: 0.3, fromReserved: 0 });
    expect(applyMovement({ onHand: 0.3, reserved: 0.1 }, { type: "consumption", quantity: 0.2 })).toEqual({ onHand: 0.1, reserved: 0.1, fromReserved: 0 });
  });

  it("a consumption without reservedForRequirement and with 0 behave the same (free stock only)", () => {
    const state = { onHand: 5, reserved: 4 };
    expect(applyMovement(state, { type: "consumption", quantity: 1 })).toEqual(applyMovement(state, { type: "consumption", quantity: 1, reservedForRequirement: 0 }));
    expect(run(() => applyMovement(state, { type: "consumption", quantity: 1.001 }))).toEqual({ ok: false, code: "INSUFFICIENT_AVAILABLE" });
  });
});

// ── requirements ────────────────────────────────────────────────────────────

/** Reference of M06-D8 in integer thousandths, first match wins. */
function referenceStatus(r: { required: number; reserved: number; ordered: number; received: number; consumed: number; status: MaterialRequirementStatus }): MaterialRequirementStatus {
  if (r.status === "cancelled") return "cancelled";
  if (r.consumed >= r.required) return "consumed";
  const covered = r.reserved + r.consumed >= r.required;
  if (covered && r.received > 0) return "available";
  if (covered) return "reserved";
  if (r.received > 0 && r.ordered > r.received) return "partially_received";
  if (r.ordered > r.received) return "ordered";
  if (r.reserved > 0) return "partially_reserved";
  return "open";
}

const toQuantities = (r: { required: number; reserved: number; ordered: number; received: number; consumed: number; status: MaterialRequirementStatus }): RequirementQuantities => ({
  requiredQty: fromMilli(r.required),
  reservedQty: fromMilli(r.reserved),
  orderedQty: fromMilli(r.ordered),
  receivedQty: fromMilli(r.received),
  consumedQty: fromMilli(r.consumed),
  status: r.status,
});

describe("deriveRequirementStatus equals the M06-D8 reference over an exhaustive boundary grid", () => {
  // requiredQty = 5: values just below, at and above every boundary, in thousandths.
  const grid = [0, 1, 2_500, 4_999, 5_000, 5_001];
  const points: Array<{ required: number; reserved: number; ordered: number; received: number; consumed: number; status: MaterialRequirementStatus }> = [];
  for (const status of ["open", "reserved", "cancelled"] as const)
    for (const reserved of grid) for (const ordered of grid) for (const received of grid) for (const consumed of grid) points.push({ required: 5_000, reserved, ordered, received, consumed, status });

  it(`matches the reference on ${6 ** 4 * 3} combinations and reaches every status`, () => {
    const seen = new Set<MaterialRequirementStatus>();
    const mismatches = points.filter((point) => {
      const actual = deriveRequirementStatus(toQuantities(point));
      seen.add(actual);
      return actual !== referenceStatus(point);
    });
    expect(mismatches).toEqual([]);
    expect([...seen].sort()).toEqual([...MATERIAL_REQUIREMENT_STATUSES].sort());
  });

  it("the stored status only matters when it is cancelled (any other input status is re-derived)", () => {
    const base = { requiredQty: 5, reservedQty: 5, orderedQty: 0, receivedQty: 0, consumedQty: 0 };
    for (const status of MATERIAL_REQUIREMENT_STATUSES) {
      expect(deriveRequirementStatus({ ...base, status }), status).toBe(status === "cancelled" ? "cancelled" : "reserved");
    }
  });

  it("covered is computed on rounded sums (0.1 + 0.2 reserved/consumed covers 0.3; 0.30000000000000004 consumed is consumed)", () => {
    expect(deriveRequirementStatus({ requiredQty: 0.3, reservedQty: 0.2, consumedQty: 0.1, orderedQty: 0, receivedQty: 0, status: "open" })).toBe("reserved");
    expect(deriveRequirementStatus({ requiredQty: 0.3, reservedQty: 0, consumedQty: 0.1 + 0.2, orderedQty: 0, receivedQty: 0, status: "open" })).toBe("consumed");
    expect(deriveRequirementStatus({ requiredQty: 0, reservedQty: 0, consumedQty: 0, orderedQty: 0, receivedQty: 0, status: "open" })).toBe("consumed");
  });
});

describe("applyRequirementMovement equals the reference (seeded random sequences)", () => {
  const TYPES: StockMovementType[] = ["reservation", "release", "consumption", "receipt", "return"];

  it.each([7, 99, 4242])("seed %i: 300 movements; quantities never negative, status always re-derived", (seed) => {
    const random = prng(seed);
    let req: RequirementQuantities = { requiredQty: 12.5, reservedQty: 0, orderedQty: 20, receivedQty: 0, consumedQty: 0, status: "ordered" };
    let ref = { required: 12_500, reserved: 0, ordered: 20_000, received: 0, consumed: 0, status: "ordered" as MaterialRequirementStatus };
    let refused = 0;
    for (let step = 0; step < 300; step += 1) {
      const type = TYPES[Math.floor(random() * TYPES.length)];
      const q = 1 + Math.floor(random() * 6_000);
      const from = type === "consumption" ? Math.min(q, ref.reserved, Math.floor(random() * 7_000)) : 0;
      const actual = run(() => applyRequirementMovement(req, { type, quantity: fromMilli(q), fromReserved: fromMilli(from) }));

      let expected: Outcome<typeof ref>;
      if (type === "reservation") expected = ref.reserved + ref.consumed + q > ref.required ? { ok: false, code: "EXCEEDS_REQUIREMENT" } : { ok: true, value: { ...ref, reserved: ref.reserved + q } };
      else if (type === "release") expected = q > ref.reserved ? { ok: false, code: "INSUFFICIENT_RESERVED" } : { ok: true, value: { ...ref, reserved: ref.reserved - q } };
      else if (type === "consumption") expected = { ok: true, value: { ...ref, reserved: ref.reserved - from, consumed: ref.consumed + q } };
      else if (type === "receipt") expected = { ok: true, value: { ...ref, received: ref.received + q } };
      else expected = q > ref.consumed ? { ok: false, code: "INVALID_QUANTITY" } : { ok: true, value: { ...ref, consumed: ref.consumed - q } };

      if (!expected.ok) {
        expect(actual, `step ${step} ${type} ${q}`).toEqual({ ok: false, code: expected.code });
        refused += 1;
        continue;
      }
      const next = { ...expected.value, status: referenceStatus(expected.value) };
      expect(actual, `step ${step} ${type} ${q}`).toEqual({ ok: true, value: toQuantities(next) });
      if (actual.ok) req = actual.value;
      ref = next;
      expect(Math.min(req.reservedQty, req.consumedQty, req.receivedQty)).toBeGreaterThanOrEqual(0);
      expect(remainingNeed(req)).toBe(Math.max(0, fromMilli(ref.required - ref.reserved - ref.consumed)));
    }
    expect(refused).toBeGreaterThan(0);
  });

  it("every movement type except adjustment is accepted on an open requirement; a cancelled one refuses all of them", () => {
    const open: RequirementQuantities = { requiredQty: 10, reservedQty: 2, orderedQty: 0, receivedQty: 0, consumedQty: 2, status: "partially_reserved" };
    for (const type of STOCK_MOVEMENT_TYPES) {
      const outcome = run(() => applyRequirementMovement(open, { type, quantity: 1, fromReserved: 0 }));
      expect(outcome.ok, type).toBe(type !== "adjustment");
      expect(run(() => applyRequirementMovement({ ...open, status: "cancelled" }, { type, quantity: 1, fromReserved: 0 })), type).toEqual({ ok: false, code: "REQUIREMENT_CLOSED" });
    }
  });
});
