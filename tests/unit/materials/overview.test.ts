/**
 * M06/B3 (T1): materials overview maths (shortage with partial orders, totals rounded once per line), purchase-order
 * delivery risk flags (Luxembourg days), the ledger-error HTTP mapping and the materials validators (quantities > 0
 * with at most 3 decimals, money with at most 2, hidden stock fields stripped).
 */
import { describe, expect, it } from "vitest";

import { ledgerFailure } from "@/lib/materials/http";
import { LedgerError, type LedgerErrorCode } from "@/lib/materials/ledger-rules";
import { computePurchaseOrderRiskFlags, lineValue, overviewTotals, pendingDelivery, requirementShortage } from "@/lib/materials/overview";
import {
  adjustStockSchema,
  consumeSchema,
  createMaterialSchema,
  createRequirementSchema,
  fromWorkItemsSchema,
  materialListQuerySchema,
  receiveStockSchema,
  reserveSchema,
  updateRequirementSchema,
} from "@/validators/material.schema";

const amounts = (overrides: Partial<Parameters<typeof requirementShortage>[0]> = {}) => ({ requiredQty: 10, reservedQty: 0, orderedQty: 0, receivedQty: 0, consumedQty: 0, ...overrides });

describe("requirementShortage", () => {
  it.each<[string, Partial<Parameters<typeof requirementShortage>[0]>, number]>([
    ["nothing covered → everything is short", {}, 10],
    ["partly reserved", { reservedQty: 4 }, 6],
    ["fully reserved", { reservedQty: 10 }, 0],
    ["partial order still expected", { reservedQty: 2, orderedQty: 5 }, 3],
    ["partial order half delivered (delivered part reserved)", { reservedQty: 4.5, orderedQty: 5, receivedQty: 2.5 }, 3],
    ["order fully delivered and reserved", { reservedQty: 5, orderedQty: 5, receivedQty: 5 }, 5],
    ["consumed quantities count as covered", { reservedQty: 2, consumedQty: 3 }, 5],
    ["over-delivery never makes pending negative", { orderedQty: 4, receivedQty: 6, reservedQty: 6 }, 4],
    ["over-coverage is never a negative shortage", { reservedQty: 8, orderedQty: 8 }, 0],
    ["decimals stay exact", { requiredQty: 0.3, reservedQty: 0.1, orderedQty: 0.1 }, 0.1],
  ])("%s", (_label, overrides, expected) => {
    expect(requirementShortage(amounts(overrides))).toBe(expected);
  });

  it("pendingDelivery = ordered − received, never below 0", () => {
    expect(pendingDelivery({ orderedQty: 5, receivedQty: 2 })).toBe(3);
    expect(pendingDelivery({ orderedQty: 5, receivedQty: 7 })).toBe(0);
  });
});

describe("overviewTotals / lineValue", () => {
  it("rounds each line once, then sums (no float drift)", () => {
    expect(lineValue(3, 0.1)).toBe(0.3);
    expect(lineValue(1.005, 1)).toBe(1.01);
    expect(lineValue(2, null)).toBe(0);
    expect(lineValue(2, Number.NaN)).toBe(0);
    const totals = overviewTotals(
      [
        { ...amounts({ requiredQty: 3, reservedQty: 1 }), shortage: 2, unitPrice: 0.335 },
        { ...amounts({ requiredQty: 3, reservedQty: 3 }), shortage: 0, unitPrice: 0.335 },
      ],
      12.3456
    );
    // 3 × 0.335 = 1.005 → 1.01 per line (not 2.01 from 6 × 0.335 rounded once).
    expect(totals).toEqual({ requiredExclTax: 2.02, reservedExclTax: 1.35, shortageExclTax: 0.67, consumedExclTax: 12.35 });
  });
});

describe("computePurchaseOrderRiskFlags", () => {
  // 2026-12-10 08:00 UTC = 09:00 in Luxembourg.
  const now = new Date("2026-12-10T08:00:00.000Z");
  const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

  it.each<[string, Parameters<typeof computePurchaseOrderRiskFlags>[0], string[]]>([
    ["expected yesterday, still sent → overdue", { status: "sent", expectedDeliveryDate: day("2026-12-09"), neededBy: [], now }, ["overdue"]],
    ["expected today → not overdue yet", { status: "sent", expectedDeliveryDate: day("2026-12-10"), neededBy: [], now }, []],
    ["partially received and late → overdue", { status: "partially_received", expectedDeliveryDate: day("2026-12-01"), neededBy: [], now }, ["overdue"]],
    ["received → never overdue", { status: "received", expectedDeliveryDate: day("2026-12-01"), neededBy: [day("2026-11-01")], now }, []],
    ["cancelled → nothing", { status: "cancelled", expectedDeliveryDate: day("2026-12-01"), neededBy: [], now }, []],
    ["no expected date → nothing", { status: "sent", expectedDeliveryDate: null, neededBy: [day("2026-12-01")], now }, []],
    ["needed before expected", { status: "approved", expectedDeliveryDate: day("2026-12-20"), neededBy: [null, day("2026-12-15")], now }, ["needed_before_expected"]],
    ["needed the same day as expected → fine", { status: "approved", expectedDeliveryDate: day("2026-12-20"), neededBy: [day("2026-12-20")], now }, []],
    ["overdue and needed before expected", { status: "sent", expectedDeliveryDate: day("2026-12-05"), neededBy: [day("2026-12-01")], now }, ["overdue", "needed_before_expected"]],
    ["short_delivery is kept once set", { status: "received", expectedDeliveryDate: day("2026-12-01"), neededBy: [], current: ["short_delivery", "overdue"], now }, ["short_delivery"]],
    ["expected date as an ISO string", { status: "sent", expectedDeliveryDate: "2026-12-09T00:00:00.000Z", neededBy: ["2026-12-01T00:00:00.000Z"], current: null, now }, ["overdue", "needed_before_expected"]],
  ])("%s", (_label, input, expected) => {
    expect(computePurchaseOrderRiskFlags(input)).toEqual(expected);
  });

  it("uses the Luxembourg day: 23:30 UTC on the 9th is already the 10th", () => {
    expect(computePurchaseOrderRiskFlags({ status: "sent", expectedDeliveryDate: day("2026-12-09"), neededBy: [], now: new Date("2026-12-09T23:30:00.000Z") })).toEqual(["overdue"]);
    expect(computePurchaseOrderRiskFlags({ status: "sent", expectedDeliveryDate: day("2026-12-09"), neededBy: [], now: new Date("2026-12-09T22:30:00.000Z") })).toEqual([]);
  });
});

describe("ledgerFailure", () => {
  it.each<[LedgerErrorCode, number, string, string | undefined]>([
    ["INVALID_QUANTITY", 400, "materials.validation.invalidQuantity", "quantity"],
    ["INVALID_MOVEMENT", 400, "materials.ledger.invalidMovement", undefined],
    ["INSUFFICIENT_AVAILABLE", 409, "materials.ledger.insufficientAvailable", undefined],
    ["INSUFFICIENT_RESERVED", 409, "materials.ledger.insufficientReserved", undefined],
    ["NEGATIVE_ON_HAND", 409, "materials.ledger.negativeOnHand", undefined],
    ["EXCEEDS_REQUIREMENT", 409, "materials.ledger.exceedsRequirement", undefined],
    ["REQUIREMENT_CLOSED", 409, "materials.ledger.requirementClosed", undefined],
    ["MATERIAL_NOT_FOUND", 404, "materials.notFound", undefined],
    ["REQUIREMENT_NOT_FOUND", 404, "materials.requirementNotFound", undefined],
  ])("%s → %i", (code, status, key, field) => {
    const failure = ledgerFailure(new LedgerError(code));
    expect(failure).toEqual({ success: false, status, message: `__i18n__:${key}`, ...(field ? { field } : {}) });
  });
});

describe("material validators", () => {
  const pathOf = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) => result.error?.issues.map((issue) => issue.path.join("."));

  it.each([[1.2345], [0], [-1], [Number.NaN], ["5"], [1_000_000_001]])("rejects the quantity %s with the field path", (quantity) => {
    expect(pathOf(receiveStockSchema.safeParse({ quantity }))).toEqual(["quantity"]);
    expect(pathOf(consumeSchema.safeParse({ quantity }))).toEqual(["quantity"]);
    expect(pathOf(createRequirementSchema.safeParse({ materialId: "64b0000000000000000000ff", requiredQty: quantity }))).toEqual(["requiredQty"]);
  });

  it("accepts 3 decimals; adjustments are signed and never 0", () => {
    expect(receiveStockSchema.parse({ quantity: 0.001 }).quantity).toBe(0.001);
    expect(adjustStockSchema.parse({ quantity: -2.125, reason: "Broken bags" }).quantity).toBe(-2.125);
    expect(pathOf(adjustStockSchema.safeParse({ quantity: 0, reason: "x" }))).toEqual(["quantity"]);
    expect(pathOf(adjustStockSchema.safeParse({ quantity: 1 }))).toEqual(["reason"]);
    expect(reserveSchema.parse({})).toEqual({});
  });

  it("money: ≥ 0 with at most 2 decimals; VAT 0–100", () => {
    expect(pathOf(createMaterialSchema.safeParse({ name: "x", unit: "kg", purchasePriceExclTax: 1.234 }))).toEqual(["purchasePriceExclTax"]);
    expect(pathOf(createMaterialSchema.safeParse({ name: "x", unit: "kg", purchasePriceExclTax: -1 }))).toEqual(["purchasePriceExclTax"]);
    expect(pathOf(createMaterialSchema.safeParse({ name: "x", unit: "kg", vatRate: 101 }))).toEqual(["vatRate"]);
    expect(pathOf(receiveStockSchema.safeParse({ quantity: 1, unitCostExclTax: 0.001 }))).toEqual(["unitCostExclTax"]);
  });

  it("strips stock caches, status, companyId and requirement quantities from bodies", () => {
    const material = createMaterialSchema.parse({ name: " Sand ", unit: "t", stockOnHand: 999, stockReserved: 5, companyId: "64b0000000000000000000ff", deletedAt: null });
    expect(material).toEqual({ name: "Sand", unit: "t" });
    const requirement = updateRequirementSchema.parse({ requiredQty: 2, reservedQty: 9, consumedQty: 9, status: "consumed", materialId: "64b0000000000000000000ff" });
    expect(requirement).toEqual({ requiredQty: 2 });
  });

  it("empty strings become null; dates are YYYY-MM-DD", () => {
    expect(createMaterialSchema.parse({ name: "x", unit: "kg", sku: "", defaultSupplierId: "" })).toMatchObject({ sku: null, defaultSupplierId: null });
    expect(createRequirementSchema.parse({ materialId: "64b0000000000000000000ff", requiredQty: 1, neededBy: "" }).neededBy).toBeNull();
    expect(pathOf(createRequirementSchema.safeParse({ materialId: "64b0000000000000000000ff", requiredQty: 1, neededBy: "12/03/2026" }))).toEqual(["neededBy"]);
  });

  it("from-work-items: field paths of nested arrays", () => {
    expect(pathOf(fromWorkItemsSchema.safeParse({ workItemIds: [], ratios: [{ materialId: "64b0000000000000000000ff", qtyPerUnit: 1 }] }))).toEqual(["workItemIds"]);
    expect(pathOf(fromWorkItemsSchema.safeParse({ workItemIds: ["64b0000000000000000000ff"], ratios: [{ materialId: "bad", qtyPerUnit: 1.2345 }] }))).toEqual(["ratios.0.materialId", "ratios.0.qtyPerUnit"]);
  });

  it("list query: limit capped at 100, booleans from strings, operators rejected", () => {
    expect(materialListQuerySchema.parse({ limit: "500", lowStock: "true" })).toMatchObject({ limit: 100, page: 1, lowStock: true });
    expect(materialListQuerySchema.safeParse({ supplierId: '{"$gt":""}' }).success).toBe(false);
    expect(materialListQuerySchema.safeParse({ isActive: "yes" }).success).toBe(false);
  });
});
