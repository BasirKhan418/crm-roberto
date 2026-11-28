import { describe, expect, it } from "vitest";

import { percentOf, roundMoney, roundQty, sumMoney } from "@/lib/money";

describe("roundMoney", () => {
  it.each([
    [0, 0],
    [0.005, 0.01],
    [0.004, 0],
    [1.005, 1.01],
    [2.675, 2.68],
    [1.255, 1.26],
    [10.1, 10.1],
    [-0.005, -0.01],
    [-1.005, -1.01],
    [-2.675, -2.68],
    [-0.001, 0],
    [123456789.125, 123456789.13],
    [999999999999.99, 999999999999.99],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
  ])("roundMoney(%s) = %s", (input, expected) => {
    expect(roundMoney(input)).toBe(expected);
  });

  it("never returns negative zero", () => {
    expect(Object.is(roundMoney(-0.001), -0)).toBe(false);
  });
});

describe("roundQty", () => {
  it.each([
    [12.3456, 12.346],
    [12.5, 12.5],
    [0.0005, 0.001],
    [1.0005, 1.001],
    [-12.3456, -12.346],
    [0, 0],
    [Number.NaN, 0],
  ])("roundQty(%s) = %s", (input, expected) => {
    expect(roundQty(input)).toBe(expected);
  });
});

describe("sumMoney", () => {
  it.each([
    [[], 0],
    [[0.1, 0.2], 0.3],
    [[1.01, 2.02, 3.03], 6.06],
    [[10, -2.5], 7.5],
    [[1, Number.NaN, 2], 3],
  ])("sumMoney(%j) = %s", (values, expected) => {
    expect(sumMoney(values)).toBe(expected);
  });
});

describe("percentOf", () => {
  it.each([
    [100, 17, 17],
    [19.99, 17, 3.4],
    [0, 50, 0],
    [200, 0, 0],
    [-100, 10, -10],
    [33.33, 33.33, 11.11],
    [Number.NaN, 10, 0],
    [100, Number.NaN, 0],
  ])("percentOf(%s, %s) = %s", (amount, pct, expected) => {
    expect(percentOf(amount, pct)).toBe(expected);
  });
});
