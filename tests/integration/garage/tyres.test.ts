/**
 * Garage sector, phase 4 slice 1 (§12): tyre sets through the REAL route handlers.
 * - create: PNE-YYYY-NNN, size normalized, stored needs a location, vehicle must be the customer's, one mounted set
 *   per vehicle; quick search by plate, location, size, customer;
 * - actions: allowed moves only, history entries, storing adds the seasonal reminder on the vehicle, shared
 *   locations reported; swap mounts one set and stores the mounted one;
 * - technicians without clients:edit cannot change; other companies and other trades get 404.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import TyreSet from "@/db/models/TyreSet";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as actionRoute } from "@/app/api/tyres/[id]/actions/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/tyres/[id]/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/tyres/route";
import { POST as swapRoute } from "@/app/api/tyres/swap/route";

let A: Tenant;
let martin: string;
let dupont: string;
let clio: string;

const create = (body: Record<string, unknown>) => createRoute(request("/api/tyres", "POST", body));
const list = async (query = "") => (await (await listRoute(request(`/api/tyres${query ? `?${query}` : ""}`))).json()) as { items: Array<{ number: string; status: string }>; pagination: { total: number } };
const act = (id: string, body: unknown) => actionRoute(request(`/api/tyres/${id}/actions`, "POST", body), params(id));

async function newSet(extra: Record<string, unknown> = {}) {
  const response = await create({ clientId: martin, vehicleId: clio, season: "winter", brand: "Michelin", size: "205 55 r16", location: "a-03-2", treadDepthsMm: [6.2, 6.1, 5.85, 6], ...extra });
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()) as { item: Record<string, unknown> & { _id: string; number: string }; sharedLocation: string[] };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  dupont = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Marie Dupont", email: "marie@client.test" }))._id);
  clio = String((await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", createdBy: new mongoose.Types.ObjectId(A.admin.id) }))._id);
});

describe("tyre sets", () => {
  it("creates a stored set (number, normalized size, location) and finds it by plate, location, size and customer", async () => {
    const { item } = await newSet();
    expect(item).toMatchObject({ number: expect.stringMatching(/^PNE-\d{4}-001$/), size: "205/55 R16", location: "A-03-2", status: "stored", treadDepthsMm: [6.2, 6.1, 5.9, 6], vehicle: expect.objectContaining({ plate: "AB-123-CD" }) });
    expect(item.history).toEqual([expect.objectContaining({ kind: "created", to: "stored", location: "A-03-2" })]);
    expect(await AuditLog.countDocuments({ entityType: "tyreSet", action: "created" })).toBe(1);

    for (const q of ["ab123", "A-03", "20555", "martin", "PNE"]) expect((await list(`q=${encodeURIComponent(q)}`)).pagination.total, q).toBe(1);
    expect((await list("q=dupont")).pagination.total).toBe(0);

    expect((await create({ clientId: martin, season: "summer", size: "big" })).status).toBe(400);
    expect((await create({ clientId: martin, season: "summer" })).status).toBe(400); // stored needs a location
    expect((await create({ clientId: dupont, vehicleId: clio, season: "summer", location: "B1" })).status).toBe(400); // not her vehicle
    expect((await create({ clientId: martin, season: "summer", status: "mounted" })).status).toBe(400); // mounted needs a vehicle
  });

  it("moves only along allowed actions, records history, adds the seasonal reminder and reports shared locations", async () => {
    const { item } = await newSet();
    const second = await newSet({ season: "summer", location: "A-03-2" });
    expect(second.sharedLocation).toEqual([item.number]);

    expect((await act(item._id, { action: "store" })).status).toBe(400); // location required
    const mounted = await act(item._id, { action: "mount", mileageKm: 41200 });
    expect(mounted.status, JSON.stringify(await mounted.clone().json())).toBe(200);
    expect((await mounted.json()).item).toMatchObject({ status: "mounted", location: null });
    expect((await act(second.item._id, { action: "mount" })).status).toBe(409); // one mounted set per vehicle

    const stored = await act(item._id, { action: "store", location: "B-01-1", reminderDate: "2027-04-01", notifyCustomer: true, treadDepthsMm: [5, 5, 4.5, 4.4] });
    expect(stored.status).toBe(200);
    const storedBody = await stored.json();
    expect(storedBody.item).toMatchObject({ status: "stored", location: "B-01-1", treadDepthsMm: [5, 5, 4.5, 4.4] });
    expect(storedBody.reminderId).toBeTruthy();
    expect(await VehicleReminder.findById(storedBody.reminderId).lean()).toMatchObject({ kind: "tyres", label: item.number, notifyCustomer: true });

    expect((await act(item._id, { action: "return" })).status).toBe(200);
    expect((await act(item._id, { action: "return" })).status).toBe(409);
    expect((await act(item._id, { action: "dispose", note: "Usure" })).status).toBe(200);
    const detail = (await (await getRoute(request(`/api/tyres/${item._id}`), params(item._id))).json()).item;
    expect(detail.history.map((entry: { kind: string }) => entry.kind)).toEqual(["disposed", "returned", "stored", "mounted", "created"]);
    expect((await list("status=active")).pagination.total).toBe(1);
  });

  it("swaps seasons on a vehicle: mounts the stored set and stores the mounted one", async () => {
    const summer = await newSet({ season: "summer", status: "mounted", location: null });
    expect(summer.item.status).toBe("mounted");
    const winter = await newSet({ location: "C-02" });
    const swap = await swapRoute(request("/api/tyres/swap", "POST", { vehicleId: clio, mountId: winter.item._id, location: "C-02", mileageKm: 42000, reminderDate: "2027-04-15" }));
    expect(swap.status, JSON.stringify(await swap.clone().json())).toBe(200);
    const body = await swap.json();
    expect(body.mounted).toMatchObject({ _id: winter.item._id, status: "mounted" });
    expect(body.stored).toMatchObject({ _id: summer.item._id, status: "stored", location: "C-02" });
    expect(body.reminderId).toBeTruthy();
    // The winter set left C-02 in the same swap: no "location already holds" warning about it.
    expect(body.sharedLocation).toEqual([]);
    // The mileage read at the swap goes to the vehicle.
    expect((await Vehicle.findById(clio).select("mileageKm").lean<{ mileageKm?: number }>())?.mileageKm).toBe(42000);
    expect(await TyreSet.countDocuments({ companyId: A.companyId, status: "mounted" })).toBe(1);
  });

  it("edits details and location (moved in history), deletes softly; rights and isolation", async () => {
    const { item } = await newSet();
    const patched = await patchRoute(request(`/api/tyres/${item._id}`, "PATCH", { location: "D-9", brand: "Continental" }), params(item._id));
    expect(patched.status).toBe(200);
    const patchedItem = (await patched.json()).item;
    expect(patchedItem).toMatchObject({ location: "D-9", brand: "Continental" });
    expect(patchedItem.history[0]).toMatchObject({ kind: "moved", from: "A-03-2", to: "D-9" });

    session.user = A.technician;
    expect((await patchRoute(request(`/api/tyres/${item._id}`, "PATCH", { brand: "X" }), params(item._id))).status).toBe(403);

    const other = await seedGarageTenant("Garage Beta");
    session.user = other.admin;
    expect((await getRoute(request(`/api/tyres/${item._id}`), params(item._id))).status).toBe(404);
    expect((await list()).pagination.total).toBe(0);

    session.user = A.admin;
    expect((await deleteRoute(request(`/api/tyres/${item._id}`, "DELETE"), params(item._id))).status).toBe(200);
    expect((await list()).pagination.total).toBe(0);
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "construction" } });
    expect((await listRoute(request("/api/tyres"))).status).toBe(404);
  });
});
