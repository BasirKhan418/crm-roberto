/**
 * M06/T1: lib/money.ts after the M06/T1 rounding fix. roundTo used to add Number.EPSILON before scaling, which only
 * lifts ties of values below ~1: 2.5 × 19.99 (49.974999…), 48.50 € × 17 % (8.244999…), 5.015, 10,000.005 rounded
 * DOWN. It now snaps the scaled value to 15 significant digits. Every half-cent / half-thousandth tie of realistic
 * magnitudes rounds half away from zero, values just below a tie still round down, negatives mirror positives, and
 * roundedCentsExpression (the MongoDB twin used by the labour and material cost aggregations) is pinned to its shape.
 */
import { describe, expect, it } from "vitest";

import { roundedCentsExpression, roundMoney, roundQty, roundToDecimals } from "@/lib/money";

describe("roundMoney ties", () => {
  it.each([
    [5.015, 5.02],
    [10000.005, 10000.01],
    [99.995, 100],
    [2.5 * 19.99, 49.98],
    [(48.5 * 17) / 100, 8.25],
    [9.5 * 0.99, 9.41],
    [1234567.895, 1234567.9],
    [-5.015, -5.02],
    [-(2.5 * 19.99), -49.98],
    [5.0149, 5.01],
    [10000.0049, 10000],
    [0.004999, 0],
  ])("roundMoney(%s) = %s", (input, expected) => {
    expect(roundMoney(input)).toBe(expected);
  });

  it("every cent tie n + 0.005 for n = 0.00 … 20,000.00 rounds up (and its negative down)", () => {
    const wrong: number[] = [];
    for (let cents = 0; cents <= 2_000_000; cents += 1) {
      const tie = (cents + 0.5) / 100;
      if (roundMoney(tie) !== (cents + 1) / 100 || roundMoney(-tie) !== -(cents + 1) / 100) wrong.push(tie);
    }
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  it("every thousandth tie of roundQty for 0.0005 … 1,000.0005 rounds up", () => {
    const wrong: number[] = [];
    for (let milli = 0; milli <= 1_000_000; milli += 1) {
      const tie = (milli + 0.5) / 1000;
      if (roundQty(tie) !== (milli + 1) / 1000) wrong.push(tie);
    }
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  it("roundToDecimals clamps the decimals and defaults a non-finite count to 2", () => {
    expect(roundToDecimals(1.23456, Number.NaN)).toBe(1.23);
    expect(roundToDecimals(1.23456, 9)).toBe(1.235);
    expect(roundToDecimals(1.5, -1)).toBe(2);
    expect(roundToDecimals(2.5 * 19.99, 2)).toBe(49.98);
  });
});

describe("roundedCentsExpression", () => {
  it("is floor(product × 100 × (1 + 1e-13) + 0.5) on the given product expression", () => {
    const product = { $multiply: ["$quantity", "$unitCostExclTax"] };
    expect(roundedCentsExpression(product)).toEqual({ $floor: { $add: [{ $multiply: [product, 100 * (1 + 1e-13)] }, 0.5] } });
  });

  it("the same formula evaluated in JS equals Math.round(roundMoney(q × p) × 100) on a 3-decimal × 2-decimal grid", () => {
    const factor = 100 * (1 + 1e-13);
    const mismatches: string[] = [];
    for (let qm = 1; qm <= 20_000; qm += 3) {
      for (const pc of [1, 7, 99, 1_999, 4_515, 33_333, 999_999]) {
        const product = (qm / 1000) * (pc / 100);
        const mongo = Math.floor(product * factor + 0.5);
        const js = Math.round(roundMoney(product) * 100);
        if (mongo !== js) mismatches.push(`${qm / 1000} × ${pc / 100}: ${mongo} ≠ ${js}`);
      }
    }
    expect(mismatches.slice(0, 10)).toEqual([]);
  });
});
