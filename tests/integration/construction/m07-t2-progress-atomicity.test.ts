/**
 * M07/T2: progress transactions under failure and concurrency (the B3 tests prove all-or-nothing for entries that
 * fail VALIDATION before any write; these prove the transaction itself):
 *   - a failure injected AFTER the ProgressEntry insert (the WorkItem cache write throws) rolls the whole batch back:
 *     no entry, caches unchanged, no audit row, no notification; the same batch then succeeds;
 *   - an amendment removing the item commits between the transaction's read and its cache write → the transaction
 *     retries on fresh data and answers 409 progress.workItemRemoved; no entry is left on the removed item;
 *   - a technician's correction commits while "issue progress" is between its compute and its write → the issue
 *     retries and bills the corrected quantity, never more than what is completed (invoicedQuantity ≤ completed).
 * Real route handlers (session mocked), in-memory replica set, company of its own.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Invoice from "@/db/models/Invoice";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import ProgressEntry from "@/db/models/ProgressEntry";
import WorkItem from "@/db/models/WorkItem";
import { issueProjectInvoice, type BillingProject } from "@/db/repository/project-billing";
import { makeWorkItem } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, type BillingWorld, type SessionUser } from "./b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as batchRoute } from "@/app/api/projects/[id]/progress/batch/route";
import { POST as progressRoute } from "@/app/api/projects/[id]/work-items/[workItemId]/progress/route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
type Handler = (req: never, ctx: never) => Promise<Response>;

const NOW = new Date("2026-12-04T10:00:00Z");
let W: BillingWorld;
let wi2: string;
let wi3: string;

async function call(handler: Handler, url: string, body: unknown, params: Record<string, string>) {
  const request = new NextRequest(new URL(url, "http://localhost"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const response = await handler(request as never, { params: Promise.resolve(params) } as never);
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as Loose) : null, text };
}

const pid = () => String(W.projectId);
const batch = (entries: Array<Record<string, unknown>>) => call(batchRoute, `/api/projects/${pid()}/progress/batch`, { entries }, { id: pid() });
const record = (workItemId: string, body: Record<string, unknown>) => call(progressRoute, `/api/projects/${pid()}/work-items/${workItemId}/progress`, body, { id: pid(), workItemId });
const caches = async () =>
  (await WorkItem.find({ projectId: W.projectId }).sort({ order: 1 }).lean<Loose[]>()).map((row) => [row.number, row.status, row.completedQuantity, row.completedPercent, row.lastProgressAt ?? null]);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
});
beforeEach(async () => {
  await clearDb();
  await Promise.all([ProgressEntry.init(), WorkItem.init(), Invoice.init()]);
  W = await buildBillingWorld();
  await Project.updateOne({ _id: W.projectId }, { $set: { teamUserIds: [new mongoose.Types.ObjectId(W.technician.id)] } });
  wi2 = String((await makeWorkItem({ companyId: W.companyId, projectId: W.projectId, order: 2, number: "1.2", description: "Menuiseries", unit: "u", contractQuantity: 8, unitPriceExcludingTax: 12000, vatRate: 8 }))._id);
  wi3 = String((await makeWorkItem({ companyId: W.companyId, projectId: W.projectId, order: 3, number: "1.3", description: "Peinture", unit: "m²", contractQuantity: 35.5, unitPriceExcludingTax: 2250, vatRate: 3 }))._id);
  session.user = W.technician;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("batch atomicity at the transaction level", () => {
  it("the cache write fails after the entries were inserted → 500, nothing persisted, no audit / notification; the retry saves all", async () => {
    const before = await caches();
    const bulkWrite = vi.spyOn(WorkItem, "bulkWrite").mockRejectedValueOnce(new Error("injected cache-write failure"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = await batch([
      { workItemId: String(W.wi1), mode: "percent", value: 40 },
      { workItemId: wi2, mode: "quantity", value: 3 },
      { workItemId: wi3, mode: "quantity", value: "10,5" },
    ]);
    expect(failed.status).toBe(500);
    expect(bulkWrite).toHaveBeenCalledTimes(1);
    // ProgressEntry.insertMany ran in the session before the failure: the abort removed every entry.
    expect(await ProgressEntry.countDocuments({ companyId: W.companyId })).toBe(0);
    expect(await caches()).toEqual(before);
    expect(await AuditLog.countDocuments({ entityType: "progress" })).toBe(0);
    expect(await Notification.countDocuments({ type: "progress_recorded" })).toBe(0);
    errors.mockRestore();

    const saved = await batch([
      { workItemId: String(W.wi1), mode: "percent", value: 40 },
      { workItemId: wi2, mode: "quantity", value: 3 },
      { workItemId: wi3, mode: "quantity", value: "10,5" },
    ]);
    expect(saved.status, saved.text).toBe(201);
    expect(await ProgressEntry.countDocuments({ companyId: W.companyId })).toBe(3);
    expect((await caches()).map((row) => row.slice(0, 3))).toEqual([
      ["1.1", "in_progress", 40],
      ["1.2", "in_progress", 3],
      ["1.3", "in_progress", 10.5],
    ]);
    expect(await AuditLog.countDocuments({ entityType: "progress" })).toBe(3);
  });

  it("the single-entry route is atomic too: a failed cache write leaves no entry", async () => {
    vi.spyOn(WorkItem, "bulkWrite").mockRejectedValueOnce(new Error("injected"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await record(String(W.wi1), { mode: "quantity", value: 12 })).status).toBe(500);
    expect(await ProgressEntry.countDocuments({})).toBe(0);
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean<Loose>())!.completedQuantity).toBe(0);
  });
});

describe("concurrency inside the progress transaction", () => {
  it("an amendment removes the item between the read and the cache write → retried on fresh data → 409, no entry at all", async () => {
    const original = WorkItem.bulkWrite.bind(WorkItem);
    let interleaved = 0;
    vi.spyOn(WorkItem, "bulkWrite").mockImplementation((async (...args: Parameters<typeof WorkItem.bulkWrite>) => {
      if (interleaved === 0) {
        interleaved += 1;
        // Another writer (the B4 accept transaction) commits the removal of WI-3 right now.
        await WorkItem.collection.updateOne({ _id: new mongoose.Types.ObjectId(wi3) }, { $set: { status: "removed", contractQuantity: 0 } });
      }
      return original(...args);
    }) as typeof WorkItem.bulkWrite);
    const result = await batch([
      { workItemId: String(W.wi1), mode: "percent", value: 40 },
      { workItemId: wi3, mode: "quantity", value: 5 },
    ]);
    expect(interleaved).toBe(1);
    expect(result.status, result.text).toBe(409);
    expect(result.body).toMatchObject({ message: "__i18n__:progress.workItemRemoved" });
    expect(await ProgressEntry.countDocuments({})).toBe(0);
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean<Loose>())!.completedQuantity).toBe(0);
    expect((await WorkItem.findOne({ _id: wi3 }).lean<Loose>())).toMatchObject({ status: "removed", completedQuantity: 0 });
  });

  it("a correction committed while 'issue progress' is computing → the issue retries and bills the corrected 30 m², not 40", async () => {
    await record(String(W.wi1), { mode: "quantity", value: 40 });
    const project: BillingProject = { _id: W.projectId, companyId: W.companyId, number: "PRJ-T2", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId };
    let computes = 0;
    let correction: { status: number; text: string } | null = null;
    const issued = await issueProjectInvoice({
      companyId: W.companyId,
      tenant: W.tenant,
      userId: W.admin.id,
      project,
      request: { kind: "progress" },
      locale: "fr",
      now: NOW,
      hooks: {
        afterCompute: async () => {
          computes += 1;
          if (computes === 1) correction = await record(String(W.wi1), { mode: "quantity", value: 30, note: "Remesuré" });
        },
      },
    });
    expect(correction!.status, correction!.text).toBe(201);
    expect(computes).toBeGreaterThanOrEqual(2);
    expect(issued.draft.progressLines.map((line) => [line.previousQuantity, line.cumulativeQuantity, line.thisAmountExclTax])).toEqual([[0, 30, 300000]]);
    const row = await WorkItem.findOne({ _id: W.wi1 }).lean<Loose>();
    expect(row).toMatchObject({ completedQuantity: 30, invoicedQuantity: 30 });
    expect(await Invoice.countDocuments({ companyId: W.companyId })).toBe(1);
    // And the other order: below the invoiced quantity now → 409.
    expect((await record(String(W.wi1), { mode: "quantity", value: 29 })).status).toBe(409);
  });
});
