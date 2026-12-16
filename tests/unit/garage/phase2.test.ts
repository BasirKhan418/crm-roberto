/** Garage phase 2: pure helpers of the workshop core (repair-order form, availability, workshop period). */
import { describe, expect, it } from "vitest";

import { repairOrderEnd } from "@/db/repository/workshop";
import { claimPayerLines, payerLinesTotal } from "@/lib/garage/claims";
import { availabilityConflicts, fromLocalInput, toLocalInput } from "@/lib/garage/repair-order";
import { repairOrderInputSchema, workshopAvailabilityQuerySchema } from "@/validators/workshop.schema";

describe("repair-order form dates", () => {
  it("round-trips datetime inputs in Luxembourg time, whatever the browser's time zone", () => {
    // 07:30 UTC = 08:30 in Luxembourg in winter (CET), 06:30 UTC = 08:30 in summer (CEST).
    const iso = "2026-12-17T07:30:00.000Z";
    expect(toLocalInput(iso)).toBe("2026-12-17T08:30");
    expect(fromLocalInput("2026-12-17T08:30")).toBe(iso);
    expect(fromLocalInput("2026-07-01T08:30")).toBe("2026-07-01T06:30:00.000Z");
    expect(fromLocalInput("nope")).toBeNull();
    expect(toLocalInput(null)).toBe("");
    expect(toLocalInput("nope")).toBe("");
    expect(fromLocalInput("")).toBeNull();
  });
});

describe("availabilityConflicts", () => {
  const item = { kind: "repair_order" as const, id: "p1", label: "OR-1", start: "", end: "" };
  const data = {
    resources: [{ resourceId: "r1", items: [item] }],
    users: [
      { userId: "u1", name: "Paul", items: [item] },
      { userId: "u2", name: "Léa", items: [] },
    ],
  };
  it("keeps only the chosen bay and mechanics", () => {
    expect(availabilityConflicts(data, { resourceId: "r1", userIds: ["u1", "u2"] })).toEqual({ resource: [item], users: [data.users[0]] });
    expect(availabilityConflicts(data, { resourceId: "r2", userIds: ["u3"] })).toEqual({ resource: [], users: [] });
    expect(availabilityConflicts(null, { resourceId: "r1" })).toEqual({ resource: [], users: [] });
  });
});

describe("repairOrderEnd", () => {
  it("uses expected completion, then pickup, then one hour after arrival", () => {
    const arrivalAt = new Date("2026-12-17T08:00:00Z");
    expect(repairOrderEnd({ arrivalAt, expectedCompletionAt: new Date("2026-12-17T12:00:00Z"), pickupAt: new Date("2026-12-18T09:00:00Z") })?.toISOString()).toBe("2026-12-17T12:00:00.000Z");
    expect(repairOrderEnd({ arrivalAt, pickupAt: new Date("2026-12-18T09:00:00Z") })?.toISOString()).toBe("2026-12-18T09:00:00.000Z");
    expect(repairOrderEnd({ arrivalAt })?.toISOString()).toBe("2026-12-17T09:00:00.000Z");
    expect(repairOrderEnd({})).toBeNull();
  });
});

describe("workshop validators", () => {
  it("refuses an expected completion before arrival and too long availability ranges", () => {
    expect(repairOrderInputSchema.safeParse({ arrivalAt: "2026-12-18T08:00:00Z", expectedCompletionAt: "2026-12-17T08:00:00Z" }).success).toBe(false);
    expect(repairOrderInputSchema.safeParse({ priority: "urgent", resourceId: "" }).data).toMatchObject({ priority: "urgent", resourceId: null });
    expect(workshopAvailabilityQuerySchema.safeParse({ from: "2026-01-01", to: "2026-06-01" }).success).toBe(false);
    expect(workshopAvailabilityQuerySchema.safeParse({ from: "2026-01-01", to: "2026-01-08" }).success).toBe(true);
  });
});

describe("vehicle contact roles (client 360°)", () => {
  it("lists every link of the contact to the vehicle", async () => {
    const { vehicleContactRoles } = await import("@/lib/vehicles/format");
    const vehicle = { clientId: "owner", billingClient: { _id: "lease" }, leasingCompany: { _id: "lease" }, insurer: { _id: "axa" } };
    expect(vehicleContactRoles(vehicle, "owner")).toEqual(["owner"]);
    expect(vehicleContactRoles(vehicle, "lease")).toEqual(["billing", "leasing"]);
    expect(vehicleContactRoles(vehicle, "axa")).toEqual(["insurer"]);
    expect(vehicleContactRoles({ clientId: "owner", billingClient: null, leasingCompany: null, insurer: null }, "other")).toEqual([]);
  });
});

describe("claim payer lines (§15)", () => {
  it("insurer pays VAT: each payer pays its share plus VAT", () => {
    const lines = claimPayerLines({ insurerAmount: 150000, customerAmount: 50000, vatTreatment: "insurer_pays_vat", vatRate: 17 });
    expect(lines.insurer).toEqual([{ kind: "insurer_share", amountExclVat: 150000, vatRate: 17 }]);
    expect(lines.customer).toEqual([{ kind: "customer_share", amountExclVat: 50000, vatRate: 17 }]);
    expect(payerLinesTotal(lines.insurer)).toBe(175500);
    expect(payerLinesTotal(lines.customer)).toBe(58500);
  });

  it("customer pays VAT: insurer share without VAT, customer pays the VAT on it", () => {
    const lines = claimPayerLines({ insurerAmount: 150000, customerAmount: 50000, vatTreatment: "customer_pays_vat", vatRate: 17 });
    expect(lines.insurer).toEqual([{ kind: "insurer_share", amountExclVat: 150000, vatRate: 0 }]);
    expect(lines.customer).toEqual([
      { kind: "customer_share", amountExclVat: 50000, vatRate: 17 },
      { kind: "vat_on_insurer_share", amountExclVat: 25500, vatRate: 0 },
    ]);
    // Together the payers pay the full repair incl. VAT.
    expect(payerLinesTotal(lines.insurer) + payerLinesTotal(lines.customer)).toBe(234000);
  });

  it("a payer with nothing to pay has no lines", () => {
    expect(claimPayerLines({ insurerAmount: 0, customerAmount: 80000, vatTreatment: "customer_pays_vat", vatRate: 17 }).insurer).toEqual([]);
    expect(claimPayerLines({ insurerAmount: 80000, customerAmount: 0, vatTreatment: "insurer_pays_vat", vatRate: 17 }).customer).toEqual([]);
  });
});
