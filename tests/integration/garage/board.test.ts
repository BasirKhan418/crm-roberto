/**
 * Garage sector, phase 2 slice 6 (automotive requirements §5): the workshop board through the REAL route handler.
 * - repair orders in the workshop during the period, by resource (or none), with plate, customer, priority and step;
 *   orders outside the period and other companies' are absent; appointments with a resource or a vehicle are listed;
 * - field staff only see their own orders and the appointments they attend;
 * - another trade gets 404; the period is validated.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CalendarEvent from "@/db/models/CalendarEvent";
import Company from "@/db/models/Company";
import Vehicle from "@/db/models/Vehicle";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createProjectRoute } from "@/app/api/projects/route";
import { GET as boardRoute } from "@/app/api/workshop/board/route";
import { POST as createResourceRoute } from "@/app/api/workshop/resources/route";

let A: Tenant;
let martin: string;
let clio: string;
let lift: string;

const FROM = "2026-12-14T00:00:00.000Z";
const TO = "2026-12-21T00:00:00.000Z";
const board = (query = `from=${FROM}&to=${TO}`) => boardRoute(request(`/api/workshop/board?${query}`));

async function order(body: Record<string, unknown>, tenant = A) {
  session.user = tenant.admin;
  const response = await createProjectRoute(request("/api/projects", "POST", { name: "Révision", clientId: martin, ...body }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item._id as string;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  clio = String(
    (await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", mileageKm: 40000, createdBy: new mongoose.Types.ObjectId(A.admin.id) }))._id
  );
  const created = await createResourceRoute(request("/api/workshop/resources", "POST", { name: "Pont 1", kind: "lift" }));
  expect(created.status).toBe(201);
  lift = (await created.json()).item._id;
});

describe("workshop board", () => {
  it("lists the orders in the workshop and the garage appointments of the period", async () => {
    const onLift = await order({ vehicleId: clio, repairOrder: { arrivalAt: "2026-12-15T08:00:00.000Z", expectedCompletionAt: "2026-12-16T17:00:00.000Z", resourceId: lift, priority: "urgent" } });
    const noBay = await order({ repairOrder: { arrivalAt: "2026-12-17T08:00:00.000Z" } });
    await order({ repairOrder: { arrivalAt: "2026-12-01T08:00:00.000Z", expectedCompletionAt: "2026-12-02T08:00:00.000Z" } }); // before the period
    await order({ repairOrder: { arrivalAt: "2026-12-22T08:00:00.000Z" } }); // after the period
    await order({}); // not scheduled

    const base = { companyId: A.companyId, createdBy: new mongoose.Types.ObjectId(A.admin.id), ownerId: new mongoose.Types.ObjectId(A.admin.id) };
    await CalendarEvent.create({ ...base, title: "Vidange", start: new Date("2026-12-18T09:00:00Z"), end: new Date("2026-12-18T10:00:00Z"), resourceId: new mongoose.Types.ObjectId(lift), vehicleId: new mongoose.Types.ObjectId(clio), interventionType: "Vidange", clientId: new mongoose.Types.ObjectId(martin) });
    await CalendarEvent.create({ ...base, title: "Réunion", start: new Date("2026-12-18T09:00:00Z"), end: new Date("2026-12-18T10:00:00Z") }); // not a garage appointment

    const response = await board();
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const body = await response.json();
    expect(body.resources.map((resource: { name: string }) => resource.name)).toEqual(["Pont 1"]);
    expect(body.orders.map((row: { _id: string }) => row._id)).toEqual([onLift, noBay]);
    expect(body.orders[0]).toMatchObject({ resourceId: lift, priority: "urgent", plate: "AB-123-CD", vehicle: "Renault Clio", clientName: "Jean Martin", status: expect.any(String) });
    expect(body.orders[1]).toMatchObject({ resourceId: null, priority: "normal" });
    expect(body.appointments).toHaveLength(1);
    expect(body.appointments[0]).toMatchObject({ title: "Vidange", resourceId: lift, plate: "AB-123-CD", interventionType: "Vidange" });

    // Another company sees none of it.
    const other = await seedGarageTenant("Garage Beta");
    session.user = other.admin;
    const empty = await (await board()).json();
    expect(empty.orders).toEqual([]);
    expect(empty.appointments).toEqual([]);
  });

  it("restricts field staff to their own orders", async () => {
    const mine = await order({ teamUserIds: [A.technician.id], repairOrder: { arrivalAt: "2026-12-15T08:00:00.000Z" } });
    await order({ repairOrder: { arrivalAt: "2026-12-15T08:00:00.000Z" } });
    session.user = A.technician;
    const response = await board();
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect((await response.json()).orders.map((row: { _id: string }) => row._id)).toEqual([mine]);
  });

  it("validates the period and is not found for other trades", async () => {
    expect((await board(`from=${TO}&to=${FROM}`)).status).toBe(400);
    expect((await board("from=2026-01-01&to=2026-03-01")).status).toBe(400);
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "electrician" } });
    expect((await board()).status).toBe(404);
  });
});
