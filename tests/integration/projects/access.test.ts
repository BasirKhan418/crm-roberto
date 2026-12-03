/**
 * M06/B1.4: assertProjectAccess / accessibleProjectIds against a real Mongo. Field staff (technician,
 * standard_user) reach only projects where they are supervisor, team member or assigned (assignment ending at most
 * 7 days ago, not deleted); managers / administrators / secretaries / read-only users reach every project of their
 * company; another company's project, a deleted project and malformed ids are 404.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Project from "@/db/models/Project";
import { addDays, businessToday } from "@/lib/calendar/view";
import { accessibleProjectIds, assertProjectAccess, FIELD_ACCESS_GRACE_DAYS } from "@/lib/projects/access";
import { makeAssignment, makeClient, makeCompany, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type Ctx = {
  alpha: mongoose.Types.ObjectId;
  beta: mongoose.Types.ObjectId;
  manager: string;
  technician: string;
  standard: string;
  secretary: string;
  readOnly: string;
  admin: string;
  assigned: string;
  team: string;
  supervised: string;
  other: string;
  betaProject: string;
};
let ctx: Ctx;
const NOW = new Date("2026-12-02T10:00:00.000Z");
const today = businessToday(NOW);

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  const alpha = await makeCompany({ name: "Alpha" });
  const beta = await makeCompany({ name: "Beta" });
  const user = async (companyId: mongoose.Types.ObjectId, role: Parameters<typeof makeUser>[0]["role"]) => String((await makeUser({ companyId, role }))._id);
  const [admin, manager, technician, standard, secretary, readOnly, betaManager] = await Promise.all([
    user(alpha._id, "administrator"),
    user(alpha._id, "manager"),
    user(alpha._id, "technician"),
    user(alpha._id, "standard_user"),
    user(alpha._id, "secretary"),
    user(alpha._id, "read_only"),
    user(beta._id, "manager"),
  ]);
  const client = await makeClient({ companyId: alpha._id, userId: manager });
  const betaClient = await makeClient({ companyId: beta._id, userId: betaManager });
  const project = (number: string, extra: Partial<Parameters<typeof makeProject>[0]> = {}) =>
    makeProject({ companyId: alpha._id, createdBy: manager, clientId: client._id, number, ...extra }).then((row) => String(row._id));
  const assigned = await project("PRJ-1");
  const team = await project("PRJ-2", { teamUserIds: [technician] });
  const supervised = await project("PRJ-3", { supervisorId: standard });
  const other = await project("PRJ-4");
  const betaProject = String((await makeProject({ companyId: beta._id, createdBy: betaManager, clientId: betaClient._id, number: "PRJ-1" }))._id);
  await makeAssignment({ companyId: alpha._id, projectId: assigned, userId: technician, createdBy: manager, startDate: today, endDate: addDays(today, 3) });
  ctx = { alpha: alpha._id, beta: beta._id, admin, manager, technician, standard, secretary, readOnly, assigned, team, supervised, other, betaProject };
});

const access = (userId: string, role: string, projectId: unknown, companyId: unknown = ctx.alpha) =>
  assertProjectAccess({ companyId: companyId as mongoose.Types.ObjectId, projectId, userId, role, now: NOW });

describe("assertProjectAccess", () => {
  it.each(["administrator", "manager", "secretary", "read_only", "super_admin"])("%s reaches any project of the company (not restricted)", async (role) => {
    for (const projectId of [ctx.assigned, ctx.team, ctx.supervised, ctx.other]) {
      const result = await access(ctx.manager, role, projectId);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.restricted).toBe(false);
    }
  });

  it("a technician reaches the project they are assigned to (restricted) and the project whose team they are in", async () => {
    const assigned = await access(ctx.technician, "technician", ctx.assigned);
    expect(assigned).toMatchObject({ ok: true, restricted: true });
    if (assigned.ok) expect(String(assigned.project._id)).toBe(ctx.assigned);
    expect((await access(ctx.technician, "technician", ctx.team)).ok).toBe(true);
  });

  it("a technician who is not assigned gets 404 (projects.notFound)", async () => {
    const result = await access(ctx.technician, "technician", ctx.other);
    expect(result).toEqual({ ok: false, status: 404, message: "__i18n__:projects.notFound" });
  });

  it("a standard user reaches the project they supervise, not another one", async () => {
    expect((await access(ctx.standard, "standard_user", ctx.supervised)).ok).toBe(true);
    expect((await access(ctx.standard, "standard_user", ctx.other)).ok).toBe(false);
  });

  it("an assignment that ended within the grace period still gives access; older or deleted ones do not", async () => {
    const ended = await makeAssignment({
      companyId: ctx.alpha,
      projectId: ctx.other,
      userId: ctx.standard,
      createdBy: ctx.manager,
      startDate: addDays(today, -20),
      endDate: addDays(today, -FIELD_ACCESS_GRACE_DAYS),
    });
    expect((await access(ctx.standard, "standard_user", ctx.other)).ok).toBe(true);
    await mongoose.model("ProjectAssignment").updateOne({ _id: ended._id }, { $set: { endDate: new Date(`${addDays(today, -FIELD_ACCESS_GRACE_DAYS - 1)}T00:00:00.000Z`) } });
    expect((await access(ctx.standard, "standard_user", ctx.other)).ok).toBe(false);
    await mongoose.model("ProjectAssignment").updateOne({ _id: ended._id }, { $set: { endDate: new Date(`${today}T00:00:00.000Z`), deletedAt: new Date() } });
    expect((await access(ctx.standard, "standard_user", ctx.other)).ok).toBe(false);
  });

  it("an upcoming assignment gives access (before-photos)", async () => {
    await makeAssignment({ companyId: ctx.alpha, projectId: ctx.other, userId: ctx.standard, createdBy: ctx.manager, startDate: addDays(today, 30), endDate: addDays(today, 31) });
    expect((await access(ctx.standard, "standard_user", ctx.other)).ok).toBe(true);
  });

  it("another company's project is 404, even for an administrator", async () => {
    expect((await access(ctx.admin, "administrator", ctx.betaProject)).ok).toBe(false);
  });

  it("an Alpha assignment never opens a Beta project with the same id space", async () => {
    expect((await access(ctx.technician, "technician", ctx.assigned, ctx.beta)).ok).toBe(false);
  });

  it("a soft-deleted project is 404", async () => {
    await Project.updateOne({ _id: ctx.assigned }, { $set: { deletedAt: new Date() } });
    expect((await access(ctx.admin, "administrator", ctx.assigned)).ok).toBe(false);
    expect((await access(ctx.technician, "technician", ctx.assigned)).ok).toBe(false);
  });

  it.each([null, undefined, "", "not-an-id", "zzzzzzzzzzzzzzzzzzzzzzzz", { $ne: null }, 42])("a malformed project id %j is 404", async (projectId) => {
    expect((await access(ctx.admin, "administrator", projectId)).ok).toBe(false);
  });
});

describe("accessibleProjectIds", () => {
  it("is null (no restriction) for managers", async () => {
    expect(await accessibleProjectIds({ companyId: ctx.alpha, userId: ctx.manager, role: "manager", now: NOW })).toBeNull();
  });

  it("lists exactly the technician's assigned and team projects", async () => {
    const ids = await accessibleProjectIds({ companyId: ctx.alpha, userId: ctx.technician, role: "technician", now: NOW });
    expect((ids ?? []).map(String).sort()).toEqual([ctx.assigned, ctx.team].sort());
  });

  it("excludes deleted projects and never returns another company's project", async () => {
    await Project.updateOne({ _id: ctx.team }, { $set: { deletedAt: new Date() } });
    const ids = await accessibleProjectIds({ companyId: ctx.alpha, userId: ctx.technician, role: "technician", now: NOW });
    expect((ids ?? []).map(String)).toEqual([ctx.assigned]);
    expect(await accessibleProjectIds({ companyId: ctx.beta, userId: ctx.technician, role: "technician", now: NOW })).toEqual([]);
  });
});
