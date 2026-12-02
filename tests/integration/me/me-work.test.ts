/**
 * M05/B6 (T2): buildMyWork through GET /api/me/work (session mocked): only the caller's records of the caller's
 * company, supervisor name + phone, today's checklist progress (itemCount), open tasks only, pending + current
 * approved absences, unread count; no money keys even when the project carries a budget; indexes used.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import Task from "@/db/models/Task";
import User from "@/db/models/User";
import { siteAddressLabel } from "@/lib/me/work";
import { makeAbsence, makeAssignment, makeClient, makeProject, makeProjectChecklist, makeUser } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as getWork } from "@/app/api/me/work/route";
import { GET as getToday } from "@/app/api/me/work/today/route";

let A: Tenant;
let B: Tenant;
let projectA: mongoose.Types.ObjectId;
let supervisorId: string;
const TODAY = "2026-12-07";

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Work");
  B = await seedTenant("Beta Work");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
  const supervisor = await makeUser({ companyId: A.companyId, role: "manager" });
  supervisorId = String(supervisor._id);
  await User.updateOne({ _id: supervisor._id }, { $set: { phone: "+352621000222" } });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  projectA = (await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-W-1", name: "Work site", status: "in_progress", supervisorId, budgetAmountExclTax: 12000 }))._id as mongoose.Types.ObjectId;
  await Project.updateOne({ _id: projectA }, { $set: { siteAddress: { street: "1 rue Haute", postalCode: "L-1234", city: "Luxembourg", country: "LU" } } });
  session.user = A.technician;
});

describe("GET /api/me/work", () => {
  it("returns only the caller's own work, with the supervisor, today's checklist, open tasks, absences and unread count", async () => {
    const mine = await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: TODAY, endDate: "2026-12-09", startTime: "07:30", departureTime: "06:45", instructions: "Bring the ladder" });
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.admin.id, createdBy: A.admin.id, startDate: TODAY, endDate: TODAY });
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-20", endDate: "2026-12-21" });
    await ProjectAssignment.create({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: new Date(`${TODAY}T00:00:00Z`), endDate: new Date(`${TODAY}T00:00:00Z`), deletedAt: new Date() });
    await makeProjectChecklist({ companyId: A.companyId, projectId: projectA, date: TODAY, items: [{ itemId: "a", category: "safety", label: "Helmets", required: true, confirmed: true }, { itemId: "b", category: "safety", label: "Gloves", required: true }, { itemId: "c", category: "other", label: "Coffee", required: false }] });
    await Task.create([
      { companyId: A.companyId, title: "Open task", status: "todo", assigneeId: A.technician.id, createdBy: A.admin.id, projectId: projectA },
      { companyId: A.companyId, title: "Done task", status: "done", assigneeId: A.technician.id, createdBy: A.admin.id },
      { companyId: A.companyId, title: "Someone else", status: "todo", assigneeId: A.admin.id, createdBy: A.admin.id },
    ]);
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "pending", startDate: "2027-02-01", endDate: "2027-02-02" });
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "rejected", startDate: "2026-12-08", endDate: "2026-12-08" });
    await makeAbsence({ companyId: A.companyId, userId: A.admin.id, status: "pending", startDate: "2027-02-01", endDate: "2027-02-02" });
    await Notification.create([
      { companyId: A.companyId, userId: A.technician.id, type: "assignment_created", title: "t", message: "m" },
      { companyId: A.companyId, userId: A.technician.id, type: "assignment_created", title: "t", message: "m", isRead: true },
      { companyId: A.companyId, userId: A.admin.id, type: "assignment_created", title: "t", message: "m" },
    ]);

    const response = await getWork(request(`/api/me/work?from=${TODAY}&to=2026-12-13&asOf=${TODAY}`));
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.assignments).toHaveLength(1);
    expect(json.assignments[0]).toMatchObject({
      _id: String(mine._id),
      startTime: "07:30",
      departureTime: "06:45",
      instructions: "Bring the ladder",
      project: { number: "PRJ-W-1", status: "in_progress", siteAddress: { label: "1 rue Haute, L-1234 Luxembourg" }, supervisor: { _id: supervisorId, phone: "+352621000222" } },
    });
    expect(json.checklists).toHaveLength(1);
    expect(json.checklists[0].progress).toEqual({ confirmed: 1, itemCount: 3, requiredMissing: 1 });
    expect(json.tasks.map((task: { title: string }) => task.title)).toEqual(["Open task"]);
    expect(json.tasks[0].projectNumber).toBe("PRJ-W-1");
    expect(json.absences.map((absence: { status: string }) => absence.status)).toEqual(["pending"]);
    expect(json.unreadNotifications).toBe(1);
    expect(JSON.stringify(json)).not.toMatch(/12000|budget/i);
  });

  it("/today narrows to today; another company's caller sees nothing of Alpha; construction off → empty lists", async () => {
    await makeAssignment({ companyId: A.companyId, projectId: projectA, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-08", endDate: "2026-12-08" });
    const today = await (await getToday(request(`/api/me/work/today?asOf=${TODAY}`))).json();
    expect(today).toMatchObject({ range: { from: TODAY, to: TODAY }, assignments: [] });
    const tomorrow = await (await getToday(request(`/api/me/work/today?asOf=2026-12-08`))).json();
    expect(tomorrow.assignments).toHaveLength(1);

    session.user = B.technician;
    const beta = await (await getWork(request(`/api/me/work?asOf=${TODAY}`))).json();
    expect(beta).toMatchObject({ construction: false, assignments: [], checklists: [], absences: [] });
  });

  it("401 without a session", async () => {
    session.user = null;
    expect((await getWork(request("/api/me/work"))).status).toBe(401);
    expect((await getToday(request("/api/me/work/today"))).status).toBe(401);
  });

  it("the assignment, task and notification queries use indexes", async () => {
    const userId = new mongoose.Types.ObjectId(A.technician.id);
    const day = new Date(`${TODAY}T00:00:00Z`);
    const assignments = await expectIndexUsed(ProjectAssignment, { companyId: A.companyId, userId, deletedAt: null, startDate: { $lte: day }, endDate: { $gte: day } });
    expect(assignments.indexes.join()).toContain("companyId_1_userId_1_startDate_1_endDate_1");
    const tasks = await expectIndexUsed(Task, { companyId: A.companyId, assigneeId: userId, deletedAt: null, status: { $in: ["todo", "in_progress", "blocked"] } });
    expect(tasks.indexes.join()).toContain("assigneeId");
    await expectIndexUsed(Notification, { companyId: A.companyId, userId, isRead: false });
  });
});

describe("siteAddressLabel", () => {
  it.each([
    [{ street: "1 rue Haute", postalCode: "L-1234", city: "Luxembourg" }, "1 rue Haute, L-1234 Luxembourg"],
    [{ city: "Esch" }, "Esch"],
    [{ street: "2 rue Basse" }, "2 rue Basse"],
    [null, ""],
  ])("%j → %s", (address, label) => expect(siteAddressLabel(address)).toBe(label));
});
