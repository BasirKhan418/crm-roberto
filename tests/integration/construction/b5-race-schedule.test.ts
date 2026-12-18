/**
 * M07/B5 (T2):
 * - double "issue progress" released together by a barrier → exactly ONE invoice, the other FinanceError
 *   NOTHING_TO_INVOICE (route: 409 billing.nothingToInvoice); work items invoiced once; one number consumed;
 * - two concurrent advances whose sum exceeds the contract → one wins, the other ADVANCE_EXCEEDS_CONTRACT;
 * - the invoice-schedule pass proposes due planned entries once (atomic, idempotent), notifies the managers who may
 *   issue invoices (bell + email, link to the billing tab) and NEVER creates an invoice;
 * - schedule PUT rules (Σ percent ≤ 100, dates ≥ today, issued immutable) and skip; issue from a schedule entry;
 * - a write between the read and the conditional update makes the transaction retry on fresh data;
 * - expectIndexUsed on every query of loadProjectFinanceInputs.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Notification from "@/db/models/Notification";
import Payment from "@/db/models/Payment";
import WorkItem from "@/db/models/WorkItem";
import {
  amendmentsFilter,
  creditNotesOfFilter,
  issueProjectInvoice,
  projectInvoicesFilter,
  proposeDueScheduleEntries,
  projectPaymentsFilter,
  replaceProjectSchedule,
  skipScheduleEntry,
  workItemsFilter,
  type BillingProject,
} from "@/db/repository/project-billing";
import { addDays, businessToday, dayDate } from "@/lib/calendar/view";
import { FinanceError } from "@/lib/construction/project-finance";
import { proposalLink, runInvoiceSchedulePass } from "@/lib/cron/invoice-schedule-pass";
import { getOutbox } from "@/lib/testing/outbox";
import { makeInvoiceSchedule } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, type BillingWorld } from "./b5-helpers";

let W: BillingWorld;
let project: BillingProject;
const NOW = new Date("2026-12-04T10:00:00Z");
const today = businessToday(NOW);

const issueAs = (request: Parameters<typeof issueProjectInvoice>[0]["request"], hooks?: Parameters<typeof issueProjectInvoice>[0]["hooks"]) =>
  issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project, request, locale: "fr", now: NOW, hooks });

/** Releases `parties` callers together. */
function barrier(parties: number) {
  let waiting = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  return async () => {
    waiting += 1;
    if (waiting === parties) release();
    await gate;
  };
}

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
  await Promise.all([Invoice.init(), InvoiceSchedule.init(), WorkItem.init(), Payment.init(), Amendment.init()]);
  W = await buildBillingWorld();
  project = { _id: W.projectId, companyId: W.companyId, number: "PRJ-2026-001", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId };
});

describe("concurrent issues", () => {
  it("two 'issue progress' released together → exactly one invoice; the other gets NOTHING_TO_INVOICE", async () => {
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { completedQuantity: 40 } });
    const wait = barrier(2);
    const results = await Promise.allSettled([issueAs({ kind: "progress" }, { beforeTransaction: wait }), issueAs({ kind: "progress" }, { beforeTransaction: wait })]);
    const won = results.filter((result) => result.status === "fulfilled");
    const lost = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0].reason).toBeInstanceOf(FinanceError);
    expect((lost[0].reason as FinanceError).code).toBe("NOTHING_TO_INVOICE");
    expect(await Invoice.countDocuments({ companyId: W.companyId })).toBe(1);
    expect((await Invoice.findOne({ companyId: W.companyId }).lean())?.invoiceNumber).toBe("FAC-2026-001");
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean())?.invoicedQuantity).toBe(40);
    // The aborted transaction gave its number back: the next invoice is 002.
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { completedQuantity: 50 } });
    expect((await issueAs({ kind: "progress" })).invoiceNumber).toBe("FAC-2026-002");
  });

  it("two concurrent advances of 60 % → one wins, the other ADVANCE_EXCEEDS_CONTRACT", async () => {
    const wait = barrier(2);
    const results = await Promise.allSettled([
      issueAs({ kind: "advance", mode: "percent", value: 60 }, { beforeTransaction: wait }),
      issueAs({ kind: "advance", mode: "percent", value: 60 }, { beforeTransaction: wait }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    expect((lost?.reason as FinanceError).code).toBe("ADVANCE_EXCEEDS_CONTRACT");
    expect(await Invoice.countDocuments({ companyId: W.companyId })).toBe(1);
  });

  it("a concurrent write between the read and the update → the transaction retries on fresh data (never bills twice)", async () => {
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { completedQuantity: 40 } });
    let calls = 0;
    // Another writer (outside the transaction) records 10 m² as invoiced right after the first draft was computed.
    const issued = await issueAs(
      { kind: "progress" },
      {
        afterCompute: async () => {
          calls += 1;
          if (calls === 1) await WorkItem.collection.updateOne({ _id: W.wi1 }, { $set: { invoicedQuantity: 10 } });
        },
      }
    );
    expect(calls).toBeGreaterThanOrEqual(2);
    // Recomputed from 10 → 40 m², not 0 → 40.
    expect(issued.draft.progressLines.map((line) => [line.previousQuantity, line.thisQuantity])).toEqual([[10, 30]]);
    expect(issued.totals.totalExcludingTax).toBe(300000);
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean())?.invoicedQuantity).toBe(40);
    expect(await Invoice.countDocuments({ companyId: W.companyId })).toBe(1);
  });
});

describe("schedule", () => {
  const day = (offset: number) => addDays(today, offset);

  it("PUT: Σ percent advances ≤ 100, dates ≥ today, issued entries immutable, skip, issue from an entry", async () => {
    const put = (entries: unknown[], extra: Record<string, unknown> = {}) =>
      replaceProjectSchedule({ companyId: W.companyId, projectId: W.projectId, userId: W.admin.id, input: { entries, ...extra } as Parameters<typeof replaceProjectSchedule>[0]["input"], now: NOW });
    await expect(put([{ type: "advance", mode: "percent", value: 70, plannedDate: day(1) }, { type: "advance", mode: "percent", value: 40, plannedDate: day(2) }])).rejects.toMatchObject({ status: 400, messageKey: "__i18n__:billing.schedule.advancesOver100" });
    await expect(put([{ type: "progress", mode: "from_progress", value: null, plannedDate: day(-1) }])).rejects.toMatchObject({ status: 400, messageKey: "__i18n__:billing.schedule.dateInPast" });

    const schedule = await put(
      [
        { type: "advance", mode: "percent", value: 30, label: "Acompte", plannedDate: today },
        { type: "progress", mode: "from_progress", value: null, plannedDate: day(30) },
        { type: "final", mode: "from_progress", value: null, plannedDate: day(60) },
      ],
      { advanceRecoveryMode: "prorata" }
    );
    expect(schedule.entries.map((entry) => [entry.type, entry.status, entry.plannedDate])).toEqual([
      // Client report 17 Dec 2026 (B5): a step dated today is « à émettre » as soon as the schedule is read.
      ["advance", "proposed", today],
      ["progress", "planned", day(30)],
      ["final", "planned", day(60)],
    ]);

    // Issue the advance FROM the entry: kind / mode / value come from it; the entry becomes issued.
    const issued = await issueAs({ scheduleEntryId: schedule.entries[0]._id });
    expect(issued).toMatchObject({ invoiceKind: "advance", totals: { totalExcludingTax: 300000 } });
    const stored = (await InvoiceSchedule.findOne({ companyId: W.companyId, projectId: W.projectId }).lean()) as { entries: Array<{ status: string; invoiceId: unknown }> };
    expect(stored.entries[0]).toMatchObject({ status: "issued", invoiceId: new mongoose.Types.ObjectId(issued._id) });
    await expect(issueAs({ scheduleEntryId: schedule.entries[0]._id })).rejects.toMatchObject({ status: 409, messageKey: "__i18n__:billing.schedule.invalidTransition" });

    // Issued entries: kept when omitted, 409 when changed.
    const kept = await put([{ _id: schedule.entries[1]._id, type: "progress", mode: "from_progress", value: null, plannedDate: day(30) }]);
    expect(kept.entries.map((entry) => entry.status)).toEqual(["issued", "planned"]);
    await expect(put([{ _id: schedule.entries[0]._id, type: "advance", mode: "percent", value: 40, plannedDate: today }])).rejects.toMatchObject({ status: 409, messageKey: "__i18n__:billing.schedule.issuedImmutable" });
    // Issued advance (30 %) counts in the Σ.
    await expect(put([{ type: "advance", mode: "percent", value: 80, plannedDate: day(3) }])).rejects.toMatchObject({ messageKey: "__i18n__:billing.schedule.advancesOver100" });
    await expect(put([{ _id: new mongoose.Types.ObjectId().toHexString(), type: "final", mode: "from_progress", value: null, plannedDate: day(3) }])).rejects.toMatchObject({ status: 400 });

    // Skip: planned → skipped; again → 409; issued → 409; unknown → 404.
    const skipped = await skipScheduleEntry({ companyId: W.companyId, projectId: W.projectId, entryId: kept.entries[1]._id, userId: W.admin.id });
    expect(skipped.entries[1].status).toBe("skipped");
    await expect(skipScheduleEntry({ companyId: W.companyId, projectId: W.projectId, entryId: kept.entries[1]._id, userId: W.admin.id })).rejects.toMatchObject({ status: 409 });
    await expect(skipScheduleEntry({ companyId: W.companyId, projectId: W.projectId, entryId: kept.entries[0]._id, userId: W.admin.id })).rejects.toMatchObject({ status: 409 });
    await expect(skipScheduleEntry({ companyId: W.companyId, projectId: W.projectId, entryId: new mongoose.Types.ObjectId().toHexString(), userId: W.admin.id })).rejects.toMatchObject({ status: 404 });
  });

  it("the pass proposes due entries once, notifies managers (bell + email) and never creates an invoice", async () => {
    const due = new mongoose.Types.ObjectId();
    const late = new mongoose.Types.ObjectId();
    await makeInvoiceSchedule({
      companyId: W.companyId,
      projectId: W.projectId,
      entries: [
        { _id: due, type: "advance", mode: "percent", value: 30, label: "Acompte 30 %", plannedDate: dayDate(today) },
        { _id: late, type: "progress", mode: "from_progress", plannedDate: dayDate(addDays(today, -3)) },
        { type: "final", mode: "from_progress", plannedDate: dayDate(addDays(today, 1)) },
        { type: "fixed", mode: "fixed", value: 50000, plannedDate: dayDate(today), autoPropose: false },
        { type: "advance", mode: "percent", value: 10, plannedDate: dayDate(today), status: "skipped" },
      ],
    });
    const invoicesBefore = await Invoice.countDocuments({});
    const outboxBefore = getOutbox().length;

    const first = await runInvoiceSchedulePass({ now: NOW });
    expect(first.ran).toBe(true);
    expect(first.totals).toMatchObject({ proposed: 2, notified: 4, emailed: 4 }); // admin + manager, two entries
    const stored = (await InvoiceSchedule.findOne({ companyId: W.companyId }).lean()) as { entries: Array<{ status: string; proposedAt: Date | null }> };
    expect(stored.entries.map((entry) => entry.status)).toEqual(["proposed", "proposed", "planned", "planned", "skipped"]);
    expect(stored.entries[0].proposedAt).toEqual(NOW);

    const notifications = await Notification.find({ companyId: W.companyId, type: "invoice_proposal_ready" }).lean();
    expect(notifications).toHaveLength(4);
    expect(new Set(notifications.map((row) => String(row.userId)))).toEqual(new Set([W.admin.id, W.manager.id]));
    expect(notifications.map((row) => row.link)).toContain(proposalLink(String(W.projectId), String(due)));
    const mails = getOutbox().slice(outboxBefore);
    expect(mails).toHaveLength(4);
    expect(mails[0].text).toContain(`/projects/${W.projectId}?tab=billing&entry=`);

    // Run 2 and 3: nothing changes, nobody notified, never an invoice.
    const snapshot = JSON.stringify(await InvoiceSchedule.findOne({ companyId: W.companyId }).lean());
    for (const run of [2, 3]) {
      const again = await runInvoiceSchedulePass({ now: NOW });
      expect(again.totals, `run ${run}`).toMatchObject({ proposed: 0, notified: 0, emailed: 0 });
    }
    expect(JSON.stringify(await InvoiceSchedule.findOne({ companyId: W.companyId }).lean())).toBe(snapshot);
    expect(await Notification.countDocuments({ type: "invoice_proposal_ready" })).toBe(4);
    expect(await Invoice.countDocuments({})).toBe(invoicesBefore);
    expect(getOutbox().length - outboxBefore).toBe(4);

    // Concurrent passes behind a barrier also propose / notify once.
    await InvoiceSchedule.updateOne({ companyId: W.companyId }, { $set: { "entries.2.plannedDate": dayDate(today) } });
    const [a, b] = await Promise.all([runInvoiceSchedulePass({ now: NOW }), runInvoiceSchedulePass({ now: NOW })]);
    expect(a.totals.proposed + b.totals.proposed).toBe(1);
    expect(await Notification.countDocuments({ type: "invoice_proposal_ready" })).toBe(6);
    expect(await Invoice.countDocuments({})).toBe(invoicesBefore);
  });

  it("a step proposed when the schedule is read (B5) is still notified by the pass, exactly once", async () => {
    const due = new mongoose.Types.ObjectId();
    await makeInvoiceSchedule({
      companyId: W.companyId,
      projectId: W.projectId,
      entries: [{ _id: due, type: "advance", mode: "percent", value: 30, label: "Acompte 30 %", plannedDate: dayDate(today) }],
    });
    // Someone opens the billing tab before the nightly pass: the step is « à émettre » at once, nobody notified yet.
    expect(await proposeDueScheduleEntries({ companyId: W.companyId, projectId: W.projectId, now: NOW })).toBe(1);
    expect(await Notification.countDocuments({ type: "invoice_proposal_ready" })).toBe(0);

    const first = await runInvoiceSchedulePass({ now: NOW });
    expect(first.totals).toMatchObject({ proposed: 0, notified: 2, emailed: 2 }); // admin + manager
    const notifications = await Notification.find({ companyId: W.companyId, type: "invoice_proposal_ready" }).lean();
    expect(notifications.map((row) => row.link)).toEqual([proposalLink(String(W.projectId), String(due)), proposalLink(String(W.projectId), String(due))]);
    const again = await runInvoiceSchedulePass({ now: NOW });
    expect(again.totals).toMatchObject({ proposed: 0, notified: 0, emailed: 0 });
    expect(await Notification.countDocuments({ type: "invoice_proposal_ready" })).toBe(2);
    expect(await Invoice.countDocuments({})).toBe(0);
  });

  it("the pass skips companies without construction and deleted projects", async () => {
    await makeInvoiceSchedule({ companyId: W.companyId, projectId: W.projectId, entries: [{ type: "advance", mode: "percent", value: 30, plannedDate: dayDate(today) }] });
    const { default: Company } = await import("@/db/models/Company");
    await Company.updateOne({ _id: W.companyId }, { $set: { "featureFlags.construction": false } });
    expect((await runInvoiceSchedulePass({ now: NOW })).totals.proposed).toBe(0);
    await Company.updateOne({ _id: W.companyId }, { $set: { "featureFlags.construction": true } });
    const { default: Project } = await import("@/db/models/Project");
    await Project.updateOne({ _id: W.projectId }, { $set: { deletedAt: NOW } });
    expect((await runInvoiceSchedulePass({ now: NOW })).totals.proposed).toBe(0);
  });
});

describe("index usage of loadProjectFinanceInputs", () => {
  it("every query uses an index (no COLLSCAN)", async () => {
    const ids = [new mongoose.Types.ObjectId()];
    await expectIndexUsed(WorkItem, workItemsFilter(W.companyId, W.projectId));
    await expectIndexUsed(Amendment, amendmentsFilter(W.companyId, W.projectId));
    const invoices = await expectIndexUsed(Invoice, projectInvoicesFilter(W.tenant, W.projectId));
    expect(invoices.indexes.join(",")).toMatch(/projectId/);
    await expectIndexUsed(Invoice, creditNotesOfFilter(W.tenant, ids));
    await expectIndexUsed(Payment, projectPaymentsFilter(W.tenant, ids));
  });
});
