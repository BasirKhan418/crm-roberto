/**
 * M05/T2: expectIndexUsed for the M05 hot queries not yet asserted elsewhere (planning-api.test.ts covers the planning
 * window queries, reminders.test.ts the queue with {sendAt: 1}, rescheduling and rule lookups, push.test.ts the
 * {companyId, userId} subscriptions, me-work.test.ts the self routes). Here, with the filters AND sorts the code really
 * sends: the dispatcher claim (sort {sendAt: 1, _id: 1}) and stale recovery, the scheduler's approved-absence lookup,
 * the checklist pass, assignment list / warnings / conflicts, absence lists (mine, team, status, range) and overlap
 * check, project / day checklists, and the dispatcher's checklist-completed re-validation.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import PushSubscription from "@/db/models/PushSubscription";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import { runConstructionReminders } from "@/lib/reminders/dispatcher";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const oid = () => new mongoose.Types.ObjectId();
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const companyId = oid();
const userIds = Array.from({ length: 20 }, oid);
const projectIds = Array.from({ length: 30 }, oid);

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await Promise.all([ProjectAssignment.init(), AbsenceRequest.init(), ProjectChecklist.init(), ScheduledNotification.init(), PushSubscription.init()]);
  const other = oid();
  await ProjectAssignment.insertMany(
    Array.from({ length: 600 }, (_, index) => ({
      companyId: index % 5 === 0 ? other : companyId,
      projectId: projectIds[index % projectIds.length],
      userId: userIds[index % userIds.length],
      startDate: new Date(Date.UTC(2026, 10, 1 + (index % 60))),
      endDate: new Date(Date.UTC(2026, 10, 3 + (index % 60))),
      startTime: index % 2 ? "07:30" : null,
      createdBy: userIds[0],
      deletedAt: index % 17 === 0 ? new Date() : null,
    }))
  );
  await AbsenceRequest.insertMany(
    Array.from({ length: 400 }, (_, index) => ({
      companyId: index % 5 === 0 ? other : companyId,
      userId: userIds[index % userIds.length],
      type: "holiday",
      status: ["pending", "approved", "rejected", "cancelled"][index % 4],
      startDate: new Date(Date.UTC(2026, 0, 1 + index)),
      endDate: new Date(Date.UTC(2026, 0, 2 + index)),
      createdBy: userIds[index % userIds.length],
    }))
  );
  await ProjectChecklist.insertMany(
    Array.from({ length: 300 }, (_, index) => ({
      companyId: index % 5 === 0 ? other : companyId,
      projectId: projectIds[index % projectIds.length],
      date: new Date(Date.UTC(2026, 10, 1 + Math.floor(index / projectIds.length))),
      title: "Préparation chantier",
      status: index % 3 ? "open" : "completed",
      items: [],
    }))
  );
  await ScheduledNotification.insertMany(
    Array.from({ length: 600 }, (_, index) => ({
      companyId,
      userId: userIds[index % userIds.length],
      channel: "push",
      status: ["pending", "sent", "sending", "cancelled", "failed"][index % 5],
      sendAt: new Date(Date.UTC(2026, 11, 7, 4, index % 60)),
      claimedAt: index % 5 === 2 ? new Date(Date.UTC(2026, 11, 7, 3)) : null,
      dedupeKey: `t2:${index}`,
      payload: { title: "T", body: "B", url: "/field" },
    }))
  );
}, 120_000);
afterAll(stopMongo);

describe("scheduled notifications (dispatcher)", () => {
  it("the dispatcher's real atomic claim (filter + sort captured from a run) is served by {status, sendAt} without a SORT", async () => {
    const spy = vi.spyOn(ScheduledNotification, "findOneAndUpdate");
    // Nothing is due on 1 Jan: the run only issues its first (empty) claim and changes no row.
    const totals = await runConstructionReminders({ now: new Date("2026-01-01T00:00:00.000Z") });
    expect(totals).toMatchObject({ claimed: 0, recovered: 0 });
    expect(spy).toHaveBeenCalled();
    const [filter, , options] = spy.mock.calls[0] as unknown as [Record<string, unknown>, unknown, { sort: Record<string, 1 | -1> }];
    spy.mockRestore();
    expect(filter).toMatchObject({ status: "pending" });
    // Same filter shape on a horizon where rows are due.
    const plan = await expectIndexUsed(ScheduledNotification, { ...filter, sendAt: { $lte: new Date("2026-12-07T04:30:30.000Z") } }, options.sort, 1);
    expect(plan.indexes).toContain("status_1_sendAt_1");
    // A blocking SORT here would FETCH every due row on each of the up to 500 claims of a run.
    expect(plan.stages).not.toContain("SORT");
  });

  it("a {sendAt, _id} tie-break would need a blocking SORT (why the dispatcher sorts on sendAt only)", async () => {
    const plan = await expectIndexUsed(ScheduledNotification, { status: "pending", sendAt: { $lte: new Date("2026-12-07T04:30:30.000Z") } }, { sendAt: 1, _id: 1 }, 1);
    expect(plan.stages).toContain("SORT");
  });

  it("the stale 'sending' recovery {status: sending, claimedAt < cutoff} uses an index on status", async () => {
    const plan = await expectIndexUsed(ScheduledNotification, { status: "sending", claimedAt: { $lt: new Date("2026-12-07T04:20:00.000Z") } });
    expect(plan.indexes.some((name) => name === "status_1_sendAt_1" || name === "status_1")).toBe(true);
  });

  it("the delivery update by {_id, status: sending} uses the _id index", async () => {
    const row = await ScheduledNotification.findOne({ status: "sending" }).select("_id").lean<{ _id: mongoose.Types.ObjectId }>();
    const plan = await expectIndexUsed(ScheduledNotification, { _id: row!._id, status: "sending" });
    expect(plan.indexes).toContain("_id_");
  });
});

describe("assignments", () => {
  it("a project's list (range, live) sorted by start uses {companyId, projectId, startDate}", async () => {
    const plan = await expectIndexUsed(
      ProjectAssignment,
      { companyId, projectId: projectIds[1], deletedAt: null, startDate: { $lte: day("2026-12-31") }, endDate: { $gte: day("2026-12-01") } },
      { startDate: 1, _id: 1 },
      1000
    );
    expect(plan.indexes).toContain("companyId_1_projectId_1_startDate_1");
  });

  it("double-booking warnings {companyId, userId, overlap, other project} use {companyId, userId, startDate, endDate}", async () => {
    const plan = await expectIndexUsed(
      ProjectAssignment,
      { companyId, userId: userIds[2], startDate: { $lte: day("2026-11-20") }, endDate: { $gte: day("2026-11-10") }, deletedAt: null, projectId: { $ne: projectIds[2] }, _id: { $ne: oid() } },
      {},
      50
    );
    expect(plan.indexes).toContain("companyId_1_userId_1_startDate_1_endDate_1");
  });

  it("absence conflicts (sorted by start) and the self list use {companyId, userId, startDate, endDate}", async () => {
    const filter = { companyId, userId: userIds[3], startDate: { $lte: day("2026-11-30") }, endDate: { $gte: day("2026-11-01") }, deletedAt: null };
    expect((await expectIndexUsed(ProjectAssignment, filter, { startDate: 1 }, 100)).indexes).toContain("companyId_1_userId_1_startDate_1_endDate_1");
    // The index order serves the sort: no blocking SORT stage.
    expect((await expectIndexUsed(ProjectAssignment, filter, { startDate: 1 }, 100)).stages).not.toContain("SORT");
  });

  it("the checklist pass (company, live, window, with a start time) uses a companyId index", async () => {
    const plan = await expectIndexUsed(ProjectAssignment, { companyId, deletedAt: null, startDate: { $lte: day("2026-12-09") }, endDate: { $gte: day("2026-12-07") }, startTime: { $ne: null } }, {}, 1000);
    expect(plan.indexes.some((name) => name.startsWith("companyId_1"))).toBe(true);
  });

  it("checklist rights (assigned to the project that day) use an index", async () => {
    await expectIndexUsed(ProjectAssignment, { companyId, userId: userIds[4], projectId: projectIds[4], startDate: { $lte: day("2026-11-10") }, endDate: { $gte: day("2026-11-10") }, deletedAt: null });
  });
});

describe("absences", () => {
  it.each([
    ["mine", () => ({ companyId, userId: userIds[5] }), "companyId_1_userId_1_startDate_1"],
    ["team by person", () => ({ companyId, userId: userIds[6], status: "pending" }), "companyId_1_userId_1_startDate_1"],
    ["team by status", () => ({ companyId, status: "pending" }), "companyId_1_status_1_startDate_1"],
    ["team by status and range", () => ({ companyId, status: "approved", startDate: { $lte: day("2026-06-30") }, endDate: { $gte: day("2026-06-01") } }), "companyId_1_status_1_startDate_1"],
  ])("list %s uses %s", async (_label, filter, index) => {
    const plan = await expectIndexUsed(AbsenceRequest, filter());
    expect(plan.indexes).toContain(index);
  });

  it("the whole team list (company only) still uses a companyId index", async () => {
    const plan = await expectIndexUsed(AbsenceRequest, { companyId });
    expect(plan.indexes.some((name) => name.startsWith("companyId_1"))).toBe(true);
  });

  it("the team list aggregation ($match first) does not scan the collection", async () => {
    const explained = (await AbsenceRequest.aggregate([
      { $match: { companyId, status: "pending" } },
      { $addFields: { pendingFirst: { $cond: [{ $eq: ["$status", "pending"] }, 0, 1] } } },
      { $sort: { pendingFirst: 1, startDate: -1, _id: -1 } },
      { $limit: 20 },
    ]).explain("executionStats")) as unknown;
    const text = JSON.stringify(explained);
    expect(text).toContain("IXSCAN");
    expect(text).not.toContain("COLLSCAN");
  });

  it("the overlap check and the scheduler's approved-absence lookup use {companyId, userId, startDate}", async () => {
    const overlap = await expectIndexUsed(AbsenceRequest, { companyId, userId: userIds[7], status: { $in: ["pending", "approved"] }, startDate: { $lte: day("2026-03-10") }, endDate: { $gte: day("2026-03-01") } });
    expect(overlap.indexes.some((name) => name.startsWith("companyId_1"))).toBe(true);
    const approved = await expectIndexUsed(AbsenceRequest, { companyId, userId: userIds[8], status: "approved", startDate: { $lte: day("2026-03-10") }, endDate: { $gte: day("2026-03-10") } });
    expect(approved.indexes.some((name) => name.startsWith("companyId_1"))).toBe(true);
  });
});

describe("checklists", () => {
  it("a project's checklists (newest first) use the unique {companyId, projectId, date} index without a SORT", async () => {
    const plan = await expectIndexUsed(ProjectChecklist, { companyId, projectId: projectIds[9] }, { date: -1 }, 100);
    expect(plan.indexes).toContain("project_checklist_company_project_day");
    expect(plan.stages).not.toContain("SORT");
  });

  it("the dispatcher's checklists of sites × days and the completed re-validation use the unique index", async () => {
    const days = [day("2026-11-01"), day("2026-11-02"), day("2026-11-03")];
    expect((await expectIndexUsed(ProjectChecklist, { companyId, projectId: { $in: projectIds.slice(0, 5) }, date: { $in: days } })).indexes).toContain("project_checklist_company_project_day");
    expect((await expectIndexUsed(ProjectChecklist, { companyId, projectId: projectIds[1], date: day("2026-11-02"), status: "completed" })).indexes).toContain("project_checklist_company_project_day");
  });

  it("checklists of a day by status use {companyId, date, status}", async () => {
    const plan = await expectIndexUsed(ProjectChecklist, { companyId, date: day("2026-11-02"), status: "open" });
    expect(plan.indexes.some((name) => name === "companyId_1_date_1_status_1" || name === "project_checklist_company_project_day")).toBe(true);
  });
});

describe("push subscriptions", () => {
  it("the fan-out {companyId, userId ∈ recipients, disabledAt: null} uses {companyId, userId}", async () => {
    await PushSubscription.insertMany(
      userIds.map((userId, index) => ({ companyId, userId, endpoint: `https://fcm.googleapis.com/fcm/send/t2-${index}`, keys: { p256dh: "p".repeat(80), auth: "a".repeat(22) } }))
    );
    const plan = await expectIndexUsed(PushSubscription, { companyId, userId: { $in: userIds.slice(0, 5) }, disabledAt: null });
    expect(plan.indexes.some((name) => name === "companyId_1_userId_1" || name === "userId_1")).toBe(true);
    expect((await expectIndexUsed(PushSubscription, { endpoint: "https://fcm.googleapis.com/fcm/send/t2-1" })).indexes).toContain("push_subscription_endpoint_user");
  });
});
