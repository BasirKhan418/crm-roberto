/**
 * Garage sector, phase 4 slice 2 (§16): the fleet of a company customer through the REAL route handlers.
 * - vehicles owned, billed or leased by the contact, with roles, driver, open orders, next maintenance (earliest of
 *   date and estimated mileage date) and the cost net of credit notes (invoices to this contact only);
 * - costs hidden without invoices:view; the agreement saved, audited and cleared; other companies get 404.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { getFleet } from "@/db/repository/fleet";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as fleetRoute, PUT as agreementRoute } from "@/app/api/clients/[id]/fleet/route";

let A: Tenant;
let acme: string;
let other: string;
const oid = (value: string) => new mongoose.Types.ObjectId(value);
const DAY = 24 * 60 * 60 * 1000;

async function vehicle(plate: string, fields: Record<string, unknown>) {
  return String((await Vehicle.create({ companyId: A.companyId, plate, plateKey: plate.replace(/[^A-Z0-9]/g, ""), createdBy: oid(A.admin.id), ...fields }))._id);
}

async function invoice(fields: Record<string, unknown>) {
  await Invoice.collection.insertOne({ companyId: A.companyId, userId: oid(A.admin.id), invoiceNumber: `F-${Math.random()}`, status: "unpaid", date: new Date(), totalIncludingTax: 0, ...fields });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  acme = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "ACME Logistics", email: "fleet@acme.test" }))._id);
  other = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
});

describe("fleet overview", () => {
  it("lists owned, billed and leased vehicles with orders, next maintenance and net cost", async () => {
    const van = await vehicle("VAN-1", { clientId: oid(acme), make: "Renault", model: "Master", driverName: "Paul", mileageKm: 120000 });
    const car = await vehicle("CAR-2", { clientId: oid(other), billingClientId: oid(acme) });
    const lease = await vehicle("LEA-3", { clientId: oid(other), leasingCompanyId: oid(acme) });
    await vehicle("NOT-4", { clientId: oid(other) });

    await Project.collection.insertMany([
      { companyId: A.companyId, vehicleId: oid(van), status: "in_progress", workflowStep: "repairing", deletedAt: null, number: "OR-1", name: "a" },
      { companyId: A.companyId, vehicleId: oid(van), status: "in_progress", workflowStep: "delivered", deletedAt: null, number: "OR-2", name: "b" },
    ]);
    const now = Date.now();
    await VehicleReminder.collection.insertMany([
      { companyId: A.companyId, vehicleId: oid(van), kind: "service", status: "open", dueDate: new Date(now + 60 * DAY), estimatedDueDate: new Date(now - 2 * DAY) },
      { companyId: A.companyId, vehicleId: oid(van), kind: "inspection", status: "open", dueDate: new Date(now + 10 * DAY) },
      { companyId: A.companyId, vehicleId: oid(car), kind: "tyres", status: "open", dueDate: new Date(now + 10 * DAY) },
    ]);
    await invoice({ clientId: oid(acme), vehicleId: oid(van), totalExcludingTax: 50000 });
    await invoice({ clientId: oid(acme), vehicleId: oid(van), totalExcludingTax: 10000, invoiceKind: "credit_note" });
    await invoice({ clientId: oid(other), vehicleId: oid(van), totalExcludingTax: 99999 }); // not addressed to ACME

    const response = await fleetRoute(request(`/api/clients/${acme}/fleet`), params(acme));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const fleet = (await response.json()).item;
    expect(fleet.vehicles.map((row: { plate: string; roles: string[] }) => [row.plate, row.roles])).toEqual([
      ["CAR-2", ["billing"]],
      ["LEA-3", ["leasing"]],
      ["VAN-1", ["owner"]],
    ]);
    const vanRow = fleet.vehicles.find((row: { _id: string }) => row._id === van);
    expect(vanRow).toMatchObject({ driverName: "Paul", mileageKm: 120000, openOrders: 1, costExclTax: 40000, invoiceCount: 1, nextReminder: expect.objectContaining({ kind: "service", overdue: true }) });
    expect(fleet.totals).toEqual({ vehicles: 3, openOrders: 1, remindersOverdue: 1, remindersSoon: 1, costExclTax: 40000 });
    expect(lease).toBeTruthy();
  });

  it("saves, audits and clears the agreement; validates; hides costs without invoices:view; isolates companies", async () => {
    expect((await agreementRoute(request(`/api/clients/${acme}/fleet`, "PUT", { agreement: { labourDiscountPercent: 150 } }), params(acme))).status).toBe(400);
    expect((await agreementRoute(request(`/api/clients/${acme}/fleet`, "PUT", { agreement: { startsAt: "2027-01-01", endsAt: "2026-01-01" } }), params(acme))).status).toBe(400);
    const saved = await agreementRoute(request(`/api/clients/${acme}/fleet`, "PUT", { agreement: { reference: "FL-2027", startsAt: "2027-01-01", endsAt: "2027-12-31", labourDiscountPercent: 10, includedServices: "Vidanges" } }), params(acme));
    expect(saved.status).toBe(200);
    expect((await saved.json()).agreement).toMatchObject({ reference: "FL-2027", labourDiscountPercent: 10, includedServices: "Vidanges" });
    expect(await AuditLog.countDocuments({ entityType: "client", fieldName: "fleetAgreement" })).toBe(1);
    expect((await (await fleetRoute(request(`/api/clients/${acme}/fleet`), params(acme))).json()).item.agreement.reference).toBe("FL-2027");
    expect((await (await agreementRoute(request(`/api/clients/${acme}/fleet`, "PUT", { agreement: null }), params(acme))).json()).agreement).toBeNull();

    // Without invoices:view the costs are left out (null), not zero.
    const van = await vehicle("VAN-9", { clientId: oid(acme) });
    await invoice({ clientId: oid(acme), vehicleId: oid(van), totalExcludingTax: 50000 });
    const hidden = await getFleet({ companyId: A.companyId, clientId: acme, canViewCosts: false });
    expect(hidden!.totals.costExclTax).toBeNull();
    expect(hidden!.vehicles[0]).toMatchObject({ costExclTax: null, invoiceCount: null });

    const B = await seedGarageTenant("Garage Beta");
    session.user = B.admin;
    expect((await fleetRoute(request(`/api/clients/${acme}/fleet`), params(acme))).status).toBe(404);
    expect((await agreementRoute(request(`/api/clients/${acme}/fleet`, "PUT", { agreement: null }), params(acme))).status).toBe(404);
  });
});
