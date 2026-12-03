/**
 * M07/B3 (T2): progress through the REAL route handlers (session mocked) on a real replica set: entry + WorkItem caches
 * in one transaction (caches == last entry, status not_started → in_progress → done, corrections), percent / quantity
 * ("12,5") normalisation, overrun (company setting), BELOW_INVOICED, removed items 409, backdating rules, mediaIds of
 * this project only, field-staff project access (unassigned technician → 404), role matrix, batch all-or-nothing
 * (one invalid entry → nothing saved), history pagination, summary money only with projectFinancials:view, the
 * "progress_recorded" notification at most once per project per 30 minutes (atomic claim), audit, index usage.
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import CompanySettings from "@/db/models/CompanySettings";
import Notification from "@/db/models/Notification";
import ProgressEntry from "@/db/models/ProgressEntry";
import WorkItem from "@/db/models/WorkItem";
import { progressHistoryQuery, projectWorkItemsQuery } from "@/db/repository/progress";
import { addDays, businessToday } from "@/lib/calendar/view";
import { claimNotificationSlot } from "@/lib/notifications/throttle";
import { timelineQueries } from "@/lib/projects/timeline";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeAmendment, makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { allKeys, buildConstructionWorld, call, type ConstructionWorld } from "./b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as historyRoute, POST as recordRoute } from "@/app/api/projects/[id]/work-items/[workItemId]/progress/route";
import { POST as batchRoute } from "@/app/api/projects/[id]/progress/batch/route";
import { GET as summaryRoute } from "@/app/api/projects/[id]/progress/summary/route";
import { GET as timelineRoute } from "@/app/api/projects/[id]/timeline/route";

let W: ConstructionWorld;
const as = (user: SessionUser) => {
  session.user = user;
};
const oid = (id: string) => new mongoose.Types.ObjectId(id);
const DAY = 24 * 60 * 60 * 1000;
const MONEY = ["contractValue", "completedValue", "invoicedValue", "notInvoicedValue", "W", "CT", "unitPriceExcludingTax", "unitPriceExclTax", "contractAmountExcludingTax"];

function record(workItemId: string, body: Record<string, unknown>, projectId = W.projectA) {
  return call(recordRoute, `/api/projects/${projectId}/work-items/${workItemId}/progress`, "POST", body, { id: projectId, workItemId });
}
function batch(body: Record<string, unknown>, projectId = W.projectA) {
  return call(batchRoute, `/api/projects/${projectId}/progress/batch`, "POST", body, { id: projectId });
}
async function item(id: string) {
  return WorkItem.findOne({ _id: id }).lean<{ completedQuantity: number; completedPercent: number; lastProgressAt: Date | null; status: string; invoicedQuantity: number }>();
}
/** The cache must equal the last entry by (recordedAt, _id). */
async function expectCacheEqualsLastEntry(workItemId: string) {
  const [last] = await ProgressEntry.find({ workItemId: oid(workItemId) }).sort({ recordedAt: -1, _id: -1 }).limit(1).lean<Array<{ cumulativeQuantity: number; cumulativePercent: number; recordedAt: Date }>>();
  const row = await item(workItemId);
  expect({ q: row!.completedQuantity, p: row!.completedPercent, at: row!.lastProgressAt?.toISOString() }).toEqual({ q: last.cumulativeQuantity, p: last.cumulativePercent, at: last.recordedAt.toISOString() });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildConstructionWorld();
  session.user = W.manager;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("record progress", () => {
  it("percent then quantity ('12,5' comma), caches == last entry in the same write, status in_progress → done, correction back", async () => {
    as(W.technician);
    const first = await record(W.wi1, { mode: "percent", value: 40, note: "Zone A" });
    expect(first.status, first.text).toBe(201);
    expect(first.body.entry).toMatchObject({ mode: "percent", inputValue: 40, cumulativeQuantity: 40, cumulativePercent: 40, previousCumulativeQuantity: 0, isCorrection: false, overrun: false, note: "Zone A", recordedBy: { _id: W.technician.id } });
    expect(first.body.workItem).toMatchObject({ completedQuantity: 40, completedPercent: 40, status: "in_progress" });
    await expectCacheEqualsLastEntry(W.wi1);

    const second = await record(W.wi1, { mode: "quantity", value: "45,5" });
    expect(second.status, second.text).toBe(201);
    expect(second.body.entry).toMatchObject({ cumulativeQuantity: 45.5, cumulativePercent: 45.5, previousCumulativeQuantity: 40 });
    await expectCacheEqualsLastEntry(W.wi1);

    const done = await record(W.wi1, { mode: "percent", value: 100 });
    expect(done.body.workItem).toMatchObject({ completedQuantity: 100, completedPercent: 100, status: "done" });
    const correction = await record(W.wi1, { mode: "quantity", value: 90 });
    expect(correction.body.entry).toMatchObject({ isCorrection: true, previousCumulativeQuantity: 100, cumulativeQuantity: 90 });
    expect((await item(W.wi1))!.status).toBe("in_progress");
    const zero = await record(W.wi1, { mode: "percent", value: 0 });
    expect(zero.body.workItem.status).toBe("not_started");
    await expectCacheEqualsLastEntry(W.wi1);
    expect(await ProgressEntry.countDocuments({ workItemId: oid(W.wi1) })).toBe(5);
    expect(await AuditLog.countDocuments({ entityType: "progress", companyId: W.A.companyId })).toBe(5);
  });

  it("validation 400: mode, value, percent > 100, negative quantity, overrun without the setting; overrun allowed by the setting", async () => {
    expect((await record(W.wi1, { mode: "steps", value: 1 })).body.fieldErrors).toHaveProperty("mode");
    expect((await record(W.wi1, { mode: "percent", value: "abc" })).body.fieldErrors).toHaveProperty("value");
    const over = await record(W.wi1, { mode: "percent", value: 120 });
    expect(over.status).toBe(400);
    expect(over.body.message).toBe("__i18n__:progress.overrunNotAllowed");
    expect(over.body.fieldErrors).toHaveProperty("value");
    expect((await record(W.wi1, { mode: "percent", value: 1001 })).body.message).toBe("__i18n__:progress.percentOutOfRange");
    expect((await record(W.wi1, { mode: "quantity", value: -1 })).body.message).toBe("__i18n__:progress.quantityNegative");
    expect((await record(W.wi1, { mode: "quantity", value: 101 })).body.message).toBe("__i18n__:progress.overrunNotAllowed");
    expect(await ProgressEntry.countDocuments({})).toBe(0);

    await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "billing.allowProgressOverrun": true } }, { upsert: true });
    const allowed = await record(W.wi1, { mode: "quantity", value: 110 });
    expect(allowed.status, allowed.text).toBe(201);
    expect(allowed.body.entry).toMatchObject({ overrun: true, cumulativeQuantity: 110, cumulativePercent: 110 });
    expect(allowed.body.workItem.status).toBe("done");
  });

  it("409 below the invoiced quantity and on a removed item; 404 section / unknown / other project / other company", async () => {
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { invoicedQuantity: 40, completedQuantity: 40, completedPercent: 40 } });
    const below = await record(W.wi1, { mode: "percent", value: 30 });
    expect(below.status).toBe(409);
    expect(below.body).toMatchObject({ message: "__i18n__:progress.belowInvoiced", code: "BELOW_INVOICED", details: { invoicedQuantity: 40 } });
    expect((await record(W.wi1, { mode: "percent", value: 40 })).status).toBe(201);

    await WorkItem.updateOne({ _id: W.wi2 }, { $set: { status: "removed", contractQuantity: 0 } });
    const removed = await record(W.wi2, { mode: "quantity", value: 0 });
    expect(removed.status).toBe(409);
    expect(removed.body.message).toBe("__i18n__:progress.workItemRemoved");
    expect((await item(W.wi2))!.status).toBe("removed");

    for (const id of [W.section, new mongoose.Types.ObjectId().toHexString(), "nope", W.wiB]) {
      const response = await record(id, { mode: "percent", value: 10 });
      expect(response.status, id).toBe(404);
    }
    // An item of this company but another project.
    expect((await record(W.wi1, { mode: "percent", value: 10 }, W.otherProjectA)).status).toBe(404);
    // Company B's project → 404 (never revealed).
    expect((await record(W.wiB, { mode: "percent", value: 10 }, W.projectB)).status).toBe(404);
  });

  it("backdating: manager ≤ 30 days; > 30 days, future, non-manager and before the last entry → 400", async () => {
    const tenDaysAgo = addDays(businessToday(), -10);
    const backdated = await record(W.wi1, { mode: "percent", value: 10, recordedAt: tenDaysAgo });
    expect(backdated.status, backdated.text).toBe(201);
    expect(backdated.body.entry.recordedAt.slice(0, 10)).toBe(tenDaysAgo);
    expect((await record(W.wi1, { mode: "percent", value: 20, recordedAt: addDays(businessToday(), -31) })).body.message).toBe("__i18n__:progress.backdateNotAllowed");
    expect((await record(W.wi1, { mode: "percent", value: 20, recordedAt: addDays(businessToday(), 2) })).body.message).toBe("__i18n__:progress.validation.futureDate");
    expect((await record(W.wi1, { mode: "percent", value: 20, recordedAt: "2026-13-45" })).body.fieldErrors).toHaveProperty("recordedAt");
    // Before the latest entry of the item.
    expect((await record(W.wi1, { mode: "percent", value: 20, recordedAt: addDays(businessToday(), -12) })).body.message).toBe("__i18n__:progress.validation.beforeLastEntry");
    // Today as a day string = now.
    expect((await record(W.wi1, { mode: "percent", value: 20, recordedAt: businessToday() })).status).toBe(201);

    as(W.technician);
    const technician = await record(W.wi2, { mode: "percent", value: 20, recordedAt: addDays(businessToday(), -2) });
    expect(technician.status).toBe(400);
    expect(technician.body.message).toBe("__i18n__:progress.backdateNotAllowed");
    expect(technician.body.fieldErrors).toHaveProperty("recordedAt");
    expect((await record(W.wi2, { mode: "percent", value: 20, recordedAt: new Date(Date.now() - 60_000).toISOString() })).status).toBe(201);
  });

  it("mediaIds: this project's live media only (400 for another project's, a deleted one or another company's)", async () => {
    const own = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, uploadedBy: W.manager.id });
    const other = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.otherProjectA, uploadedBy: W.manager.id });
    const foreign = await makeProjectMedia({ companyId: W.B.companyId, projectId: W.projectB, uploadedBy: W.B.admin.id });
    for (const media of [other, foreign]) {
      const response = await record(W.wi1, { mode: "percent", value: 10, mediaIds: [String(media._id)] });
      expect(response.status).toBe(400);
      expect(response.body.message).toBe("__i18n__:progress.validation.invalidMedia");
      expect(response.body.fieldErrors).toHaveProperty("mediaIds");
    }
    const ok = await record(W.wi1, { mode: "percent", value: 10, mediaIds: [String(own._id), String(own._id)] });
    expect(ok.status).toBe(201);
    expect(ok.body.entry.mediaIds).toEqual([String(own._id)]);
  });

  it("access: unassigned technician 404; secretary / read_only 403 (view only); standard user on a non-member project 404", async () => {
    as(W.outsider);
    expect((await record(W.wi1, { mode: "percent", value: 10 })).status).toBe(404);
    expect((await call(summaryRoute, "/x", "GET", undefined, { id: W.projectA })).status).toBe(404);
    for (const user of [W.secretary, W.readOnly]) {
      as(user);
      expect((await record(W.wi1, { mode: "percent", value: 10 })).status).toBe(403);
      expect((await call(summaryRoute, "/x", "GET", undefined, { id: W.projectA })).status).toBe(200);
    }
    as(W.standard);
    expect((await record(W.wi1, { mode: "percent", value: 10 })).status).toBe(404);
    session.user = null;
    expect((await record(W.wi1, { mode: "percent", value: 10 })).status).toBe(401);
    expect(await ProgressEntry.countDocuments({})).toBe(0);
  });

  it("two concurrent entries on one item: both saved, chained (previous = the other's cumulative), cache == last entry", async () => {
    as(W.technician);
    // Barrier: both transactions have read the item before either writes (the loser conflicts, retries, re-reads).
    const original = ProgressEntry.insertMany.bind(ProgressEntry);
    let arrived = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const barrier = vi.spyOn(ProgressEntry, "insertMany").mockImplementation((async (...args: Parameters<typeof original>) => {
      arrived += 1;
      if (arrived === 2) release();
      if (arrived <= 2) await both;
      return original(...args);
    }) as never);
    let a: Awaited<ReturnType<typeof record>>;
    let b: Awaited<ReturnType<typeof record>>;
    try {
      [a, b] = await Promise.all([record(W.wi1, { mode: "percent", value: 30 }), record(W.wi1, { mode: "percent", value: 50 })]);
    } finally {
      barrier.mockRestore();
    }
    expect(arrived).toBeGreaterThanOrEqual(3);
    expect([a.status, b.status], `${a.text} ${b.text}`).toEqual([201, 201]);
    const entries = await ProgressEntry.find({ workItemId: oid(W.wi1) }).sort({ createdAt: 1, _id: 1 }).lean<Array<{ cumulativeQuantity: number; previousCumulativeQuantity: number }>>();
    expect(entries).toHaveLength(2);
    const previous = entries.map((entry) => entry.previousCumulativeQuantity).sort((x, y) => x - y);
    expect(previous[0]).toBe(0);
    expect([30, 50]).toContain(previous[1]);
    await expectCacheEqualsLastEntry(W.wi1);
  });
});

describe("batch", () => {
  it("all-or-nothing: one invalid entry → nothing saved, caches unchanged; then the valid batch saves every entry", async () => {
    await WorkItem.updateOne({ _id: W.wi3 }, { $set: { invoicedQuantity: 10, completedQuantity: 10, completedPercent: 28.17, lastProgressAt: null } });
    const invalid = await batch({ entries: [{ workItemId: W.wi1, mode: "percent", value: 50 }, { workItemId: W.wi2, mode: "quantity", value: 4 }, { workItemId: W.wi3, mode: "quantity", value: 5 }] });
    expect(invalid.status).toBe(409);
    expect(invalid.body).toMatchObject({ message: "__i18n__:progress.belowInvoiced", field: "entries.2.value" });
    expect(await ProgressEntry.countDocuments({})).toBe(0);
    expect(await item(W.wi1)).toMatchObject({ completedQuantity: 0, status: "not_started" });

    const overrun = await batch({ entries: [{ workItemId: W.wi1, mode: "percent", value: 50 }, { workItemId: W.wi2, mode: "quantity", value: 9 }] });
    expect(overrun.status).toBe(400);
    expect(overrun.body.fieldErrors).toHaveProperty("entries.1.value");
    const unknown = await batch({ entries: [{ workItemId: W.wi1, mode: "percent", value: 50 }, { workItemId: W.wiB, mode: "percent", value: 10 }] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.fieldErrors).toHaveProperty("entries.1.workItemId");
    expect(await ProgressEntry.countDocuments({})).toBe(0);

    as(W.technician);
    const ok = await batch({ entries: [{ workItemId: W.wi1, mode: "percent", value: 50 }, { workItemId: W.wi2, mode: "quantity", value: "4,5" }, { workItemId: W.wi3, mode: "quantity", value: 20 }], note: "Fin de journée" });
    expect(ok.status, ok.text).toBe(201);
    expect(ok.body.entries).toHaveLength(3);
    expect(ok.body.workItems.map((row: { completedQuantity: number }) => row.completedQuantity)).toEqual([50, 4.5, 20]);
    for (const id of [W.wi1, W.wi2, W.wi3]) await expectCacheEqualsLastEntry(id);
    expect(new Set(ok.body.entries.map((entry: { recordedAt: string }) => entry.recordedAt)).size).toBe(1);
  });

  it("400: empty, more than 300 entries, the same item twice", async () => {
    expect((await batch({ entries: [] })).body.fieldErrors).toHaveProperty("entries");
    const many = Array.from({ length: 301 }, () => ({ workItemId: W.wi1, mode: "percent", value: 1 }));
    const tooMany = await batch({ entries: many });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.message).toBe("__i18n__:progress.validation.tooManyEntries");
    const duplicate = await batch({ entries: [{ workItemId: W.wi1, mode: "percent", value: 1 }, { workItemId: W.wi1.toUpperCase(), mode: "percent", value: 2 }] });
    expect(duplicate.body.fieldErrors).toHaveProperty("entries.1.workItemId");
  });

  it("300 entries in one transaction", async () => {
    const ids: string[] = [];
    const docs = Array.from({ length: 299 }, (_, index) => ({
      companyId: W.A.companyId,
      projectId: oid(W.projectA),
      kind: "item",
      order: 10 + index,
      description: `Bulk ${index}`,
      contractQuantity: 10,
      originalContractQuantity: 10,
      unitPriceExcludingTax: 100,
      vatRate: 17,
      status: "not_started",
    }));
    const created = await WorkItem.insertMany(docs);
    ids.push(W.wi1, ...created.map((row) => String(row._id)));
    const response = await batch({ entries: ids.map((workItemId) => ({ workItemId, mode: "percent", value: 10 })) });
    expect(response.status, response.text.slice(0, 300)).toBe(201);
    expect(await ProgressEntry.countDocuments({ projectId: oid(W.projectA) })).toBe(300);
    expect(await WorkItem.countDocuments({ projectId: oid(W.projectA), completedPercent: 10 })).toBe(300);
  });
});

describe("history and summary", () => {
  it("history: newest first, paginated, recordedBy names; 404 unknown item", async () => {
    for (const value of [10, 20, 30]) expect((await record(W.wi1, { mode: "percent", value })).status).toBe(201);
    const page = await call(historyRoute, "/x?limit=2", "GET", undefined, { id: W.projectA, workItemId: W.wi1 });
    expect(page.status).toBe(200);
    expect(page.body.items.map((entry: { cumulativeQuantity: number }) => entry.cumulativeQuantity)).toEqual([30, 20]);
    expect(page.body.pagination).toMatchObject({ total: 3 });
    expect(page.body.items[0].recordedBy).toEqual({ _id: W.manager.id, name: W.manager.name });
    expect(page.body.workItem).toMatchObject({ completedQuantity: 30 });
    const second = await call(historyRoute, "/x?limit=2&page=2", "GET", undefined, { id: W.projectA, workItemId: W.wi1 });
    expect(second.body.items.map((entry: { cumulativeQuantity: number }) => entry.cumulativeQuantity)).toEqual([10]);
    expect((await call(historyRoute, "/x", "GET", undefined, { id: W.projectA, workItemId: W.wiB })).status).toBe(404);
    expect((await call(historyRoute, "/x?limit=0", "GET", undefined, { id: W.projectA, workItemId: W.wi1 })).status).toBe(400);
  });

  it("summary: per-item values (cents, §5) and totals W / CT incl. accepted amendments for the manager; no money key for the technician", async () => {
    await record(W.wi1, { mode: "percent", value: 40 });
    await record(W.wi2, { mode: "quantity", value: 2 });
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { invoicedQuantity: 30 } });
    await makeAmendment({ companyId: W.A.companyId, projectId: W.projectA, createdBy: W.manager.id, title: "Accepted", status: "accepted", totals: { netExclTax: 120000, vat: 20400, netInclTax: 140400 } });
    const manager = await call(summaryRoute, "/x", "GET", undefined, { id: W.projectA });
    expect(manager.status).toBe(200);
    const byId = new Map(manager.body.items.map((row: { _id: string }) => [row._id, row]));
    expect(byId.get(W.wi1)).toMatchObject({ number: "1.1", contractQuantity: 100, completedQuantity: 40, completedPercent: 40, invoicedQuantity: 30, contractValue: 1_000_000, completedValue: 400_000, invoicedValue: 300_000, notInvoicedValue: 100_000 });
    expect(byId.get(W.wi2)).toMatchObject({ completedValue: 24_000 });
    expect(byId.get(W.section)).toMatchObject({ kind: "section" });
    expect(byId.get(W.section)).not.toHaveProperty("contractValue");
    const C0 = 1_000_000 + 96_000 + Math.round(35.5 * 2250);
    expect(manager.body.totals).toEqual({ itemCount: 3, W: 424_000, CT: C0 + 120_000, percentComplete: Math.round((424_000 / (C0 + 120_000)) * 10000) / 100 });

    as(W.technician);
    const technician = await call(summaryRoute, "/x", "GET", undefined, { id: W.projectA });
    expect(technician.status).toBe(200);
    const keys = allKeys(technician.body);
    for (const key of MONEY) expect(keys.has(key), key).toBe(false);
    expect(technician.body.totals.percentComplete).toBe(manager.body.totals.percentComplete);
  });
});

describe("notifications", () => {
  it("progress_recorded: at most once per project per 30 minutes, to the supervisor + progress managers, never the actor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T09:00:00.000Z"));
    as(W.technician);
    await record(W.wi1, { mode: "percent", value: 10 });
    await record(W.wi2, { mode: "percent", value: 10 });
    await batch({ entries: [{ workItemId: W.wi3, mode: "percent", value: 10 }] });
    const first = await Notification.find({ type: "progress_recorded" }).lean<Array<{ userId: mongoose.Types.ObjectId; companyId: mongoose.Types.ObjectId }>>();
    expect(first.map((row) => String(row.userId)).sort()).toEqual([W.A.admin.id, W.manager.id].sort());
    expect(first.every((row) => String(row.companyId) === String(W.A.companyId))).toBe(true);

    vi.setSystemTime(new Date("2026-12-04T09:29:00.000Z"));
    await record(W.wi1, { mode: "percent", value: 20 });
    expect(await Notification.countDocuments({ type: "progress_recorded" })).toBe(2);
    vi.setSystemTime(new Date("2026-12-04T09:31:00.000Z"));
    await record(W.wi1, { mode: "percent", value: 30 });
    expect(await Notification.countDocuments({ type: "progress_recorded" })).toBe(4);
    // Another project has its own window.
    await WorkItem.updateOne({ _id: W.wi2 }, { $set: { projectId: oid(W.otherProjectA) } });
    as(W.manager);
    expect((await record(W.wi2, { mode: "percent", value: 30 }, W.otherProjectA)).status).toBe(201);
    expect(await Notification.countDocuments({ type: "progress_recorded" })).toBe(5);
  });

  it("the claim is atomic: 8 concurrent claims → exactly one wins", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => claimNotificationSlot({ companyId: W.A.companyId, key: "progress_recorded:x", windowMs: 30 * 60 * 1000 })));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await claimNotificationSlot({ companyId: W.B.companyId, key: "progress_recorded:x", windowMs: 30 * 60 * 1000 })).toBe(true);
  });
});

describe("timeline and indexes", () => {
  it("progress entries appear on the project timeline (progress:view), without money", async () => {
    await record(W.wi1, { mode: "percent", value: 25 });
    const response = await call(timelineRoute, "/x?limit=50", "GET", undefined, { id: W.projectA });
    expect(response.status).toBe(200);
    const progress = response.body.items.filter((entry: { type: string }) => entry.type === "progress");
    expect(progress).toHaveLength(1);
    expect(progress[0]).toMatchObject({ summary: "__i18n__:progress.timeline.recorded", refs: { workItemId: W.wi1, number: "1.1", cumulativePercent: 25 } });
  });

  it("hot queries are index-served (history, summary work items, timeline source)", async () => {
    await record(W.wi1, { mode: "percent", value: 25 });
    const history = progressHistoryQuery(W.A.companyId, oid(W.wi1));
    const used = await expectIndexUsed(ProgressEntry, history.filter, { ...history.sort });
    expect(used.stages).not.toContain("SORT");
    const items = projectWorkItemsQuery(W.A.companyId, oid(W.projectA));
    expect((await expectIndexUsed(WorkItem, items.filter, { ...items.sort })).stages).not.toContain("SORT");
    const timeline = timelineQueries(W.A.companyId, oid(W.projectA), { at: new Date(Date.now() + DAY), id: new mongoose.Types.ObjectId() }).progress;
    const explained = (await ProgressEntry.find(timeline.filter).sort(timeline.sort).hint(timeline.hint).limit(31).explain("executionStats")) as unknown as { queryPlanner: { winningPlan: unknown } };
    const plan = JSON.stringify(explained.queryPlanner.winningPlan);
    expect(plan).toContain("companyId_1_projectId_1_recordedAt_-1__id_-1");
    expect(plan).not.toContain('"SORT"');
    expect(plan).not.toContain("COLLSCAN");
  });
});
