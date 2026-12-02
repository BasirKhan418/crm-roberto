/**
 * M06/B2 (T1): pure stock-ledger rules. applyMovement for every movement type with valid / invalid states, decimals
 * (0.001), reservation equal to available, consumption beyond the reservation drawing from free stock only when
 * available, adjustments below zero / below the reservation; deriveRequirementStatus in the M06-D8 order (first match
 * wins); applyRequirementMovement; remainingNeed. 100% branch coverage of the three pure functions.
 */
import { describe, expect, it } from "vitest";

import {
  applyMovement,
  applyRequirementMovement,
  deriveRequirementStatus,
  hasAtMostThreeDecimals,
  isLedgerError,
  LedgerError,
  remainingNeed,
  type LedgerMovement,
  type RequirementQuantities,
  type StockState,
} from "@/lib/materials/stock-ledger";
import type { StockMovementType } from "@/lib/materials/constants";

const state = (onHand: number, reserved: number): StockState => ({ onHand, reserved });

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(isLedgerError(error)).toBe(true);
    return (error as LedgerError).code;
  }
  throw new Error("expected a LedgerError");
}

describe("applyMovement: valid movements", () => {
  it.each<[string, StockState, LedgerMovement, { onHand: number; reserved: number; fromReserved: number }]>([
    ["receipt adds to on hand", state(10, 2), { type: "receipt", quantity: 5 }, { onHand: 15, reserved: 2, fromReserved: 0 }],
    ["receipt of 0.001 (smallest step)", state(0, 0), { type: "receipt", quantity: 0.001 }, { onHand: 0.001, reserved: 0, fromReserved: 0 }],
    ["return adds to on hand", state(1.5, 0), { type: "return", quantity: 0.25 }, { onHand: 1.75, reserved: 0, fromReserved: 0 }],
    ["reservation below available", state(10, 2), { type: "reservation", quantity: 3 }, { onHand: 10, reserved: 5, fromReserved: 0 }],
    ["reservation exactly equal to available", state(10, 2), { type: "reservation", quantity: 8 }, { onHand: 10, reserved: 10, fromReserved: 0 }],
    ["reservation with decimals (0.1 + 0.2 stays exact)", state(1, 0.1), { type: "reservation", quantity: 0.2 }, { onHand: 1, reserved: 0.3, fromReserved: 0 }],
    ["release part of the reservation", state(10, 5), { type: "release", quantity: 2.5 }, { onHand: 10, reserved: 2.5, fromReserved: 0 }],
    ["release all of the reservation", state(10, 5), { type: "release", quantity: 5 }, { onHand: 10, reserved: 0, fromReserved: 0 }],
    ["consumption without reservation draws from free stock", state(10, 4), { type: "consumption", quantity: 6 }, { onHand: 4, reserved: 4, fromReserved: 0 }],
    ["consumption inside the requirement's reservation", state(10, 4), { type: "consumption", quantity: 3, reservedForRequirement: 4 }, { onHand: 7, reserved: 1, fromReserved: 3 }],
    ["consumption equal to the reservation", state(10, 4), { type: "consumption", quantity: 4, reservedForRequirement: 4 }, { onHand: 6, reserved: 0, fromReserved: 4 }],
    ["consumption larger than the reservation takes the rest from free stock", state(10, 4), { type: "consumption", quantity: 7, reservedForRequirement: 4 }, { onHand: 3, reserved: 0, fromReserved: 4 }],
    ["consumption of every unit on hand", state(10, 4), { type: "consumption", quantity: 10, reservedForRequirement: 4 }, { onHand: 0, reserved: 0, fromReserved: 4 }],
    ["consumption never draws more than the material's reservation", state(10, 2), { type: "consumption", quantity: 3, reservedForRequirement: 5 }, { onHand: 7, reserved: 0, fromReserved: 2 }],
    ["consumption with a negative requirement reservation draws from free stock", state(5, 0), { type: "consumption", quantity: 2, reservedForRequirement: -1 }, { onHand: 3, reserved: 0, fromReserved: 0 }],
    ["consumption with 3 decimals", state(2.5, 2.5), { type: "consumption", quantity: 2.125, reservedForRequirement: 2.5 }, { onHand: 0.375, reserved: 0.375, fromReserved: 2.125 }],
    ["positive adjustment", state(3, 1), { type: "adjustment", quantity: 2.5 }, { onHand: 5.5, reserved: 1, fromReserved: 0 }],
    ["negative adjustment down to the reservation", state(3, 1), { type: "adjustment", quantity: -2 }, { onHand: 1, reserved: 1, fromReserved: 0 }],
    ["negative adjustment down to zero", state(3, 0), { type: "adjustment", quantity: -3 }, { onHand: 0, reserved: 0, fromReserved: 0 }],
  ])("%s", (_label, before, movement, after) => {
    expect(applyMovement(before, movement)).toEqual(after);
  });

  it("never mutates the input state", () => {
    const before = state(10, 2);
    applyMovement(before, { type: "reservation", quantity: 3 });
    expect(before).toEqual({ onHand: 10, reserved: 2 });
  });
});

describe("applyMovement: refused movements", () => {
  it.each<[string, StockState, LedgerMovement, string]>([
    ["reservation larger than available", state(10, 8), { type: "reservation", quantity: 2.001 }, "INSUFFICIENT_AVAILABLE"],
    ["reservation with nothing on hand", state(0, 0), { type: "reservation", quantity: 1 }, "INSUFFICIENT_AVAILABLE"],
    ["release larger than the reservation", state(10, 2), { type: "release", quantity: 2.5 }, "INSUFFICIENT_RESERVED"],
    ["consumption larger than free stock (no reservation)", state(10, 8), { type: "consumption", quantity: 3 }, "INSUFFICIENT_AVAILABLE"],
    ["consumption beyond reservation + free stock", state(10, 8), { type: "consumption", quantity: 7, reservedForRequirement: 4 }, "INSUFFICIENT_AVAILABLE"],
    ["negative adjustment below zero", state(2, 0), { type: "adjustment", quantity: -2.001 }, "NEGATIVE_ON_HAND"],
    ["negative adjustment below the reservation", state(5, 3), { type: "adjustment", quantity: -2.5 }, "INSUFFICIENT_AVAILABLE"],
    ["zero quantity", state(5, 0), { type: "receipt", quantity: 0 }, "INVALID_QUANTITY"],
    ["negative quantity on a non-adjustment", state(5, 0), { type: "receipt", quantity: -1 }, "INVALID_QUANTITY"],
    ["zero adjustment", state(5, 0), { type: "adjustment", quantity: 0 }, "INVALID_QUANTITY"],
    ["more than 3 decimals", state(5, 0), { type: "receipt", quantity: 1.2345 }, "INVALID_QUANTITY"],
    ["more than 3 decimals on an adjustment", state(5, 0), { type: "adjustment", quantity: -0.0001 }, "INVALID_QUANTITY"],
    ["NaN", state(5, 0), { type: "receipt", quantity: Number.NaN }, "INVALID_QUANTITY"],
    ["Infinity", state(5, 0), { type: "receipt", quantity: Number.POSITIVE_INFINITY }, "INVALID_QUANTITY"],
    ["unknown movement type", state(5, 0), { type: "transfer" as StockMovementType, quantity: 1 }, "INVALID_MOVEMENT"],
  ])("%s → %s", (_label, before, movement, code) => {
    expect(codeOf(() => applyMovement(before, movement))).toBe(code);
  });

  it("LedgerError carries its code as name and message", () => {
    const error = new LedgerError("INSUFFICIENT_AVAILABLE");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("LedgerError");
    expect(error.message).toBe("INSUFFICIENT_AVAILABLE");
    expect(isLedgerError(new Error("x"))).toBe(false);
  });
});

describe("hasAtMostThreeDecimals", () => {
  it.each([
    [1, true],
    [0.001, true],
    [12.345, true],
    [-2.5, true],
    [1.2345, false],
    [0.0005, false],
    [Number.NaN, false],
    [Number.NEGATIVE_INFINITY, false],
  ])("%s → %s", (value, expected) => {
    expect(hasAtMostThreeDecimals(value)).toBe(expected);
  });
});

const req = (overrides: Partial<RequirementQuantities> = {}): RequirementQuantities => ({
  requiredQty: 10,
  reservedQty: 0,
  orderedQty: 0,
  receivedQty: 0,
  consumedQty: 0,
  status: "open",
  ...overrides,
});

describe("deriveRequirementStatus (M06-D8, first match wins)", () => {
  it.each<[string, Partial<RequirementQuantities>, string]>([
    ["cancelled stays cancelled even when fully consumed", { status: "cancelled", consumedQty: 10 }, "cancelled"],
    ["consumed when consumed ≥ required", { consumedQty: 10, reservedQty: 0 }, "consumed"],
    ["consumed beats available", { consumedQty: 12, receivedQty: 10, orderedQty: 10 }, "consumed"],
    ["available: covered and something received", { reservedQty: 10, receivedQty: 10, orderedQty: 10 }, "available"],
    ["available: covered by reserved + consumed after a delivery", { reservedQty: 6, consumedQty: 4, receivedQty: 1, orderedQty: 5 }, "available"],
    ["reserved: covered from stock, nothing received", { reservedQty: 10 }, "reserved"],
    ["reserved: covered by reserved + consumed", { reservedQty: 7, consumedQty: 3 }, "reserved"],
    ["reserved with decimals (0.1 + 0.2 covers 0.3)", { requiredQty: 0.3, reservedQty: 0.1, consumedQty: 0.2 }, "reserved"],
    ["partially_received: received > 0 and ordered > received", { orderedQty: 10, receivedQty: 4, reservedQty: 4 }, "partially_received"],
    ["ordered: ordered > received (nothing received)", { orderedQty: 10 }, "ordered"],
    ["ordered beats partially_reserved", { orderedQty: 5, reservedQty: 5 }, "ordered"],
    ["partially_reserved: something reserved, not covered, nothing pending", { reservedQty: 2.5 }, "partially_reserved"],
    ["partially_reserved after a full delivery that is not enough", { orderedQty: 4, receivedQty: 4, reservedQty: 4 }, "partially_reserved"],
    ["open: nothing at all", {}, "open"],
    ["open: received everything ordered but reserved nothing", { orderedQty: 3, receivedQty: 3 }, "open"],
    ["seed: 20/20 reserved", { requiredQty: 20, reservedQty: 20 }, "reserved"],
    ["seed: 2.5/5 reserved", { requiredQty: 5, reservedQty: 2.5 }, "partially_reserved"],
    ["seed: 40 ordered", { requiredQty: 40, orderedQty: 40 }, "ordered"],
  ])("%s", (_label, overrides, expected) => {
    expect(deriveRequirementStatus(req(overrides))).toBe(expected);
  });
});

describe("applyRequirementMovement", () => {
  it("reservation adds to reserved and re-derives the status", () => {
    expect(applyRequirementMovement(req(), { type: "reservation", quantity: 4, fromReserved: 0 })).toMatchObject({ reservedQty: 4, status: "partially_reserved" });
    expect(applyRequirementMovement(req({ reservedQty: 4 }), { type: "reservation", quantity: 6, fromReserved: 0 })).toMatchObject({ reservedQty: 10, status: "reserved" });
  });

  it("reservation beyond the remaining need → EXCEEDS_REQUIREMENT", () => {
    expect(codeOf(() => applyRequirementMovement(req({ reservedQty: 6, consumedQty: 3 }), { type: "reservation", quantity: 1.001, fromReserved: 0 }))).toBe("EXCEEDS_REQUIREMENT");
  });

  it("release takes back part of the reservation; more than reserved → INSUFFICIENT_RESERVED", () => {
    expect(applyRequirementMovement(req({ reservedQty: 10, status: "reserved" }), { type: "release", quantity: 2.5, fromReserved: 0 })).toMatchObject({ reservedQty: 7.5, status: "partially_reserved" });
    expect(codeOf(() => applyRequirementMovement(req({ reservedQty: 1 }), { type: "release", quantity: 2, fromReserved: 0 }))).toBe("INSUFFICIENT_RESERVED");
  });

  it("consumption moves the reserved part to consumed", () => {
    expect(applyRequirementMovement(req({ reservedQty: 10, status: "reserved" }), { type: "consumption", quantity: 2.5, fromReserved: 2.5 })).toMatchObject({ reservedQty: 7.5, consumedQty: 2.5, status: "reserved" });
    expect(applyRequirementMovement(req({ reservedQty: 4 }), { type: "consumption", quantity: 10, fromReserved: 4 })).toMatchObject({ reservedQty: 0, consumedQty: 10, status: "consumed" });
  });

  it("receipt adds to received (PO line)", () => {
    expect(applyRequirementMovement(req({ orderedQty: 10, status: "ordered" }), { type: "receipt", quantity: 4, fromReserved: 0 })).toMatchObject({ receivedQty: 4, status: "partially_received" });
  });

  it("return takes back consumed quantities; more than consumed → INVALID_QUANTITY", () => {
    expect(applyRequirementMovement(req({ consumedQty: 10, status: "consumed" }), { type: "return", quantity: 1, fromReserved: 0 })).toMatchObject({ consumedQty: 9, status: "open" });
    expect(codeOf(() => applyRequirementMovement(req({ consumedQty: 1 }), { type: "return", quantity: 2, fromReserved: 0 }))).toBe("INVALID_QUANTITY");
  });

  it("an adjustment never carries a requirement → INVALID_MOVEMENT", () => {
    expect(codeOf(() => applyRequirementMovement(req(), { type: "adjustment", quantity: 1, fromReserved: 0 }))).toBe("INVALID_MOVEMENT");
  });

  it("a cancelled requirement accepts no movement → REQUIREMENT_CLOSED", () => {
    expect(codeOf(() => applyRequirementMovement(req({ status: "cancelled" }), { type: "reservation", quantity: 1, fromReserved: 0 }))).toBe("REQUIREMENT_CLOSED");
  });

  it("never mutates the input requirement", () => {
    const before = req();
    applyRequirementMovement(before, { type: "reservation", quantity: 1, fromReserved: 0 });
    expect(before.reservedQty).toBe(0);
  });
});

describe("remainingNeed", () => {
  it.each([
    [{ requiredQty: 10, reservedQty: 3, consumedQty: 2 }, 5],
    [{ requiredQty: 0.3, reservedQty: 0.1, consumedQty: 0.1 }, 0.1],
    [{ requiredQty: 5, reservedQty: 5, consumedQty: 1 }, 0],
  ])("%o → %s", (requirement, expected) => {
    expect(remainingNeed(requirement)).toBe(expected);
  });
});
