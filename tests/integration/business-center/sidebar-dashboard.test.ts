/**
 * M03/B7: GET /api/sidebar (Business Center entries + my open/overdue task badge, hidden when the feature is off or
 * the module is not viewable), GET /api/dashboard/today-tasks, GET /api/dashboard/upcoming, GET /api/clients/[id]/projects.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import RoleMatrix from "@/db/models/RoleMatrix";
import { GET as clientProjectsRoute } from "@/app/api/clients/[id]/projects/route";
import { GET as todayTasksRoute } from "@/app/api/dashboard/today-tasks/route";
import { GET as upcomingRoute } from "@/app/api/dashboard/upcoming/route";
import { GET as sidebarRoute } from "@/app/api/sidebar/route";
import { dayStartOffset } from "@/lib/tasks/dates";
import { makeCalendarEvent, makeClient, makeProject, makeTask, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let standard: SessionUser;
const ctx: Record<string, string> = {};
const HOUR = 60 * 60 * 1000;

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { items?: Array<Record<string, unknown>>; total?: number };
}

const noonIn = (days: number) => new Date(dayStartOffset(new Date(), days).getTime() + 12 * HOUR);

beforeAll(startMongo);
afterAll(stopMongo);

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Sidebar");
  B = await seedTenant("Beta Sidebar");
  const user = await makeUser({ companyId: A.companyId, role: "standard_user" });
  standard = { id: String(user._id), name: user.name as string, email: user.email as string, role: "standard_user", companyId: String(A.companyId) };
  const tech = A.technician.id;
  const base = { companyId: A.companyId, createdBy: A.admin.id };
  const overdue = await makeTask({ ...base, title: "Overdue", assigneeId: tech, dueDate: noonIn(-2) });
  const today = await makeTask({ ...base, title: "Today", status: "in_progress", assigneeId: tech, dueDate: noonIn(0) });
  await makeTask({ ...base, title: "Later", assigneeId: tech, dueDate: noonIn(3) });
  await makeTask({ ...base, title: "No date", assigneeId: tech });
  await makeTask({ ...base, title: "Done", status: "done", assigneeId: tech, dueDate: noonIn(-1) });
  await makeTask({ ...base, title: "Someone else", assigneeId: A.admin.id, dueDate: noonIn(-1) });
  await makeTask({ companyId: B.companyId, createdBy: B.admin.id, title: "Beta", assigneeId: B.technician.id, dueDate: noonIn(-1) });
  Object.assign(ctx, { overdue: String(overdue._id), today: String(today._id) });
  session.user = A.technician;
});

describe("GET /api/sidebar", () => {
  it("lists the four Business Center entries with my open / overdue task badge", async () => {
    const body = await json(await sidebarRoute());
    expect(body).toEqual({
      success: true,
      items: [
        { key: "projects", url: "/projects" },
        { key: "tasks", url: "/tasks", badge: { open: 4, overdue: 1 } },
        { key: "calendar", url: "/calendar" },
        { key: "documents", url: "/documents" },
      ],
    });
    session.user = A.admin;
    expect((await json(await sidebarRoute())).items![1]).toEqual({ key: "tasks", url: "/tasks", badge: { open: 1, overdue: 1 } });
  });

  it("hides every entry when businessCenter is off, and a module without view permission", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({
      companyId: A.companyId,
      role: "technician",
      moduleKey: "documents",
      permissions: { canView: false, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false },
      updatedBy: new mongoose.Types.ObjectId(A.admin.id),
    });
    expect((await json(await sidebarRoute())).items!.map((item) => item.key)).toEqual(["projects", "tasks", "calendar"]);

    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.businessCenter": false } });
    expect(await json(await sidebarRoute())).toEqual({ success: true, items: [] });
  });

  it("answers 401 without a session", async () => {
    session.user = null;
    expect((await sidebarRoute()).status).toBe(401);
  });
});

describe("GET /api/dashboard/today-tasks", () => {
  it("returns my open tasks due today or overdue, oldest first, without money", async () => {
    const body = await json(await todayTasksRoute());
    expect(body.items!.map((item) => item.title)).toEqual(["Overdue", "Today"]);
    expect(body.items![0]).toMatchObject({ _id: ctx.overdue, overdue: true });
    expect(body.items![1]).toMatchObject({ _id: ctx.today, overdue: false });
    expect(body.total).toBe(2);
  });

  it("answers 403 without tasks:view (external accountant)", async () => {
    const accountant = await makeUser({ companyId: A.companyId, role: "external_accountant" });
    session.user = { id: String(accountant._id), name: "Acc", email: accountant.email as string, role: "external_accountant", companyId: String(A.companyId) };
    expect((await todayTasksRoute()).status).toBe(403);
  });
});

describe("GET /api/dashboard/upcoming", () => {
  it("returns the next 7 days of my calendar (events + my tasks), sorted, past appointments of today left out", async () => {
    const tomorrow = dayStartOffset(new Date(), 1);
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, title: "Mine tomorrow", start: new Date(tomorrow.getTime() + 9 * HOUR), end: new Date(tomorrow.getTime() + 10 * HOUR), attendeeUserIds: [A.technician.id] });
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, title: "Not mine", start: new Date(tomorrow.getTime() + 11 * HOUR), end: new Date(tomorrow.getTime() + 12 * HOUR), attendeeUserIds: [A.admin.id] });
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, title: "Finished", start: new Date(Date.now() - 3 * HOUR), end: new Date(Date.now() - 2 * HOUR), attendeeUserIds: [A.technician.id] });
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, title: "Too far", start: noonIn(10), end: new Date(noonIn(10).getTime() + HOUR), attendeeUserIds: [A.technician.id] });

    const body = await json(await upcomingRoute());
    const titles = body.items!.map((item) => String(item.title));
    expect(titles.some((title) => title === "Mine tomorrow")).toBe(true);
    expect(titles.some((title) => title.includes("Later"))).toBe(true);
    expect(titles).not.toContain("Not mine");
    expect(titles).not.toContain("Finished");
    expect(titles).not.toContain("Too far");
    const starts = body.items!.map((item) => new Date(String(item.start)).getTime());
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(body.items!.length).toBeLessThanOrEqual(15);
  });
});

describe("GET /api/clients/[id]/projects", () => {
  it("lists the client's projects the caller can see; another company's client → 404", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Projects Client" });
    const other = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Other Client" });
    await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-C-1", teamUserIds: [standard.id], budgetAmountExclTax: 5000 });
    await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-C-2" });
    await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: other._id, number: "PRJ-C-3" });
    const betaClient = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta Client" });
    const id = String(client._id);

    session.user = A.admin;
    const all = await json(await clientProjectsRoute(request(`http://localhost/api/clients/${id}/projects`), params(id)));
    expect(all.items!.map((item) => item.number).sort()).toEqual(["PRJ-C-1", "PRJ-C-2"]);
    expect(JSON.stringify(all)).toContain("amountExclTax");

    session.user = standard;
    const mine = await json(await clientProjectsRoute(request(`http://localhost/api/clients/${id}/projects`), params(id)));
    expect(mine.items!.map((item) => item.number)).toEqual(["PRJ-C-1"]);
    expect(JSON.stringify(mine)).not.toContain("amountExclTax");

    const betaId = String(betaClient._id);
    expect((await clientProjectsRoute(request(`http://localhost/api/clients/${betaId}/projects`), params(betaId))).status).toBe(404);
    expect((await clientProjectsRoute(request("http://localhost/api/clients/x/projects"), params("not-an-id"))).status).toBe(404);
  });
});
