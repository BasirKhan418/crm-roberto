/**
 * M05/B3: checklists through the real route handlers (session mocked): default template on first use (idempotent,
 * concurrency-safe, owner's language), idempotent per project/day creation, assignment-based confirmation rights,
 * server-set confirmedBy, audit per item change, completion guard + notifications, completed lock, photo key and
 * privacy, template CRUD and company scoping.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import ChecklistTemplate from "@/db/models/ChecklistTemplate";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import User from "@/db/models/User";
import { ensureDefaultTemplate } from "@/db/repository/checklist";
import { makeAssignment, makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listTemplates, POST as createTemplate } from "@/app/api/checklists/templates/route";
import { DELETE as archiveTemplate, PATCH as patchTemplate } from "@/app/api/checklists/templates/[id]/route";
import { GET as listProjectChecklists, POST as createChecklist } from "@/app/api/projects/[id]/checklists/route";
import { GET as getChecklist } from "@/app/api/checklists/[checklistId]/route";
import { PATCH as patchItem } from "@/app/api/checklists/[checklistId]/items/[itemId]/route";
import { GET as getPhoto } from "@/app/api/checklists/[checklistId]/items/[itemId]/photo/route";
import { POST as complete } from "@/app/api/checklists/[checklistId]/complete/route";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let supervisor: SessionUser;
let colleague: SessionUser;
let projectA: string;
let projectB: string;
const DAY = "2026-12-07";

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const checklistParams = (checklistId: string) => ({ params: Promise.resolve({ checklistId }) });
const itemParams = (checklistId: string, itemId: string) => ({ params: Promise.resolve({ checklistId, itemId }) });

async function sessionFor(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function createFor(projectId: string, body: Record<string, unknown> = { date: DAY }) {
  return createChecklist(request(`/api/projects/${projectId}/checklists`, "POST", body), idParams(projectId));
}

async function newChecklist(): Promise<{ _id: string; items: Array<{ itemId: string; label: string; required: boolean }> }> {
  session.user = manager;
  const response = await createFor(projectA);
  expect(response.status).toBe(201);
  return (await response.json()).item;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Checklists");
  B = await seedTenant("Beta Checklists");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  manager = await sessionFor(A, "manager");
  supervisor = await sessionFor(A, "technician");
  colleague = await sessionFor(A, "standard_user");
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  projectA = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Alpha site", status: "in_progress", supervisorId: supervisor.id }))._id);
  projectB = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: "Beta site", status: "in_progress" }))._id);
  session.user = A.admin;
});

describe("templates", () => {
  it("creates the default template once, in the owner's language, even with concurrent first uses", async () => {
    await User.updateOne({ _id: A.admin.id }, { $set: { locale: "en" } });
    await Promise.all(Array.from({ length: 6 }, () => ensureDefaultTemplate(A.companyId)));
    expect(await ChecklistTemplate.countDocuments({ companyId: A.companyId, isDefault: true })).toBe(1);
    const payload = await (await listTemplates(new NextRequest("http://localhost/api/checklists/templates"))).json();
    expect(payload.items[0]).toMatchObject({ name: "Site preparation", isDefault: true });
    expect(payload.items[0].items).toHaveLength(13);
    await User.updateOne({ _id: B.admin.id }, { $set: { locale: "fr" } });
    await ensureDefaultTemplate(B.companyId);
    expect((await ChecklistTemplate.findOne({ companyId: B.companyId }).lean<{ name: string }>())!.name).toBe("Préparation chantier");
  });

  it("managers create / rename / archive templates; technicians read only; generated item ids are unique", async () => {
    session.user = manager;
    const created = await createTemplate(request("/api/checklists/templates", "POST", { name: "Roofing", items: [{ itemId: "x", category: "safety", label: "Harness" }, { itemId: "x", category: "tools", label: "Nail gun", required: false }] }));
    expect(created.status).toBe(201);
    const template = (await created.json()).item;
    expect(new Set(template.items.map((item: { itemId: string }) => item.itemId)).size).toBe(2);
    expect(template.items[1]).toMatchObject({ label: "Nail gun", required: false });
    const renamed = await patchTemplate(request(`/api/checklists/templates/${template._id}`, "PATCH", { name: "Roofing v2" }), idParams(template._id));
    expect((await renamed.json()).item.name).toBe("Roofing v2");
    expect((await archiveTemplate(request(`/api/checklists/templates/${template._id}`, "DELETE"), idParams(template._id))).status).toBe(200);
    expect((await (await listTemplates(new NextRequest("http://localhost/api/checklists/templates"))).json()).items.map((row: { name: string }) => row.name)).not.toContain("Roofing v2");
    expect(await AuditLog.countDocuments({ entityType: "checklistTemplate", entityId: template._id })).toBe(3);

    session.user = A.technician;
    expect((await listTemplates(new NextRequest("http://localhost/api/checklists/templates"))).status).toBe(200);
    expect((await createTemplate(request("/api/checklists/templates", "POST", { name: "T", items: [{ category: "tools", label: "x" }] }))).status).toBe(403);
  });

  it("another company's template: 404 on patch / archive, 400 when used to create a checklist", async () => {
    const foreign = await ensureDefaultTemplate(B.companyId);
    session.user = manager;
    expect((await patchTemplate(request(`/api/checklists/templates/${foreign._id}`, "PATCH", { name: "x" }), idParams(String(foreign._id)))).status).toBe(404);
    expect((await archiveTemplate(request(`/api/checklists/templates/${foreign._id}`, "DELETE"), idParams(String(foreign._id)))).status).toBe(404);
    const response = await createFor(projectA, { date: DAY, templateId: String(foreign._id) });
    expect(response.status).toBe(400);
    expect((await response.json()).errors[0].field).toBe("templateId");
  });
});

describe("project checklists", () => {
  it("creates once per project and day (201 then 200 created:false), concurrent creates make one", async () => {
    session.user = manager;
    const first = await createFor(projectA);
    expect(first.status).toBe(201);
    const body = await first.json();
    expect(body.created).toBe(true);
    expect(body.item).toMatchObject({ projectId: projectA, date: DAY, status: "open", progress: { confirmed: 0, total: 13, requiredMissing: 13 } });
    expect(body.item.items[0]).toMatchObject({ source: "template", confirmed: false, confirmedBy: null, photo: null });
    const again = await createFor(projectA);
    expect(again.status).toBe(200);
    expect((await again.json()).item._id).toBe(body.item._id);
    await Promise.all(Array.from({ length: 5 }, () => createFor(projectA, { date: "2026-12-08" })));
    expect(await ProjectChecklist.countDocuments({ companyId: A.companyId, projectId: projectA, date: new Date("2026-12-08T00:00:00.000Z") })).toBe(1);
    const listed = await (await listProjectChecklists(new NextRequest(`http://localhost/api/projects/${projectA}/checklists?date=${DAY}`), idParams(projectA))).json();
    expect(listed.items).toHaveLength(1);
  });

  it("another company's project: 404 on list and create", async () => {
    session.user = manager;
    expect((await createFor(projectB)).status).toBe(404);
    expect((await listProjectChecklists(new NextRequest(`http://localhost/api/projects/${projectB}/checklists`), idParams(projectB))).status).toBe(404);
    expect(await ProjectChecklist.countDocuments({})).toBe(0);
  });
});

describe("confirming items", () => {
  it("only people assigned that day, the supervisor or managers may confirm; confirmedBy is the caller", async () => {
    const checklist = await newChecklist();
    const itemId = checklist.items[0].itemId;
    const patch = () => patchItem(request(`/api/checklists/${checklist._id}/items/${itemId}`, "PATCH", { confirmed: true, confirmedBy: A.admin.id }), itemParams(checklist._id, itemId));

    session.user = A.technician; // not assigned
    expect((await patch()).status).toBe(403);
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-08", endDate: "2026-12-09" });
    expect((await patch()).status).toBe(403); // assigned on other days only
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: DAY, endDate: DAY });
    const ok = await patch();
    expect(ok.status).toBe(200);
    const item = (await ok.json()).item.items[0];
    expect(item).toMatchObject({ confirmed: true, confirmedBy: { _id: A.technician.id } });
    expect(item.confirmedAt).toBeTruthy();

    session.user = colleague; // standard user with checklists:edit, not assigned
    expect((await patch()).status).toBe(403);
    session.user = supervisor; // project supervisor
    expect((await patchItem(request(`/api/checklists/${checklist._id}/items/${itemId}`, "PATCH", { confirmed: false }), itemParams(checklist._id, itemId))).status).toBe(200);
    session.user = manager;
    expect((await patch()).status).toBe(200);
    session.user = { ...colleague, role: "secretary" } as SessionUser; // checklists:view only
    expect((await patch()).status).toBe(403);
  });

  it("audits confirm / unconfirm / note changes with the item id", async () => {
    const checklist = await newChecklist();
    const itemId = checklist.items[2].itemId;
    for (const body of [{ confirmed: true }, { note: "Charged at 80 %" }, { confirmed: false }]) {
      expect((await patchItem(request(`/api/checklists/${checklist._id}/items/${itemId}`, "PATCH", body), itemParams(checklist._id, itemId))).status).toBe(200);
    }
    const actions = (await AuditLog.find({ entityType: "checklist", entityId: checklist._id, fieldName: itemId }).sort({ performedAt: 1 }).lean<Array<{ action: string; performedBy: unknown }>>()).map((row) => row.action);
    expect(actions).toEqual(["item_confirmed", "updated", "item_unconfirmed"]);
  });

  it("refuses a photo key outside the company's checklists area; serves a stored photo only within the company", async () => {
    const checklist = await newChecklist();
    const itemId = checklist.items[4].itemId;
    for (const storageKey of [`companies/${B.companyId}/checklists/2026/12/x.jpg`, `companies/${A.companyId}/absences/2026/12/x.jpg`]) {
      const response = await patchItem(request(`/api/checklists/${checklist._id}/items/${itemId}`, "PATCH", { photo: { storageKey, fileName: "x.jpg", mimeType: "image/jpeg" } }), itemParams(checklist._id, itemId));
      expect(response.status).toBe(400);
    }
    const key = `companies/${A.companyId}/checklists/2026/12/abc-helmets.jpg`;
    const saved = await patchItem(request(`/api/checklists/${checklist._id}/items/${itemId}`, "PATCH", { confirmed: true, photo: { storageKey: key, fileName: "helmets.jpg", mimeType: "image/jpeg" } }), itemParams(checklist._id, itemId));
    const savedItem = (await saved.json()).item.items[4];
    expect(savedItem.photo).toEqual({ fileName: "helmets.jpg", mimeType: "image/jpeg" });
    expect(savedItem.photoMediaId).toBeNull();
    expect((await getPhoto(request("x"), itemParams(checklist._id, itemId))).status).toBe(302);
    expect((await getPhoto(request("x"), itemParams(checklist._id, checklist.items[5].itemId))).status).toBe(404);
    session.user = B.admin;
    expect((await getPhoto(request("x"), itemParams(checklist._id, itemId))).status).toBe(404);
    expect((await getChecklist(request("x"), checklistParams(checklist._id))).status).toBe(404);
    expect((await patchItem(request("x", "PATCH", { confirmed: true }), itemParams(checklist._id, itemId))).status).toBe(404);
  });
});

describe("completion", () => {
  it("409 with the missing required items; completes once everything required is confirmed; then locked", async () => {
    const checklist = await newChecklist();
    await ProjectChecklist.updateOne({ _id: checklist._id }, { $set: { "items.12.required": false } });
    for (const item of checklist.items.slice(0, 11)) {
      await patchItem(request("x", "PATCH", { confirmed: true }), itemParams(checklist._id, item.itemId));
    }
    const refused = await complete(request("x", "POST"), checklistParams(checklist._id));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "checklist_incomplete", missing: [{ itemId: checklist.items[11].itemId, label: checklist.items[11].label }] });

    await patchItem(request("x", "PATCH", { confirmed: true }), itemParams(checklist._id, checklist.items[11].itemId));
    const done = await complete(request("x", "POST"), checklistParams(checklist._id));
    expect(done.status).toBe(200);
    expect((await done.json()).item).toMatchObject({ status: "completed", completedBy: { _id: manager.id }, progress: { requiredMissing: 0 } });
    expect(await AuditLog.countDocuments({ entityType: "checklist", entityId: checklist._id, action: "completed" })).toBe(1);

    const notified = (await Notification.find({ type: "checklist_completed" }).lean<Array<{ userId: unknown; link: string }>>());
    expect(notified.map((row) => String(row.userId)).sort()).toEqual([A.admin.id, supervisor.id].sort());
    expect(notified[0].link).toBe(`/projects/${projectA}`);

    expect((await complete(request("x", "POST"), checklistParams(checklist._id))).status).toBe(409);
    const locked = await patchItem(request("x", "PATCH", { confirmed: false }), itemParams(checklist._id, checklist.items[0].itemId));
    expect(locked.status).toBe(409);
    expect((await locked.json()).code).toBe("checklist_completed");
  });

  it("a technician not planned that day cannot complete (403)", async () => {
    const checklist = await newChecklist();
    session.user = A.technician;
    expect((await complete(request("x", "POST"), checklistParams(checklist._id))).status).toBe(403);
  });

  it("unknown item → 404; empty update → 400; feature off → 403", async () => {
    const checklist = await newChecklist();
    expect((await patchItem(request("x", "PATCH", { confirmed: true }), itemParams(checklist._id, "nope"))).status).toBe(404);
    expect((await patchItem(request("x", "PATCH", {}), itemParams(checklist._id, checklist.items[0].itemId))).status).toBe(400);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": false } });
    expect((await getChecklist(request("x"), checklistParams(checklist._id))).status).toBe(403);
  });
});

