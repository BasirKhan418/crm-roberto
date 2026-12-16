/**
 * Garage sector, phase 1 (automotive requirements §3, §13) through the REAL route handlers (session mocked):
 * - the new vehicle fields (country, technical data, people links) are saved; contacts of another company are refused;
 * - one VIN per company: a duplicate VIN or plate answers 409 with the existing vehicle, and the lookup route finds it;
 * - search by VIN, driver and the customer's phone; the contactId filter also finds vehicles billed to / leased by a contact;
 * - first reminders from "next inspection / next service" on creation;
 * - maintenance presets: saved by settings managers only, intervals without a value dropped;
 * - "date or mileage, whichever comes first": mileage readings move the estimated date, which the due list sorts by.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listVehiclesRoute, POST as createVehicleRoute } from "@/app/api/vehicles/route";
import { GET as getVehicleRoute, PATCH as patchVehicleRoute } from "@/app/api/vehicles/[id]/route";
import { POST as createReminderRoute } from "@/app/api/vehicles/[id]/reminders/route";
import { GET as lookupRoute } from "@/app/api/vehicles/lookup/route";
import { GET as getPresetsRoute, PUT as putPresetsRoute } from "@/app/api/vehicles/maintenance-presets/route";
import { GET as dueRemindersRoute } from "@/app/api/vehicles/reminders/route";

const DAY = 24 * 60 * 60 * 1000;
const VIN = "WVWZZZ1KZAW000001";

let A: Tenant;
let B: Tenant;
let martin: string;
let insurer: string;
let leasing: string;
let clientB: string;

async function newVehicle(body: Record<string, unknown>) {
  session.user = A.admin;
  const response = await createVehicleRoute(request("/api/vehicles", "POST", body));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as Record<string, unknown> & { _id: string };
}

async function search(query: string) {
  const response = await listVehiclesRoute(request(`/api/vehicles?${query}`));
  expect(response.status).toBe(200);
  return ((await response.json()).items as Array<{ plate: string }>).map((item) => item.plate).sort();
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Garage Alpha");
  B = await seedTenant("Garage Beta");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.businessCenter": true } });
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean.martin@client.test" }))._id);
  insurer = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Foyer Assurances" }))._id);
  leasing = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "LeasePlan Luxembourg" }))._id);
  clientB = String((await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta client" }))._id);
  await Client.updateOne({ _id: martin }, { $set: { phone: "+352 621 123 456" } });
  session.user = A.admin;
});

describe("vehicle fields and people", () => {
  it("saves the new fields and links the insurer and leasing company", async () => {
    const created = await newVehicle({
      clientId: martin,
      plate: "ab-123-cd",
      registrationCountry: "lu",
      vin: VIN.toLowerCase(),
      make: "Volkswagen",
      model: "Golf",
      version: "1.5 TSI Life",
      manufactureYear: 2021,
      powerKw: 110,
      transmission: "automatic",
      colour: "Gris",
      driverName: "Paul Martin",
      insurerId: insurer,
      insurancePolicyNumber: "POL-778",
      leasingCompanyId: leasing,
    });
    expect(created).toMatchObject({ registrationCountry: "LU", vin: VIN, manufactureYear: 2021, powerKw: 110, transmission: "automatic", driverName: "Paul Martin" });

    const detail = await (await getVehicleRoute(request(`/api/vehicles/${created._id}`), params(created._id))).json();
    expect(detail.item.insurer).toMatchObject({ _id: insurer, name: "Foyer Assurances" });
    expect(detail.item.leasingCompany).toMatchObject({ _id: leasing, name: "LeasePlan Luxembourg" });
    expect(detail.item.insurancePolicyNumber).toBe("POL-778");
  });

  it("refuses a contact of another company and saves nothing", async () => {
    const response = await createVehicleRoute(request("/api/vehicles", "POST", { clientId: martin, plate: "ZZ-1", insurerId: clientB }));
    expect(response.status).toBe(404);
    expect((await response.json()).message).toContain("vehicles.errors.contactNotFound");
    expect(await Vehicle.countDocuments({ companyId: A.companyId })).toBe(0);
  });

  it("creates the first reminders from next inspection and next service", async () => {
    const inspection = new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10);
    const service = new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10);
    const created = await newVehicle({ clientId: martin, plate: "CT-1", nextInspectionDate: inspection, nextServiceDate: service });
    const reminders = await VehicleReminder.find({ companyId: A.companyId, vehicleId: created._id }).lean();
    expect(reminders.map((reminder) => reminder.kind).sort()).toEqual(["inspection", "service"]);
  });
});

describe("duplicates and lookup", () => {
  it("answers 409 with the existing vehicle for a duplicate VIN, even with another plate", async () => {
    const first = await newVehicle({ clientId: martin, plate: "AB-123-CD", vin: VIN });
    const response = await createVehicleRoute(request("/api/vehicles", "POST", { clientId: martin, plate: "NEW-1", vin: ` ${VIN.toLowerCase()} ` }));
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.message).toContain("vehicles.errors.vinTaken");
    expect(body.existing).toMatchObject({ _id: first._id, plate: "AB-123-CD", match: "vin", clientName: "Jean Martin" });
    expect(await Vehicle.countDocuments({ companyId: A.companyId })).toBe(1);
  });

  it("refuses changing the VIN to one already used", async () => {
    await newVehicle({ clientId: martin, plate: "AB-1", vin: VIN });
    const second = await newVehicle({ clientId: martin, plate: "AB-2" });
    const response = await patchVehicleRoute(request(`/api/vehicles/${second._id}`, "PATCH", { vin: VIN }), params(second._id));
    expect(response.status).toBe(409);
  });

  it("finds the vehicle by plate or VIN, ignores the vehicle being edited and other companies", async () => {
    const first = await newVehicle({ clientId: martin, plate: "AB-123-CD", vin: VIN });
    const byPlate = await (await lookupRoute(request("/api/vehicles/lookup?plate=ab123cd"))).json();
    expect(byPlate.existing).toMatchObject({ _id: first._id, match: "plate" });
    const byVin = await (await lookupRoute(request(`/api/vehicles/lookup?vin=${VIN}`))).json();
    expect(byVin.existing).toMatchObject({ _id: first._id, match: "vin" });
    const self = await (await lookupRoute(request(`/api/vehicles/lookup?vin=${VIN}&exceptId=${first._id}`))).json();
    expect(self.existing).toBeNull();
    session.user = B.admin;
    const other = await (await lookupRoute(request(`/api/vehicles/lookup?vin=${VIN}`))).json();
    expect(other.existing).toBeNull();
  });
});

describe("search", () => {
  it("searches by VIN, driver and customer phone, and filters by any linked contact", async () => {
    await newVehicle({ clientId: martin, plate: "AB-1", vin: VIN, driverName: "Paul Martin" });
    await newVehicle({ clientId: martin, plate: "AB-2", leasingCompanyId: leasing });
    const other = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Autre client" }))._id);
    await Client.updateOne({ _id: other }, { $set: { phone: "+33 1 00 00 00 00" } });
    await newVehicle({ clientId: other, plate: "XY-9", billingClientId: leasing });

    expect(await search("q=WVWZZZ1KZAW")).toEqual(["AB-1"]);
    expect(await search("q=paul")).toEqual(["AB-1"]);
    expect(await search(`q=${encodeURIComponent("621123456")}`)).toEqual(["AB-1", "AB-2"]);
    expect(await search(`contactId=${leasing}`)).toEqual(["AB-2", "XY-9"]);
  });
});

describe("maintenance presets", () => {
  it("saves presets for settings managers only and drops types without an interval", async () => {
    session.user = A.technician;
    const refused = await putPresetsRoute(request("/api/vehicles/maintenance-presets", "PUT", { presets: [] }));
    expect(refused.status).toBe(403);

    session.user = A.admin;
    const saved = await putPresetsRoute(
      request("/api/vehicles/maintenance-presets", "PUT", {
        presets: [
          { kind: "oil_change", intervalMonths: 12, intervalKm: 15000, leadDays: 21, notifyCustomer: true },
          { kind: "brakes", intervalMonths: null, intervalKm: null, leadDays: 14, notifyCustomer: false },
        ],
      }),
    );
    expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(200);
    const read = await (await getPresetsRoute()).json();
    expect(read.presets).toEqual([expect.objectContaining({ kind: "oil_change", intervalMonths: 12, intervalKm: 15000, leadDays: 21, notifyCustomer: true })]);

    const duplicate = await putPresetsRoute(
      request("/api/vehicles/maintenance-presets", "PUT", {
        presets: [
          { kind: "brakes", intervalMonths: 24, intervalKm: null, leadDays: 14, notifyCustomer: false },
          { kind: "brakes", intervalMonths: 12, intervalKm: null, leadDays: 14, notifyCustomer: false },
        ],
      }),
    );
    expect(duplicate.status).toBe(400);
  });
});

describe("date or mileage, whichever comes first", () => {
  it("estimates the due date from the mileage pace and lists reminders by effective date", async () => {
    const vehicle = await newVehicle({ clientId: martin, plate: "KM-1", mileageKm: 50000 });
    // 50 000 km 100 days ago → 60 000 km today: 100 km/day.
    await Vehicle.updateOne({ _id: vehicle._id }, { $set: { mileageHistory: [{ km: 50000, at: new Date(Date.now() - 100 * DAY), source: "vehicle" }] } });

    const farDate = new Date(Date.now() + 300 * DAY).toISOString().slice(0, 10);
    const created = await createReminderRoute(
      request(`/api/vehicles/${vehicle._id}/reminders`, "POST", { kind: "oil_change", dueDate: farDate, dueMileageKm: 63000, leadDays: 14 }),
      params(vehicle._id),
    );
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    // Another vehicle's reminder due in 60 days, no mileage.
    const other = await newVehicle({ clientId: martin, plate: "KM-2" });
    const soon = new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10);
    await createReminderRoute(request(`/api/vehicles/${other._id}/reminders`, "POST", { kind: "inspection", dueDate: soon, leadDays: 14 }), params(other._id));

    const patched = await patchVehicleRoute(request(`/api/vehicles/${vehicle._id}`, "PATCH", { mileageKm: 60000 }), params(vehicle._id));
    expect(patched.status, JSON.stringify(await patched.clone().json())).toBe(200);

    const reminder = await VehicleReminder.findOne({ companyId: A.companyId, vehicleId: vehicle._id }).lean<{ estimatedDueDate?: Date | null }>();
    expect(reminder?.estimatedDueDate).toBeTruthy();
    const daysAway = (new Date(reminder!.estimatedDueDate!).getTime() - Date.now()) / DAY;
    expect(daysAway).toBeGreaterThan(20);
    expect(daysAway).toBeLessThan(40);

    const due = await (await dueRemindersRoute(request("/api/vehicles/reminders?days=90"))).json();
    expect(due.items.map((item: { plate: string }) => item.plate)).toEqual(["KM-1", "KM-2"]);
    const onlyOil = await (await dueRemindersRoute(request("/api/vehicles/reminders?days=all&kind=oil_change"))).json();
    expect(onlyOil.items).toHaveLength(1);
    const overdue = await (await dueRemindersRoute(request("/api/vehicles/reminders?days=all&overdue=true"))).json();
    expect(overdue.items).toHaveLength(0);
    const searched = await (await dueRemindersRoute(request("/api/vehicles/reminders?days=all&q=km-2"))).json();
    expect(searched.items.map((item: { plate: string }) => item.plate)).toEqual(["KM-2"]);
  });
});

void mongoose;
