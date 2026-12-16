/**
 * Garage sector, phase 2 slice 2 (automotive requirements §5) through the REAL route handlers (session mocked):
 * - a workshop appointment records the customer's vehicle, the intervention and the bay; the feed returns them;
 * - a vehicle of another customer, a bay of another company or an archived one is refused and nothing is saved;
 * - "email a confirmation": one French email to the customer, the time recorded; no email address → reported, not sent;
 * - "create the repair order": customer, vehicle (snapshot), mechanics, arrival / expected end and bay carried over,
 *   the appointment linked; a second call answers 409 with the order; an appointment without customer → 400.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import Vehicle from "@/db/models/Vehicle";
import WorkshopResource from "@/db/models/WorkshopResource";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as feedRoute, POST as createEventRoute } from "@/app/api/calendar/route";
import { PATCH as patchEventRoute } from "@/app/api/calendar/[id]/route";
import { POST as repairOrderRoute } from "@/app/api/calendar/[id]/repair-order/route";

let A: Tenant;
let B: Tenant;
let martin: string;
let dupont: string;
let clio: string;
let lift: string;

const slot = { start: "2026-12-17T08:00:00.000Z", end: "2026-12-17T10:00:00.000Z" };

async function appointment(body: Record<string, unknown>) {
  const response = await createEventRoute(request("/api/calendar", "POST", { title: "RDV atelier", ...slot, ...body }));
  return { status: response.status, body: await response.json() };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  A = await seedTenant("Garage Alpha");
  B = await seedTenant("Garage Beta");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.businessCenter": true } });
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean.martin@client.test" }))._id);
  dupont = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Marie Dupont" }))._id);
  const admin = new mongoose.Types.ObjectId(A.admin.id);
  clio = String((await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", createdBy: admin }))._id);
  lift = String((await WorkshopResource.create({ companyId: A.companyId, name: "Pont 1", kind: "lift", createdBy: admin }))._id);
  session.user = A.admin;
});

describe("workshop appointments", () => {
  it("records vehicle, intervention and bay, and returns them in the feed", async () => {
    const created = await appointment({ clientId: martin, vehicleId: clio, resourceId: lift, interventionType: "Révision", attendeeUserIds: [A.technician.id] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.confirmation).toBeUndefined();

    const feed = await (await feedRoute(request(`/api/calendar?from=2026-12-16T00:00:00Z&to=2026-12-18T00:00:00Z&sources=event`))).json();
    const item = feed.items.find((entry: { recordId: string }) => entry.recordId === String(created.body.item._id));
    expect(item.event).toMatchObject({ vehicleId: clio, resourceId: lift, interventionType: "Révision", confirmationSentAt: null });
  });

  it("refuses another customer's vehicle and a foreign or archived bay", async () => {
    expect((await appointment({ clientId: dupont, vehicleId: clio })).status).toBe(400);
    session.user = B.admin;
    const foreignLift = String((await WorkshopResource.create({ companyId: B.companyId, name: "B", createdBy: new mongoose.Types.ObjectId(B.admin.id) }))._id);
    session.user = A.admin;
    expect((await appointment({ clientId: martin, resourceId: foreignLift })).status).toBe(400);
    await WorkshopResource.updateOne({ _id: lift }, { $set: { archivedAt: new Date() } });
    expect((await appointment({ clientId: martin, resourceId: lift })).status).toBe(400);
    expect(await CalendarEvent.countDocuments({ companyId: A.companyId })).toBe(0);

    // Changing the customer of an appointment whose vehicle is the old customer's is refused too.
    await WorkshopResource.updateOne({ _id: lift }, { $set: { archivedAt: null } });
    const created = await appointment({ clientId: martin, vehicleId: clio });
    const id = String(created.body.item._id);
    const moved = await patchEventRoute(request(`/api/calendar/${id}`, "PATCH", { clientId: dupont }), params(id));
    expect(moved.status).toBe(400);
  });

  it("emails one confirmation to the customer and records it; reports a customer without email", async () => {
    const created = await appointment({ clientId: martin, vehicleId: clio, interventionType: "Freins", notifyCustomer: true });
    expect(created.body.confirmation).toBe("sent");
    const outbox = getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toEqual(["jean.martin@client.test"]);
    expect(outbox[0].subject).toContain("Garage Alpha");
    expect(outbox[0].text).toContain("AB-123-CD");
    expect((await CalendarEvent.findOne({ _id: created.body.item._id, companyId: A.companyId }).lean<{ confirmationSentAt: Date | null }>())!.confirmationSentAt).toBeInstanceOf(Date);

    await Client.updateOne({ _id: dupont }, { $set: { email: null } });
    const silent = await appointment({ clientId: dupont, notifyCustomer: true });
    expect(silent.body.confirmation).toBe("no_email");
    expect(getOutbox()).toHaveLength(1);
  });

  it("creates the repair order once, with customer, vehicle, team, times and bay", async () => {
    const created = await appointment({ clientId: martin, vehicleId: clio, resourceId: lift, interventionType: "Révision 60 000 km", attendeeUserIds: [A.technician.id], description: "Bruit au freinage" });
    const id = String(created.body.item._id);

    const response = await repairOrderRoute(request(`/api/calendar/${id}/repair-order`, "POST", {}), params(id));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    const order = (await response.json()).item;
    expect(order).toMatchObject({ name: "Révision 60 000 km", clientId: martin, vehicleId: clio, description: "Bruit au freinage" });
    expect(order.repairOrder).toMatchObject({ resourceId: lift });
    const stored = await Project.findOne({ _id: order._id, companyId: A.companyId }).lean<{ teamUserIds: unknown[]; vehicleSnapshot: { plate: string }; repairOrder: { arrivalAt: Date; expectedCompletionAt: Date } }>();
    expect(stored!.teamUserIds.map(String)).toEqual([A.technician.id]);
    expect(stored!.vehicleSnapshot.plate).toBe("AB-123-CD");
    expect(stored!.repairOrder.arrivalAt.toISOString()).toBe(slot.start);
    expect(stored!.repairOrder.expectedCompletionAt.toISOString()).toBe(slot.end);
    expect(String((await CalendarEvent.findOne({ _id: id, companyId: A.companyId }).lean<{ projectId: unknown }>())!.projectId)).toBe(order._id);

    const again = await repairOrderRoute(request(`/api/calendar/${id}/repair-order`, "POST", {}), params(id));
    expect(again.status).toBe(409);
    expect((await again.json()).projectId).toBe(order._id);
    expect(await Project.countDocuments({ companyId: A.companyId })).toBe(1);

    const noClient = await appointment({});
    const noClientId = String(noClient.body.item._id);
    expect((await repairOrderRoute(request(`/api/calendar/${noClientId}/repair-order`, "POST", {}), params(noClientId))).status).toBe(400);

    session.user = B.admin;
    expect((await repairOrderRoute(request(`/api/calendar/${id}/repair-order`, "POST", {}), params(id))).status).toBe(404);
  });
});
