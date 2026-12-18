/**
 * Garage sector, phase 2 slice 1 (automotive requirements §5, §7) through the REAL route handlers (session mocked):
 * - workshop resources: listed with projects:view, managed with settings:manage only, archived (kept in history);
 * - the repair-order block of a project (priority, diagnosis, arrival / expected completion, bay) is saved and merged;
 *   a bay of another company or an archived one is refused and nothing changes;
 * - availability: an overlapping repair order books its bay and team, appointments their attendees, approved absences
 *   the absent mechanic; the repair order being edited is left out; another company's bookings are never reported.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import CalendarEvent from "@/db/models/CalendarEvent";
import Project from "@/db/models/Project";
import { makeAbsence, makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createProjectRoute } from "@/app/api/projects/route";
import { PATCH as patchProjectRoute } from "@/app/api/projects/[id]/route";
import { GET as availabilityRoute } from "@/app/api/workshop/availability/route";
import { GET as listResourcesRoute, POST as createResourceRoute } from "@/app/api/workshop/resources/route";
import { DELETE as archiveResourceRoute, PATCH as patchResourceRoute } from "@/app/api/workshop/resources/[id]/route";

let A: Tenant;
let B: Tenant;
let martin: string;

const at = (iso: string) => new Date(iso).toISOString();

async function resource(name: string, user: SessionUser = A.admin) {
  session.user = user;
  const response = await createResourceRoute(request("/api/workshop/resources", "POST", { name, kind: "lift" }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  session.user = A.admin;
  return (await response.json()).item as { _id: string; name: string };
}

async function repairOrder(body: Record<string, unknown>) {
  session.user = A.admin;
  const response = await createProjectRoute(request("/api/projects", "POST", { name: "Révision", clientId: martin, ...body }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as { _id: string; repairOrder: Record<string, unknown> | null };
}

async function availability(query: string) {
  const response = await availabilityRoute(request(`/api/workshop/availability?${query}`));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  return (await response.json()) as { resources: Array<{ resourceId: string; items: Array<{ kind: string; id: string }> }>; users: Array<{ userId: string; items: Array<{ kind: string }> }> };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Garage Alpha");
  B = await seedTenant("Garage Beta");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.businessCenter": true } });
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin" }))._id);
  session.user = A.admin;
});

describe("workshop resources", () => {
  it("are managed by settings managers, listed for everyone and archived instead of deleted", async () => {
    session.user = A.technician;
    const refused = await createResourceRoute(request("/api/workshop/resources", "POST", { name: "Pont 1" }));
    expect(refused.status).toBe(403);

    const lift = await resource("Pont 1");
    await resource("Poste carrosserie");
    session.user = A.technician;
    const listed = await (await listResourcesRoute(request("/api/workshop/resources"))).json();
    expect(listed.items.map((item: { name: string }) => item.name)).toEqual(["Pont 1", "Poste carrosserie"]);

    session.user = A.admin;
    const renamed = await patchResourceRoute(request(`/api/workshop/resources/${lift._id}`, "PATCH", { name: "Pont 1 (4 t)" }), params(lift._id));
    expect((await renamed.json()).item.name).toBe("Pont 1 (4 t)");
    const archived = await archiveResourceRoute(request(`/api/workshop/resources/${lift._id}`, "DELETE"), params(lift._id));
    expect(archived.status).toBe(200);
    const active = await (await listResourcesRoute(request("/api/workshop/resources"))).json();
    expect(active.items).toHaveLength(1);
    const all = await (await listResourcesRoute(request("/api/workshop/resources?archived=true"))).json();
    expect(all.items).toHaveLength(2);

    session.user = B.admin;
    const foreign = await patchResourceRoute(request(`/api/workshop/resources/${lift._id}`, "PATCH", { name: "x" }), params(lift._id));
    expect(foreign.status).toBe(404);
  });
});

describe("repair-order block", () => {
  it("saves and merges priority, diagnosis, dates and bay; refuses a foreign or archived bay", async () => {
    const lift = await resource("Pont 1");
    const created = await repairOrder({
      repairOrder: { priority: "urgent", arrivalAt: "2026-12-17T08:00:00.000Z", expectedCompletionAt: "2026-12-17T12:00:00.000Z", resourceId: lift._id },
    });
    expect(created.repairOrder).toMatchObject({ priority: "urgent", resourceId: lift._id, diagnosis: null });

    const patched = await patchProjectRoute(request(`/api/projects/${created._id}`, "PATCH", { repairOrder: { diagnosis: "Plaquettes usées" } }), params(created._id));
    expect(patched.status).toBe(200);
    const stored = await Project.findOne({ _id: created._id, companyId: A.companyId }).lean<{ repairOrder: Record<string, unknown> }>();
    expect(stored!.repairOrder).toMatchObject({ priority: "urgent", diagnosis: "Plaquettes usées" });
    expect(String(stored!.repairOrder.resourceId)).toBe(lift._id);

    const badOrder = await patchProjectRoute(
      request(`/api/projects/${created._id}`, "PATCH", { repairOrder: { arrivalAt: "2026-12-18T08:00:00.000Z", expectedCompletionAt: "2026-12-17T08:00:00.000Z" } }),
      params(created._id),
    );
    expect(badOrder.status).toBe(400);

    session.user = B.admin;
    const foreignLift = (await (await createResourceRoute(request("/api/workshop/resources", "POST", { name: "Beta lift" }))).json()).item._id as string;
    session.user = A.admin;
    const foreign = await patchProjectRoute(request(`/api/projects/${created._id}`, "PATCH", { repairOrder: { resourceId: foreignLift } }), params(created._id));
    expect(foreign.status).toBe(400);

    const other = await resource("Pont 2");
    await archiveResourceRoute(request(`/api/workshop/resources/${other._id}`, "DELETE"), params(other._id));
    const archived = await patchProjectRoute(request(`/api/projects/${created._id}`, "PATCH", { repairOrder: { resourceId: other._id } }), params(created._id));
    expect(archived.status).toBe(400);
    // The bay already set stays valid after it is archived (history), and the order keeps it.
    await archiveResourceRoute(request(`/api/workshop/resources/${lift._id}`, "DELETE"), params(lift._id));
    const keep = await patchProjectRoute(request(`/api/projects/${created._id}`, "PATCH", { repairOrder: { priority: "high" } }), params(created._id));
    expect(keep.status).toBe(200);
    expect((await keep.json()).item.repairOrder).toMatchObject({ priority: "high", resourceId: lift._id });
  });
});

describe("availability", () => {
  it("reports overlapping repair orders (bay only), appointments and absences, never the edited order nor other companies", async () => {
    const lift = await resource("Pont 1");
    const booked = await repairOrder({
      teamUserIds: [A.technician.id],
      repairOrder: { arrivalAt: "2026-12-17T08:00:00.000Z", expectedCompletionAt: "2026-12-17T12:00:00.000Z", resourceId: lift._id },
    });
    // Outside the range: not reported.
    await repairOrder({ repairOrder: { arrivalAt: "2026-12-20T08:00:00.000Z", expectedCompletionAt: "2026-12-20T12:00:00.000Z", resourceId: lift._id } });
    await CalendarEvent.create({
      companyId: A.companyId,
      title: "RDV diagnostic",
      start: new Date("2026-12-17T10:00:00.000Z"),
      end: new Date("2026-12-17T11:00:00.000Z"),
      attendeeUserIds: [new mongoose.Types.ObjectId(A.admin.id)],
      createdBy: new mongoose.Types.ObjectId(A.admin.id),
    });
    await makeAbsence({ companyId: A.companyId, userId: A.admin.id, status: "approved", startDate: "2026-12-17", endDate: "2026-12-17" });
    // Another company's order on the same day.
    session.user = B.admin;
    const clientB = String((await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "B" }))._id);
    await createProjectRoute(request("/api/projects", "POST", { name: "B", clientId: clientB, teamUserIds: [B.technician.id], repairOrder: { arrivalAt: "2026-12-17T08:00:00.000Z" } }));
    session.user = A.admin;

    const range = `from=${at("2026-12-17T09:00:00Z")}&to=${at("2026-12-17T10:30:00Z")}`;
    const busy = await availability(range);
    expect(busy.resources).toEqual([{ resourceId: lift._id, items: [expect.objectContaining({ kind: "repair_order", id: booked._id })] }]);
    // Universal Planning spec §5.2: a repair order reserves its bay, never its mechanics on its own (they are planned
    // through workshop bookings), so the order's team is not busy.
    expect(busy.users.some((user) => user.userId === A.technician.id)).toBe(false);
    const admin = busy.users.find((user) => user.userId === A.admin.id);
    expect(admin?.items.map((item) => item.kind).sort()).toEqual(["absence", "appointment"]);
    expect(busy.users.some((user) => user.userId === B.technician.id)).toBe(false);

    const editing = await availability(`${range}&exceptProjectId=${booked._id}`);
    expect(editing.resources).toEqual([]);

    const later = await availability(`from=${at("2026-12-17T13:00:00Z")}&to=${at("2026-12-17T14:00:00Z")}`);
    expect(later.resources).toEqual([]);

    const invalid = await availabilityRoute(request(`/api/workshop/availability?from=${at("2026-12-17T13:00:00Z")}&to=${at("2026-12-01T14:00:00Z")}`));
    expect(invalid.status).toBe(400);
  });
});
