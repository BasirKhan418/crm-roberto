/**
 * M07/T1: normaliseProgress edge cases (lib/construction/project-finance.ts) beyond the B2 suite — every boundary of
 * the percent / quantity / overrun / invoiced guards, the rounding that happens BEFORE a guard, missing / invalid
 * optional inputs, and a seeded property test (monotonic, bounded, consistent percent ↔ quantity).
 */
import { describe, expect, it } from "vitest";

import { FinanceError, isFinanceError, MAX_OVERRUN_PERCENT, normaliseProgress, type NormaliseProgressInput } from "@/lib/construction/project-finance";

function codeOf(input: NormaliseProgressInput): string | null {
  try {
    normaliseProgress(input);
    return null;
  } catch (error) {
    expect(isFinanceError(error)).toBe(true);
    return (error as FinanceError).code;
  }
}

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const at = (overrides: Partial<NormaliseProgressInput>): NormaliseProgressInput => ({
  mode: "percent",
  inputValue: 0,
  contractQuantity: 100,
  previousCumulative: 0,
  ...overrides,
});

describe("percent mode boundaries", () => {
  it("0 % → nothing done; exactly 100 % → the contract, no overrun", () => {
    expect(normaliseProgress(at({ inputValue: 0 }))).toEqual({ cumulativeQuantity: 0, cumulativePercent: 0, isCorrection: false, overrun: false });
    expect(normaliseProgress(at({ inputValue: 100 }))).toEqual({ cumulativeQuantity: 100, cumulativePercent: 100, isCorrection: false, overrun: false });
  });

  it("just above 100 % needs the overrun setting; with it the value is flagged as overrun", () => {
    expect(codeOf(at({ inputValue: 100.01 }))).toBe("OVERRUN_NOT_ALLOWED");
    expect(codeOf(at({ inputValue: 100.01, allowOverrun: false }))).toBe("OVERRUN_NOT_ALLOWED");
    expect(normaliseProgress(at({ inputValue: 100.01, allowOverrun: true }))).toEqual({ cumulativeQuantity: 100.01, cumulativePercent: 100.01, isCorrection: false, overrun: true });
  });

  it("MAX_OVERRUN_PERCENT (1000 %) is the inclusive upper bound even with overrun allowed", () => {
    expect(MAX_OVERRUN_PERCENT).toBe(1000);
    expect(normaliseProgress(at({ inputValue: 1000, allowOverrun: true }))).toEqual({ cumulativeQuantity: 1000, cumulativePercent: 1000, isCorrection: false, overrun: true });
    expect(codeOf(at({ inputValue: 1000.001, allowOverrun: true }))).toBe("PERCENT_OUT_OF_RANGE");
    // Out of range wins over the overrun check (1001 % without the setting is "out of range", not "overrun").
    expect(codeOf(at({ inputValue: 1001 }))).toBe("PERCENT_OUT_OF_RANGE");
  });

  it("non-numbers and infinities are out of range (the route converts '12,5' before the engine)", () => {
    for (const value of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, -0.01, "40", null, undefined, true]) {
      expect(codeOf(at({ inputValue: value as unknown as number })), String(value)).toBe("PERCENT_OUT_OF_RANGE");
    }
  });

  it("the quantity is rounded to 3 decimals (half away from zero) and the percent is recomputed from it", () => {
    // 7.333 × 50 % = 3.6665 → 3.667 m² → 3.667 / 7.333 = 50.0068… % → 50.01 %
    expect(normaliseProgress(at({ contractQuantity: 7.333, inputValue: 50 }))).toEqual({ cumulativeQuantity: 3.667, cumulativePercent: 50.01, isCorrection: false, overrun: false });
    // 3 × 33.333 % = 0.99999 → 1 u → 33.33 %
    expect(normaliseProgress(at({ contractQuantity: 3, inputValue: 33.333 }))).toMatchObject({ cumulativeQuantity: 1, cumulativePercent: 33.33 });
    // 0.001 % of 1 m² rounds to 0 → percent 0
    expect(normaliseProgress(at({ contractQuantity: 1, inputValue: 0.001 }))).toMatchObject({ cumulativeQuantity: 0, cumulativePercent: 0 });
  });

  it("a percent below the invoiced quantity is refused (BELOW_INVOICED), equal is accepted", () => {
    expect(codeOf(at({ inputValue: 39.99, invoicedQuantity: 40, previousCumulative: 40 }))).toBe("BELOW_INVOICED");
    expect(normaliseProgress(at({ inputValue: 40, invoicedQuantity: 40, previousCumulative: 40 }))).toEqual({ cumulativeQuantity: 40, cumulativePercent: 40, isCorrection: false, overrun: false });
  });

  it("negative / invalid contract quantity counts as 0: every percent gives 0, percent 0", () => {
    for (const contractQuantity of [-5, Number.NaN, Number.POSITIVE_INFINITY, null as unknown as number]) {
      expect(normaliseProgress(at({ contractQuantity, inputValue: 80 })), String(contractQuantity)).toEqual({ cumulativeQuantity: 0, cumulativePercent: 0, isCorrection: false, overrun: false });
    }
  });
});

describe("quantity mode boundaries", () => {
  const q = (overrides: Partial<NormaliseProgressInput>) => at({ mode: "quantity", ...overrides });

  it("exactly the contract is not an overrun; one thousandth above is (without the setting → refused)", () => {
    expect(normaliseProgress(q({ inputValue: 100 }))).toEqual({ cumulativeQuantity: 100, cumulativePercent: 100, isCorrection: false, overrun: false });
    expect(codeOf(q({ inputValue: 100.001 }))).toBe("OVERRUN_NOT_ALLOWED");
    expect(normaliseProgress(q({ inputValue: 100.001, allowOverrun: true }))).toEqual({ cumulativeQuantity: 100.001, cumulativePercent: 100, isCorrection: false, overrun: true });
  });

  it("the overrun guard applies AFTER rounding to 3 decimals (100.0004 → 100, accepted)", () => {
    expect(normaliseProgress(q({ inputValue: 100.0004 }))).toEqual({ cumulativeQuantity: 100, cumulativePercent: 100, isCorrection: false, overrun: false });
  });

  it("zero is accepted; any negative, infinite or non-number value is QUANTITY_NEGATIVE", () => {
    expect(normaliseProgress(q({ inputValue: 0 }))).toEqual({ cumulativeQuantity: 0, cumulativePercent: 0, isCorrection: false, overrun: false });
    for (const value of [-0.001, -100, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, Number.NaN, "12,5", undefined, {}]) {
      expect(codeOf(q({ inputValue: value as unknown as number })), String(value)).toBe("QUANTITY_NEGATIVE");
    }
  });

  it("there is no percent cap in quantity mode: 50 × the contract is fine when overrun is allowed", () => {
    expect(normaliseProgress(q({ inputValue: 5000, allowOverrun: true }))).toEqual({ cumulativeQuantity: 5000, cumulativePercent: 5000, isCorrection: false, overrun: true });
  });

  it("contract 0 (fully removed by an amendment): only 0 without the setting; anything done is 100 % with it", () => {
    expect(normaliseProgress(q({ contractQuantity: 0, inputValue: 0 }))).toEqual({ cumulativeQuantity: 0, cumulativePercent: 0, isCorrection: false, overrun: false });
    expect(codeOf(q({ contractQuantity: 0, inputValue: 0.001 }))).toBe("OVERRUN_NOT_ALLOWED");
    expect(normaliseProgress(q({ contractQuantity: 0, inputValue: 0.001, allowOverrun: true }))).toEqual({ cumulativeQuantity: 0.001, cumulativePercent: 100, isCorrection: false, overrun: true });
  });

  it("BELOW_INVOICED compares the ROUNDED quantity: 39.9996 rounds to 40.000 = invoiced → accepted; 39.9994 → refused", () => {
    expect(normaliseProgress(q({ inputValue: 39.9996, invoicedQuantity: 40 })).cumulativeQuantity).toBe(40);
    const error = (() => {
      try {
        normaliseProgress(q({ inputValue: 39.9994, invoicedQuantity: 40 }));
      } catch (caught) {
        return caught as FinanceError;
      }
      return null;
    })();
    expect(error?.code).toBe("BELOW_INVOICED");
    expect(error?.details).toEqual({ cumulativeQuantity: 39.999, invoicedQuantity: 40 });
  });

  it("BELOW_INVOICED is checked after the overrun guard (an overrun below the invoiced quantity cannot exist)", () => {
    // contract reduced to 30 by an amendment while 40 were invoiced is impossible (REMOVAL_EXCEEDS_UNINVOICED), but the
    // engine is pure: with overrun refused, 45 > 30 fails as an overrun first.
    expect(codeOf(q({ contractQuantity: 30, inputValue: 45, invoicedQuantity: 40 }))).toBe("OVERRUN_NOT_ALLOWED");
    expect(codeOf(q({ contractQuantity: 30, inputValue: 35, invoicedQuantity: 40, allowOverrun: true }))).toBe("BELOW_INVOICED");
  });
});

describe("optional inputs and the correction flag", () => {
  it("invoicedQuantity missing / null / NaN / negative counts as 0", () => {
    for (const invoicedQuantity of [undefined, null, Number.NaN, -10]) {
      expect(normaliseProgress(at({ mode: "quantity", inputValue: 0, invoicedQuantity })).cumulativeQuantity, String(invoicedQuantity)).toBe(0);
    }
  });

  it("isCorrection only when strictly below the previous cumulative; an invalid or negative previous counts as 0", () => {
    expect(normaliseProgress(at({ inputValue: 50, previousCumulative: 50 })).isCorrection).toBe(false);
    expect(normaliseProgress(at({ inputValue: 50, previousCumulative: 50.001 })).isCorrection).toBe(true);
    expect(normaliseProgress(at({ inputValue: 50, previousCumulative: 49.999 })).isCorrection).toBe(false);
    for (const previousCumulative of [Number.NaN, -3, null as unknown as number, Number.POSITIVE_INFINITY]) {
      expect(normaliseProgress(at({ inputValue: 0, previousCumulative })).isCorrection, String(previousCumulative)).toBe(false);
    }
  });

  it("a correction down to exactly the invoiced quantity is allowed and flagged", () => {
    expect(normaliseProgress(at({ mode: "quantity", inputValue: 40, previousCumulative: 75, invoicedQuantity: 40 }))).toEqual({ cumulativeQuantity: 40, cumulativePercent: 40, isCorrection: true, overrun: false });
  });

  it("is pure: the input object is not modified", () => {
    const input = Object.freeze(at({ mode: "quantity", inputValue: 12.3456, previousCumulative: 20, invoicedQuantity: 5 }));
    expect(normaliseProgress(input)).toEqual({ cumulativeQuantity: 12.346, cumulativePercent: 12.35, isCorrection: true, overrun: false });
    expect(input).toEqual({ mode: "quantity", inputValue: 12.3456, contractQuantity: 100, previousCumulative: 20, invoicedQuantity: 5 });
  });
});

describe("property (seeded PRNG, 2,000 cases)", () => {
  it("percent mode: bounded by the contract, monotonic in the percent, |percent − input| ≤ half a thousandth of the contract", () => {
    const rand = mulberry32(20261204);
    for (let index = 0; index < 2000; index += 1) {
      const contract = Math.round((0.001 + rand() * 1000) * 1000) / 1000;
      const a = Math.round(rand() * 10000) / 100;
      const b = Math.round(rand() * 10000) / 100;
      const [low, high] = a <= b ? [a, b] : [b, a];
      const rLow = normaliseProgress({ mode: "percent", inputValue: low, contractQuantity: contract, previousCumulative: 0 });
      const rHigh = normaliseProgress({ mode: "percent", inputValue: high, contractQuantity: contract, previousCumulative: rLow.cumulativeQuantity });
      expect(rLow.cumulativeQuantity).toBeLessThanOrEqual(rHigh.cumulativeQuantity);
      expect(rHigh.cumulativeQuantity).toBeLessThanOrEqual(contract);
      expect(rHigh.overrun).toBe(false);
      expect(rHigh.isCorrection).toBe(false);
      // quantity has 3 decimals
      expect(Math.round(rHigh.cumulativeQuantity * 1000) / 1000).toBe(rHigh.cumulativeQuantity);
      // the quantity is within half a thousandth of the exact value
      expect(Math.abs(rHigh.cumulativeQuantity - (contract * high) / 100)).toBeLessThanOrEqual(0.0005 + 1e-9);
      // and the recomputed percent has 2 decimals
      expect(Math.round(rHigh.cumulativePercent * 100) / 100).toBe(rHigh.cumulativePercent);
    }
  });

  it("quantity mode: percent → quantity → percent round trip is stable (same quantity when re-entered as quantity)", () => {
    const rand = mulberry32(7);
    for (let index = 0; index < 2000; index += 1) {
      const contract = Math.round((0.001 + rand() * 1000) * 1000) / 1000;
      const percent = Math.round(rand() * 10000) / 100;
      const fromPercent = normaliseProgress({ mode: "percent", inputValue: percent, contractQuantity: contract, previousCumulative: 0 });
      const fromQuantity = normaliseProgress({ mode: "quantity", inputValue: fromPercent.cumulativeQuantity, contractQuantity: contract, previousCumulative: 0 });
      expect(fromQuantity).toEqual(fromPercent);
    }
  });
});
