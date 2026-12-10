/**
 * Garage sector: pure vehicle helpers (plate normalisation, VIN check, mileage, month arithmetic, reminder due state)
 * and the parts / labour split printed on quotes and invoices.
 */
import { describe, expect, it } from "vitest";

import { addMonths, formatMileage, hasVehicleDetails, isPlausibleVin, normalizePlate, reminderDueState, vehicleLabel } from "@/lib/vehicles/format";
import { computeSupplySplit } from "@/lib/vehicles/supply-split";

const plain = (value: string) => value.replace(/[  ]/g, " ");

describe("plates", () => {
  it("upper-cases, keeps single spaces, and keys on letters and digits only", () => {
    expect(normalizePlate("  ab-123  cd ")).toEqual({ plate: "AB-123 CD", plateKey: "AB123CD" });
    expect(normalizePlate("ab 123 cd").plateKey).toBe(normalizePlate("AB-123-CD").plateKey);
    expect(normalizePlate(" - ").plateKey).toBe("");
  });
});

describe("VIN", () => {
  it("accepts 17 characters without I, O or Q, and refuses the rest", () => {
    expect(isPlausibleVin("VF1RJA00A12345678")).toBe(true);
    expect(isPlausibleVin("WVWZZZ1KZAW123456")).toBe(true);
    expect(isPlausibleVin("VF1RJA00I12345678")).toBe(false);
    expect(isPlausibleVin("VF1RJA00O12345678")).toBe(false);
    expect(isPlausibleVin("VF1RJA00A123456789")).toBe(false);
    expect(isPlausibleVin("VF1-RJA")).toBe(false);
  });
});

describe("labels and mileage", () => {
  it("joins make and model, and knows when a snapshot has something to print", () => {
    expect(vehicleLabel({ plate: "AB-123-CD", make: "Renault", model: "Clio V" })).toBe("Renault Clio V");
    expect(vehicleLabel({ make: null, model: "Clio" })).toBe("Clio");
    expect(vehicleLabel(null)).toBe("");
    expect(hasVehicleDetails({ plate: "AB-123-CD" })).toBe(true);
    expect(hasVehicleDetails({})).toBe(false);
    expect(hasVehicleDetails(null)).toBe(false);
  });

  it("formats kilometres with the locale's grouping", () => {
    expect(plain(formatMileage(123456, "fr"))).toBe("123 456 km");
    expect(formatMileage(123456, "en")).toBe("123,456 km");
  });
});

describe("addMonths", () => {
  it("adds calendar months in UTC and clamps to the month's last day", () => {
    expect(addMonths(new Date("2026-01-31T00:00:00Z"), 1).toISOString()).toBe("2026-02-28T00:00:00.000Z");
    expect(addMonths(new Date("2026-03-15T00:00:00Z"), 12).toISOString()).toBe("2027-03-15T00:00:00.000Z");
    expect(addMonths(new Date("2024-02-29T00:00:00Z"), 12).toISOString()).toBe("2025-02-28T00:00:00.000Z");
  });
});

describe("reminderDueState", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  it("is overdue once the whole due day has passed, soon within 30 days, later after", () => {
    expect(reminderDueState("2026-12-10T00:00:00Z", now)).toBe("overdue");
    expect(reminderDueState("2026-12-11T00:00:00Z", now)).toBe("soon");
    expect(reminderDueState("2027-01-05T00:00:00Z", now)).toBe("soon");
    expect(reminderDueState("2027-02-01T00:00:00Z", now)).toBe("later");
  });
});

describe("computeSupplySplit", () => {
  const types = new Map([
    ["p1", "product"],
    ["s1", "service"],
  ]);
  it("splits catalogue products (parts) from services (labour); hand lines in hours are labour, others 'other'", () => {
    const split = computeSupplySplit(
      [
        { productId: "p1", totalExcludingTax: 11850 },
        { productId: "s1", totalExcludingTax: 18900 },
        { unit: "h", totalExcludingTax: 6000 },
        { unit: "H ", totalExcludingTax: 1000 },
        { unit: "pce", totalExcludingTax: 500 },
        { lineType: "free_text", totalExcludingTax: 999 },
        { kind: "section", totalExcludingTax: 999 },
      ],
      types
    );
    expect(split).toEqual({ parts: 11850, labour: 25900, other: 500 });
  });

  it("is all zero for an empty document", () => {
    expect(computeSupplySplit([], types)).toEqual({ parts: 0, labour: 0, other: 0 });
  });
});
