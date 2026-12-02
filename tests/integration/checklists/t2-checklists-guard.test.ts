/**
 * M05/T2: checklist completion guard and idempotency under concurrency (route handlers, session mocked), on top of
 * checklists.test.ts: parallel completions complete exactly once (one audit entry, one notification batch), the 409
 * `missing[]` lists every unconfirmed required item in template order and ignores optional ones, un-confirming an
 * item re-opens the guard, ten parallel creations (default and explicit template mixed) make one checklist, and
 * another company's checklist is a 404 on complete.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import User from "@/db/models/User";
import { ensureDefaultTemplate } from "@/db/repository/checklist";
import { makeClient, makeProject, makeProjectChecklist, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createChecklist } from "@/app/api/projects/[id]/checklists/route";
import { PATCH as patchItem } from "@/app/api/checklists/[checklistId]/items/[itemId]/route";
import { POST as complete } from "@/app/api/checklists/[checklistId]/complete/route";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let supervisor: SessionUser;
let projectA: string;
let projectB: string;
const DAY = "2026-12-07";

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const checklistParams = (checklistId: string) => ({ params: Promise.resolve({ checklistId }) });
const itemParams = (checklistId: string, itemId: string) => ({ params: Promise.resolve({ checklistId, itemId }) });

async function sessionFor(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never, locale: "fr" });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function newChecklist(): Promise<{ _id: string; items: Array<{ itemId: string; label: string; required: boolean }> }> {
  session.user = manager;
  const response = await createChecklist(request(`/api/projects/${projectA}/checklists`, "POST", { date: DAY }), idParams(projectA));
  expect(response.status).toBe(201);
  return (await response.json()).item;
}

const confirm = (checklistId: string, itemId: string, confirmed = true) => patchItem(request("x", "PATCH", { confirmed }), itemParams(checklistId, itemId));

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha T2 Checklists");
  B = await seedTenant("Beta T2 Checklists");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  manager = await sessionFor(A, "manager");
  supervisor = await sessionFor(A, "technician");
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Rénovation façade", status: "in_progress", supervisorId: supervisor.id }))._id);
  projectB = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: "Beta site", status: "in_progress" }))._id);
});

describe("completion guard", () => {
  it("nothing confirmed: 409 lists the 13 required default items in template order (French labels of a French company)", async () => {
    // M05-D13: the company language is the owner's locale.
    await User.updateOne({ _id: A.admin.id }, { $set: { locale: "fr" } });
    const checklist = await newChecklist();
    const response = await complete(request("x", "POST"), checklistParams(checklist._id));
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe("checklist_incomplete");
    expect(body.message).toBe("__i18n__:checklists.errors.incomplete");
    expect(body.missing.map((item: { itemId: string }) => item.itemId)).toEqual(checklist.items.map((item) => item.itemId));
    expect(body.missing[0].label).toBe("Matériaux chargés selon la liste");
  });

  it("optional items never block completion", async () => {
    const checklist = await newChecklist();
    await ProjectChecklist.updateOne({ _id: checklist._id }, { $set: { "items.$[].required": false } });
    await ProjectChecklist.updateOne({ _id: checklist._id }, { $set: { "items.0.required": true } });
    expect((await (await complete(request("x", "POST"), checklistParams(checklist._id))).json()).missing).toEqual([{ itemId: checklist.items[0].itemId, label: checklist.items[0].label }]);
    await confirm(checklist._id, checklist.items[0].itemId);
    expect((await complete(request("x", "POST"), checklistParams(checklist._id))).status).toBe(200);
  });

  it("un-confirming an item re-opens the guard for exactly that item", async () => {
    const checklist = await newChecklist();
    for (const item of checklist.items) expect((await confirm(checklist._id, item.itemId)).status).toBe(200);
    expect((await confirm(checklist._id, checklist.items[4].itemId, false)).status).toBe(200);
    const response = await complete(request("x", "POST"), checklistParams(checklist._id));
    expect(response.status).toBe(409);
    expect((await response.json()).missing).toEqual([{ itemId: checklist.items[4].itemId, label: checklist.items[4].label }]);
  });

  it("an empty checklist (no items) can be completed", async () => {
    const row = await makeProjectChecklist({ companyId: A.companyId, projectId: projectA, date: "2026-12-08", items: [] });
    session.user = manager;
    expect((await complete(request("x", "POST"), checklistParams(String(row._id)))).status).toBe(200);
  });

  it("five parallel completions: exactly one 200, the others 409 checklist_completed; one audit entry, one notification each", async () => {
    const checklist = await newChecklist();
    for (const item of checklist.items) await confirm(checklist._id, item.itemId);
    const responses = await Promise.all(Array.from({ length: 5 }, () => complete(request("x", "POST"), checklistParams(checklist._id))));
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
    for (const response of responses.filter((row) => row.status === 409)) expect((await response.json()).code).toBe("checklist_completed");
    expect(await AuditLog.countDocuments({ entityType: "checklist", entityId: checklist._id, action: "completed" })).toBe(1);
    const notified = await Notification.find({ type: "checklist_completed" }).lean<Array<{ userId: unknown }>>();
    expect(notified.map((row) => String(row.userId)).sort()).toEqual([A.admin.id, supervisor.id].sort());
  });

  it("another company's checklist: 404 on complete and on item updates, nothing changed", async () => {
    const foreign = await makeProjectChecklist({ companyId: B.companyId, projectId: projectB, date: DAY, items: [{ itemId: "x", category: "safety", label: "Casques", required: true, confirmed: true }] });
    session.user = manager;
    expect((await complete(request("x", "POST"), checklistParams(String(foreign._id)))).status).toBe(404);
    expect((await confirm(String(foreign._id), "x", false)).status).toBe(404);
    expect(await ProjectChecklist.countDocuments({ _id: foreign._id, status: "open", "items.confirmed": true })).toBe(1);
  });
});

describe("idempotent creation", () => {
  it("ten parallel creations for the same project and day (default and explicit template mixed) make one checklist", async () => {
    const template = await ensureDefaultTemplate(A.companyId);
    session.user = manager;
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        createChecklist(request(`/api/projects/${projectA}/checklists`, "POST", index % 2 ? { date: DAY, templateId: String(template._id) } : { date: DAY }), idParams(projectA))
      )
    );
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.filter((status) => status === 200)).toHaveLength(9);
    const ids = new Set(await Promise.all(responses.map(async (response) => (await response.json()).item._id as string)));
    expect(ids.size).toBe(1);
    expect(await ProjectChecklist.countDocuments({ companyId: A.companyId, projectId: projectA })).toBe(1);
    expect(await AuditLog.countDocuments({ entityType: "checklist", action: "created" })).toBe(1);
  });

  it("another day of the same project is a new checklist; the same day of another project too", async () => {
    session.user = manager;
    const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const second = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-2", status: "planned" }))._id);
    expect((await createChecklist(request("x", "POST", { date: DAY }), idParams(projectA))).status).toBe(201);
    expect((await createChecklist(request("x", "POST", { date: "2026-12-08" }), idParams(projectA))).status).toBe(201);
    expect((await createChecklist(request("x", "POST", { date: DAY }), idParams(second))).status).toBe(201);
    expect((await createChecklist(request("x", "POST", { date: "2028-02-29" }), idParams(second))).status).toBe(201);
    expect(await ProjectChecklist.countDocuments({ companyId: A.companyId })).toBe(4);
  });
});
