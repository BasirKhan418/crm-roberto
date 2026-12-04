/**
 * M07/T7: expectIndexUsed for the M07 progress / billing hot queries ON VOLUME (the B-step tests assert them on a
 * handful of rows: b3-progress, b5-race-schedule, m07-invoice-timeline). Two companies, 6 projects each, 30 work
 * items per project with 40 ProgressEntry rows each (14,400 entries), 10 project invoices per project + credit notes
 * and payments, so the planner has real alternatives (the companyId, workItem-history and project-history indexes all
 * start with companyId). The filters and sorts are the ones the code sends (imported from the repositories / the
 * timeline). Lists sorted with an _id tiebreak on an index ending with _id must not need a blocking SORT stage.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import ProgressEntry from "@/db/models/ProgressEntry";
import WorkItem from "@/db/models/WorkItem";
import { creditNotesOfFilter, projectInvoicesFilter, projectPaymentsFilter, workItemsFilter } from "@/db/repository/project-billing";
import { progressHistoryQuery, projectWorkItemsQuery } from "@/db/repository/progress";
import { timelineQueries } from "@/lib/projects/timeline";
import type { TenantScope } from "@/lib/tenant";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { planStages } from "../media/helpers";

const oid = () => new mongoose.Types.ObjectId();
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4, 12);
const PROJECTS = 6;
const ITEMS = 30;
const ENTRIES = 40;
const INVOICES = 10;

type Company = { companyId: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId; tenant: TenantScope; projects: mongoose.Types.ObjectId[]; items: mongoose.Types.ObjectId[][]; invoices: mongoose.Types.ObjectId[][] };

function company(): Company {
  const companyId = oid();
  const userId = oid();
  return {
    companyId,
    userId,
    tenant: { companyId, companyUserIds: [userId] },
    projects: Array.from({ length: PROJECTS }, oid),
    items: Array.from({ length: PROJECTS }, () => Array.from({ length: ITEMS }, oid)),
    invoices: Array.from({ length: PROJECTS }, () => Array.from({ length: INVOICES }, oid)),
  };
}

const A = company();
const B = company();

async function seed(c: Company, prefix: number) {
  await WorkItem.collection.insertMany(
    c.projects.flatMap((projectId, p) =>
      c.items[p].map((_id, n) => ({
        _id,
        companyId: c.companyId,
        projectId,
        kind: "item",
        order: n,
        description: `Item ${n}`,
        contractQuantity: 10,
        unitPriceExcludingTax: 1000,
        vatRate: 17,
        completedQuantity: 8,
        invoicedQuantity: 4,
        status: n % 9 === 8 ? "removed" : "in_progress",
        deletedAt: n % 15 === 14 ? new Date(NOW) : null,
      }))
    )
  );
  await ProgressEntry.collection.insertMany(
    c.projects.flatMap((projectId, p) =>
      c.items[p].flatMap((workItemId, n) =>
        Array.from({ length: ENTRIES }, (_, k) => ({
          _id: oid(),
          companyId: c.companyId,
          projectId,
          workItemId,
          mode: "quantity",
          inputValue: (k + 1) * 0.2,
          cumulativeQuantity: (k + 1) * 0.2,
          cumulativePercent: (k + 1) * 2,
          previousCumulativeQuantity: k * 0.2,
          // Shared timestamps across items (same day, same minute) so the _id tiebreak matters.
          recordedAt: new Date(NOW - (ENTRIES - k) * DAY + (n % 3) * 60_000),
          recordedBy: c.userId,
          note: null,
          mediaIds: [],
          isCorrection: false,
          overrun: false,
        }))
      )
    )
  );
  const kinds = ["advance", "progress", "progress", "progress", "progress", "progress", "progress", "progress", "final", "standard"];
  await Invoice.collection.insertMany(
    c.projects.flatMap((projectId, p) => [
      ...c.invoices[p].map((_id, k) => ({
        _id,
        userId: c.userId,
        companyId: c.companyId,
        projectId,
        invoiceNumber: `FAC-2026-${prefix}${p}${String(k).padStart(2, "0")}`,
        invoiceNumberYear: 2026,
        invoiceNumberSequence: prefix * 1000 + p * 100 + k,
        invoiceKind: kinds[k],
        date: new Date(NOW - (INVOICES - k) * 10 * DAY),
        status: "unpaid",
        totalExcludingTax: 10_000,
        totalVat: 1_700,
        totalIncludingTax: 11_700,
      })),
      // Two credit notes per project (on progress #1 and the advance).
      ...[1, 0].map((k, index) => ({
        _id: oid(),
        userId: c.userId,
        companyId: c.companyId,
        projectId,
        invoiceNumber: `AV-2026-${prefix}${p}${index}`,
        invoiceKind: "credit_note",
        creditNoteOfInvoiceId: c.invoices[p][k],
        date: new Date(NOW - index * DAY),
        status: "paid",
        totalExcludingTax: 1_000,
        totalVat: 170,
        totalIncludingTax: 1_170,
      })),
    ])
  );
  await Payment.collection.insertMany(
    c.invoices.flatMap((ids) =>
      ids.slice(0, 5).map((invoiceId, k) => ({
        _id: oid(),
        userId: c.userId,
        companyId: c.companyId,
        invoiceId,
        amount: 5_000,
        status: k % 4 === 3 ? "failed" : "succeeded",
        stripePaymentId: `pi_${String(invoiceId)}_${k}`,
        createdAt: new Date(NOW),
      }))
    )
  );
}

async function noSort(model: mongoose.Model<unknown>, filter: Record<string, unknown>, sort: Record<string, 1 | -1>, index: string, hint?: string) {
  if (!hint) await expectIndexUsed(model, filter, sort, 21);
  const plan = await planStages(model, filter, sort, 21, hint);
  expect(plan.stages, `${model.modelName} ${JSON.stringify(filter)}`).not.toContain("COLLSCAN");
  expect(plan.stages, `${model.modelName} ${JSON.stringify(filter)}`).not.toContain("SORT");
  expect(plan.indexes, `${model.modelName} ${JSON.stringify(filter)}`).toContain(index);
  return plan;
}

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await Promise.all([WorkItem.init(), ProgressEntry.init(), Invoice.init(), Payment.init()]);
  await seed(A, 1);
  await seed(B, 2);
}, 120_000);

afterAll(stopMongo);

describe("M07/T7 progress hot queries (14,400 entries over two companies)", () => {
  it("the volume is there", async () => {
    expect(await ProgressEntry.countDocuments({ companyId: A.companyId })).toBe(PROJECTS * ITEMS * ENTRIES);
    expect(await ProgressEntry.countDocuments({})).toBe(2 * PROJECTS * ITEMS * ENTRIES);
  });

  it("history of one work item (GET …/work-items/[id]/progress): page and count on the work-item history index, no SORT", async () => {
    const query = progressHistoryQuery(A.companyId, A.items[2][5]);
    await noSort(ProgressEntry as mongoose.Model<unknown>, query.filter, { ...query.sort }, "companyId_1_workItemId_1_recordedAt_-1__id_-1");
    // A later page (skip) stays on the same index.
    const explained = (await ProgressEntry.find(query.filter).sort(query.sort).skip(20).limit(20).explain("executionStats")) as unknown as {
      queryPlanner: { winningPlan: unknown };
      executionStats: { totalDocsExamined: number; nReturned: number };
    };
    const plan = JSON.stringify(explained.queryPlanner.winningPlan);
    expect(plan).toContain("companyId_1_workItemId_1_recordedAt_-1__id_-1");
    expect(plan).not.toContain('"SORT"');
    expect(explained.executionStats.nReturned).toBe(20);
    // Only this item's entries are read (no other item, project or company).
    expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(ENTRIES);
    // countDocuments({ companyId, workItemId }) (the driver runs $match + $group) is served by the same index.
    const count = JSON.stringify(await ProgressEntry.aggregate([{ $match: query.filter }, { $group: { _id: 1, n: { $sum: 1 } } }]).explain("queryPlanner"));
    expect(count).toContain("companyId_1_workItemId_1_recordedAt_-1__id_-1");
    expect(count).not.toContain("COLLSCAN");
    expect(await ProgressEntry.countDocuments(query.filter)).toBe(ENTRIES);
  });

  it("project timeline progress source (pinned hint), first page and with a cursor: no SORT", async () => {
    const first = timelineQueries(A.companyId, A.projects[3], null).progress;
    await noSort(ProgressEntry as mongoose.Model<unknown>, first.filter, { ...first.sort }, "companyId_1_projectId_1_recordedAt_-1__id_-1", first.hint);
    const cursor = timelineQueries(A.companyId, A.projects[3], { at: new Date(NOW - 20 * DAY), id: oid() }).progress;
    const plan = await noSort(ProgressEntry as mongoose.Model<unknown>, cursor.filter, { ...cursor.sort }, "companyId_1_projectId_1_recordedAt_-1__id_-1", cursor.hint);
    expect(plan.indexes).not.toContain("companyId_1");
  });

  it("progress summary / billing work items in order, and the batch's item lookup by _id", async () => {
    const summary = projectWorkItemsQuery(A.companyId, A.projects[1]);
    await noSort(WorkItem as mongoose.Model<unknown>, summary.filter, { ...summary.sort }, "companyId_1_projectId_1_order_1");
    const billing = await expectIndexUsed(WorkItem, workItemsFilter(A.companyId, A.projects[1]));
    expect(billing.indexes.some((name) => name.startsWith("companyId_1_projectId_1"))).toBe(true);
    // recordProgressBatch: WorkItem.find({ _id: { $in }, companyId, projectId, deletedAt: null }) (≤ 300 ids): either
    // the _id index or the project's items (bounded by one project), never a scan of the company or the collection.
    const batch = await expectIndexUsed(WorkItem, { _id: { $in: A.items[1] }, companyId: A.companyId, projectId: A.projects[1], deletedAt: null }, {}, 300);
    expect(batch.indexes.every((name) => name === "_id_" || name.startsWith("companyId_1_projectId_1"))).toBe(true);
  });
});

describe("M07/T7 project invoice hot queries (two companies, 12 projects, 144 invoices)", () => {
  it("loadProjectFinanceInputs: the project's invoices, credit notes of its invoices and their payments are index-served", async () => {
    const invoices = await expectIndexUsed(Invoice, projectInvoicesFilter(A.tenant, A.projects[4]), {}, 100);
    expect(invoices.indexes.some((name) => name.startsWith("companyId_1_projectId_1") || name === "invoice_project_timeline")).toBe(true);
    const rows = await Invoice.find(projectInvoicesFilter(A.tenant, A.projects[4])).select("_id invoiceKind").lean<Array<{ _id: mongoose.Types.ObjectId; invoiceKind: string }>>();
    expect(rows).toHaveLength(INVOICES + 2);
    const ids = rows.filter((row) => row.invoiceKind !== "credit_note").map((row) => row._id);
    const credits = await expectIndexUsed(Invoice, creditNotesOfFilter(A.tenant, ids), {}, 100);
    expect(credits.indexes).toContain("companyId_1_creditNoteOfInvoiceId_1");
    expect(await Invoice.countDocuments(creditNotesOfFilter(A.tenant, ids))).toBe(2);
    const payments = await expectIndexUsed(Payment, projectPaymentsFilter(A.tenant, ids), {}, 100);
    expect(payments.indexes).toContain("payment_invoice_lookup");
  });

  it("invoice_project_timeline serves the project timeline's invoice source (pinned hint): no SORT, first page and cursor", async () => {
    const first = timelineQueries(A.companyId, A.projects[0], null).invoice;
    await noSort(Invoice as mongoose.Model<unknown>, first.filter, { ...first.sort }, "invoice_project_timeline", first.hint);
    const cursor = timelineQueries(A.companyId, A.projects[0], { at: new Date(NOW - 50 * DAY), id: oid() }).invoice;
    await noSort(Invoice as mongoose.Model<unknown>, cursor.filter, { ...cursor.sort }, "invoice_project_timeline", cursor.hint);
    const rows = await Invoice.find(first.filter).sort(first.sort).hint(first.hint).limit(50).select("invoiceKind").lean<Array<{ invoiceKind: string }>>();
    // 9 billing invoices + 2 credit notes; the standard invoice linked to the project stays out (M07-D18).
    expect(rows).toHaveLength(INVOICES - 1 + 2);
    expect(rows.map((row) => row.invoiceKind)).not.toContain("standard");
  });

  it("project invoices by kind and date ({ companyId, projectId, invoiceKind, date }) without a blocking SORT", async () => {
    const filter = { companyId: A.companyId, projectId: A.projects[2], invoiceKind: "progress" };
    await noSort(Invoice as mongoose.Model<unknown>, filter, { date: 1 }, "companyId_1_projectId_1_invoiceKind_1_date_1", "companyId_1_projectId_1_invoiceKind_1_date_1");
    await expectIndexUsed(Invoice, filter, { date: 1 });
  });
});
