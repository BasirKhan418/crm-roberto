/** M04/B3: BOQ quantities in French and English formats (lib/tenders/parse-number.ts). */
import { describe, expect, it } from "vitest";

import { isIncludedToken, isMemoToken, isNumberToken, parseQuantity, parseSignedMoney } from "@/lib/tenders/parse-number";

describe("parseQuantity", () => {
  it.each([
    ["12,5", 12.5],
    ["12.5", 12.5],
    ["1 234,50", 1234.5],
    ["1 234,50", 1234.5],
    ["1 234,50", 1234.5],
    ["1 234,567", 1234.567],
    ["1.234,5", 1234.5],
    ["1,234.50", 1234.5],
    ["1234.567", 1234.567],
    ["1,234,567", 1234567],
    ["1.234.567", 1234567],
    ["1.234.567,25", 1234567.25],
    ["1'234.5", 1234.5],
    ["0,333", 0.333],
    [",5", 0.5],
    ["+3", 3],
    ["42", 42],
    ["0", 0],
    ["  7,25  ", 7.25],
    ["1,2345", 1.235],
    ["1,234", 1.234],
    ["1.234", 1.234],
  ])("%j → %d", (input, expected) => {
    expect(parseQuantity(input)).toBe(expected);
  });

  it.each([["-3"], ["−3"], ["– 3"], ["abc"], ["12 5"], ["1.2.3"], ["1,2,3"], ["1,234.5,6"], ["12m²"], [""], ["   "], ["1 2345,5"], ["."], ["1..2"], ["1.234,5,6"], ["12.34,5"], ["1."], ["2,"], ["9".repeat(400)]])("rejects %j", (input) => {
    expect(parseQuantity(input)).toBeNull();
  });

  it("accepts finite non-negative numbers and rejects the rest", () => {
    expect(parseQuantity(12.3456)).toBe(12.346);
    expect(parseQuantity(-1)).toBeNull();
    expect(parseQuantity(Number.NaN)).toBeNull();
    expect(parseQuantity(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseQuantity(null)).toBeNull();
    expect(parseQuantity(undefined)).toBeNull();
    expect(parseQuantity({})).toBeNull();
  });

  it("reads a leading decimal separator as 0.x (\",5\" and \".5\")", () => {
    expect(parseQuantity(",5")).toBe(0.5);
    expect(parseQuantity(".25")).toBe(0.25);
  });

  it("isNumberToken mirrors parseQuantity", () => {
    expect(isNumberToken("125,50")).toBe(true);
    expect(isNumberToken("m²")).toBe(false);
  });
});

describe("client report 16 Dec 2026 B3: signed prices, PM and Inclus", () => {
  it.each([
    ["-12,00", -12],
    ["− 1 250,50 €", -1250.5],
    ["(12,00)", -12],
    ["12,00", 12],
    ["-0,00", 0],
    ["abc", null],
    [-3.456, -3.46],
  ])("parseSignedMoney(%j) = %j", (input, expected) => {
    expect(parseSignedMoney(input)).toBe(expected);
  });

  it.each(["PM", "p.m.", "P.M", "(PM)", "pour mémoire", "Pour memoire"])("%j is « pour mémoire »", (token) => {
    expect(isMemoToken(token)).toBe(true);
  });
  it.each(["PME", "pm2", "12", "", null])("%j is not « pour mémoire »", (token) => {
    expect(isMemoToken(token)).toBe(false);
  });
  it.each(["Inclus", "inclus", "compris", "Comprise", "offert", "(inclus)", "included"])("%j is included at 0 €", (token) => {
    expect(isIncludedToken(token)).toBe(true);
  });
  it.each(["inclusion", "non compris", "12,00", null])("%j is not « inclus »", (token) => {
    expect(isIncludedToken(token)).toBe(false);
  });
});
