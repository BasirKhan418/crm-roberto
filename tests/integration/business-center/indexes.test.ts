/**
 * M03/T2: the Business Center hot queries not covered elsewhere use their {companyId,…} indexes (no COLLSCAN):
 * projects by status (list default sort), decisions of a project, share links of a resource, time entries by
 * project and by user. Tasks, calendar, documents and time-entry routes assert theirs in their own files.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import DecisionLog from "@/db/models/DecisionLog";
import Project from "@/db/models/Project";
import ShareLink from "@/db/models/ShareLink";
import TimeEntry from "@/db/models/TimeEntry";
import { makeClient, makeCompany, makeDecision, makeProject, makeShareLink, makeTimeEntry, makeUser } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const STATUSES = ["draft", "planned", "in_progress", "completed"] as const;
let companyId: mongoose.Types.ObjectId;
let userId: mongoose.Types.ObjectId;
let projectId: mongoose.Types.ObjectId;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await Promise.all([Project.init(), DecisionLog.init(), ShareLink.init(), TimeEntry.init()]);
  for (const name of ["BC Index A", "BC Index B"]) {
    const company = await makeCompany({ name });
    const user = await makeUser({ companyId: company._id, role: "administrator" });
    const client = await makeClient({ userId: user._id, companyId: company._id });
    for (let i = 1; i <= 40; i += 1) {
      const project = await makeProject({ companyId: company._id, createdBy: user._id, clientId: client._id, number: `PRJ-2026-${String(i).padStart(3, "0")}`, status: STATUSES[i % STATUSES.length] });
      await makeDecision({ companyId: company._id, projectId: project._id, createdBy: user._id });
      await makeShareLink({ companyId: company._id, createdBy: user._id, resourceType: "quote_pdf", resourceId: project._id, token: `idx-${name}-${i}-`.padEnd(43, "x"), expiresAt: new Date(Date.now() + 86_400_000) });
      await makeTimeEntry({ companyId: company._id, projectId: project._id, userId: user._id, createdBy: user._id, date: "2026-11-30", hours: 1 });
      if (!projectId) projectId = project._id as mongoose.Types.ObjectId;
    }
    if (!companyId) {
      companyId = company._id as mongoose.Types.ObjectId;
      userId = user._id as mongoose.Types.ObjectId;
    }
  }
}, 180_000);

afterAll(async () => {
  await stopMongo();
});

describe("M03/T2 Business Center index usage", () => {
  it("projects by status (list default sort updatedAt desc)", async () => {
    const { indexes } = await expectIndexUsed(Project, { companyId, deletedAt: null, status: { $in: ["planned", "in_progress"] } }, { updatedAt: -1 });
    expect(indexes.join(",")).toMatch(/companyId/);
  });

  it("decisions of a project, newest first", async () => {
    await expectIndexUsed(DecisionLog, { companyId, projectId, deletedAt: null }, { decidedAt: -1 });
  });

  it("share links of a resource", async () => {
    await expectIndexUsed(ShareLink, { companyId, resourceType: "quote_pdf", resourceId: projectId });
  });

  it("time entries by project and by user, newest day first", async () => {
    await expectIndexUsed(TimeEntry, { companyId, projectId, deletedAt: null }, { date: -1 });
    await expectIndexUsed(TimeEntry, { companyId, userId, deletedAt: null }, { date: -1 });
  });
});
