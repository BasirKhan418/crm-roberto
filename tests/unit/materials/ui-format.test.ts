/**
 * M06/F1: pure UI helpers of the materials screens (lib/materials/ui-format.ts): decimal inputs typed "12,5" or "12.5",
 * signed adjustments, quantity formatting, requirement progress, suggested quantities and the ledger sign.
 */
import { describe, expect, it } from "vitest";

import {
  formatMovementQuantity,
  formatQuantity,
  formatQuantityWithUnit,
  isLowStock,
  movementOnHandDelta,
  parseEuroText,
  parseQuantityText,
  parseSignedQuantityText,
  parseVatText,
  remainingLineQty,
  requirementProgress,
  suggestedConsumeQty,
  suggestedReserveQty,
  toDecimalText,
} from "@/lib/materials/ui-format";

describe("parseQuantityText", () => {
  it.each([
    ["12,5", 12.5],
    ["12.5", 12.5],
    [" 1 234,567 ", 1234.567],
    ["0,001", 0.001],
    ["7", 7],
  ])("%s → %s", (text, expected) => {
    expect(parseQuantityText(text)).toBe(expected);
  });

  it("empty → null; letters, a 4th decimal, signs, two separators → undefined", () => {
    expect(parseQuantityText("")).toBeNull();
    expect(parseQuantityText("   ")).toBeNull();
    for (const text of ["abc", "1,2345", "-1", "+1", "1,2,3", "1.2.3", "1e3"]) expect(parseQuantityText(text)).toBeUndefined();
  });
});

describe("parseSignedQuantityText", () => {
  it("accepts a leading + or - with both decimal separators", () => {
    expect(parseSignedQuantityText("-2,5")).toBe(-2.5);
    expect(parseSignedQuantityText("+10")).toBe(10);
    expect(parseSignedQuantityText("3.125")).toBe(3.125);
  });

  it("empty → null; zero, -0, a bare sign or 4 decimals → undefined", () => {
    expect(parseSignedQuantityText("")).toBeNull();
    for (const text of ["0", "-0", "+0,000", "-", "+", "--1", "1,0001", "x"]) expect(parseSignedQuantityText(text)).toBeUndefined();
  });
});

describe("parseEuroText / parseVatText", () => {
  it("euros keep at most 2 decimals", () => {
    expect(parseEuroText("12,50")).toBe(12.5);
    expect(parseEuroText("0")).toBe(0);
    expect(parseEuroText("")).toBeNull();
    expect(parseEuroText("1,234")).toBeUndefined();
  });

  it("VAT stays within 0–100", () => {
    expect(parseVatText("17")).toBe(17);
    expect(parseVatText("8,5")).toBe(8.5);
    expect(parseVatText("100")).toBe(100);
    expect(parseVatText("100,01")).toBeUndefined();
    expect(parseVatText("")).toBeNull();
  });
});

describe("toDecimalText / formatting", () => {
  it("writes the French decimal comma", () => {
    expect(toDecimalText(12.5, "fr")).toBe("12,5");
    expect(toDecimalText(12.5, "en")).toBe("12.5");
    expect(toDecimalText(null, "fr")).toBe("");
    expect(toDecimalText(Number.NaN, "en")).toBe("");
  });

  it("formats at most 3 decimals without trailing zeros", () => {
    expect(formatQuantity("en", 1234.5)).toBe("1,234.5");
    expect(formatQuantity("en", 2.0005)).toBe("2.001");
    expect(formatQuantity("en", undefined)).toBe("0");
    expect(formatQuantity("fr", 12.5)).toBe("12,5");
    expect(formatQuantityWithUnit("en", 3, "m²")).toBe("3 m²");
    expect(formatQuantityWithUnit("en", 3, "")).toBe("3");
  });
});

describe("remainingLineQty / isLowStock", () => {
  it("remaining never goes below 0 and has no float drift", () => {
    expect(remainingLineQty({ quantity: 10, receivedQty: 4 })).toBe(6);
    expect(remainingLineQty({ quantity: 0.3, receivedQty: 0.1 })).toBe(0.2);
    expect(remainingLineQty({ quantity: 5, receivedQty: 7 })).toBe(0);
  });

  it("low stock only with a reorder level, strictly below it", () => {
    expect(isLowStock({ available: 4, reorderLevel: 5 })).toBe(true);
    expect(isLowStock({ available: 5, reorderLevel: 5 })).toBe(false);
    expect(isLowStock({ available: -1, reorderLevel: 0 })).toBe(false);
  });
});

describe("requirementProgress", () => {
  const base = { requiredQty: 20, reservedQty: 0, orderedQty: 0, receivedQty: 0, consumedQty: 0, shortage: 20 };

  it("lists the chips in order, « sur le chantier » included", () => {
    const { chips } = requirementProgress({ ...base, reservedQty: 5, orderedQty: 10, receivedQty: 2, consumedQty: 1 });
    expect(chips).toEqual([
      { key: "requiredQty", value: 20 },
      { key: "reservedQty", value: 5 },
      { key: "orderedQty", value: 10 },
      { key: "receivedQty", value: 2 },
      { key: "onSiteQty", value: 0 },
      { key: "consumedQty", value: 1 },
    ]);
  });

  it("covered % = reserved + consumed, capped at 100, rounded down; 0 when nothing is required", () => {
    expect(requirementProgress({ ...base, reservedQty: 2.5, consumedQty: 0 }).coveredPercent).toBe(12);
    expect(requirementProgress({ ...base, reservedQty: 20, consumedQty: 5 }).coveredPercent).toBe(100);
    expect(requirementProgress({ ...base, requiredQty: 0 }).coveredPercent).toBe(0);
  });
});

describe("suggested quantities", () => {
  it("reserve: what is still needed, limited by free stock, never negative", () => {
    expect(suggestedReserveQty({ requiredQty: 20, reservedQty: 5, consumedQty: 2, available: 100 })).toBe(13);
    expect(suggestedReserveQty({ requiredQty: 20, reservedQty: 5, consumedQty: 2, available: 4.5 })).toBe(4.5);
    expect(suggestedReserveQty({ requiredQty: 5, reservedQty: 5, consumedQty: 1, available: 10 })).toBe(0);
    expect(suggestedReserveQty({ requiredQty: 5, reservedQty: 0, consumedQty: 0, available: -2 })).toBe(0);
  });

  it("consume: the reservation first, else what remains", () => {
    expect(suggestedConsumeQty({ requiredQty: 20, reservedQty: 7.5, consumedQty: 0 })).toBe(7.5);
    expect(suggestedConsumeQty({ requiredQty: 20, reservedQty: 0, consumedQty: 15 })).toBe(5);
    expect(suggestedConsumeQty({ requiredQty: 20, reservedQty: 0, consumedQty: 25 })).toBe(0);
  });
});

describe("ledger sign", () => {
  it("what each movement does to the stock on hand", () => {
    expect(movementOnHandDelta({ type: "receipt", quantity: 4 })).toBe(4);
    expect(movementOnHandDelta({ type: "return", quantity: 2 })).toBe(2);
    expect(movementOnHandDelta({ type: "consumption", quantity: 3 })).toBe(-3);
    expect(movementOnHandDelta({ type: "adjustment", quantity: -1.5 })).toBe(-1.5);
    expect(movementOnHandDelta({ type: "reservation", quantity: 9 })).toBeNull();
    expect(movementOnHandDelta({ type: "release", quantity: 9 })).toBeNull();
  });

  it("formats + / − (no sign for reservations)", () => {
    expect(formatMovementQuantity("en", { type: "receipt", quantity: 4 }, "kg")).toBe("+4 kg");
    expect(formatMovementQuantity("fr", { type: "adjustment", quantity: -1.5 }, "kg")).toBe("−1,5 kg");
    expect(formatMovementQuantity("en", { type: "reservation", quantity: 9 }, "kg")).toBe("9 kg");
  });
});
