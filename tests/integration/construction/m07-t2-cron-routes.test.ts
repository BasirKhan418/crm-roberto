/**
 * M07/T2: the daily passes through their REAL cron route handlers (M07-D14) — the B4/B5 tests call the pass
 * functions directly:
 *   - /api/cron/invoice-schedule: 401 without / with a wrong CRON_SECRET; due entries proposed once, managers
 *     notified once; a second and a third run change nothing; never an invoice;
 *   - /api/cron/reminders (the daily Vercel cron) runs the same pass AND the amendment-expiry pass: run twice, the new
 *     due entry is proposed once, the expired amendment expires once, still never an invoice.
 * Date frozen ({ toFake: ["Date"] }); CRON_SECRET set and restored by this file only.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Notification from "@/db/models/Notification";
import { addDays, businessToday, dayDate } from "@/lib/calendar/view";
import { makeAmendment, makeInvoiceSchedule } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { GET as invoiceScheduleCron, POST as invoiceScheduleCronPost } from "@/app/api/cron/invoice-schedule/route";
import { GET as remindersCron } from "@/app/api/cron/reminders/route";

import { buildBillingWorld, type BillingWorld } from "./b5-helpers";

const NOW = new Date("2026-12-04T10:00:00Z");
const SECRET = "m07-t2-cron-secret";
const today = businessToday(NOW);
let W: BillingWorld;
let previousSecret: string | undefined;

const cron = (path: string, headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }) => new NextRequest(new URL(path, "http://localhost"), { method: "GET", headers });

async function json(response: Response) {
  return { status: response.status, body: (await response.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const statuses = async () => ((await InvoiceSchedule.findOne({ companyId: W.companyId }).lean()) as { entries: Array<{ status: string }> }).entries.map((entry) => entry.status);

beforeAll(async () => {
  previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});
beforeEach(async () => {
  await clearDb();
  await Promise.all([InvoiceSchedule.init(), Invoice.init(), Amendment.init()]);
  W = await buildBillingWorld();
  await makeInvoiceSchedule({
    companyId: W.companyId,
    projectId: W.projectId,
    entries: [
      { type: "advance", mode: "percent", value: 30, label: "Acompte 30 %", plannedDate: dayDate(today) },
      { type: "progress", mode: "from_progress", plannedDate: dayDate(addDays(today, -2)) },
      { type: "final", mode: "from_progress", plannedDate: dayDate(addDays(today, 5)) },
    ],
  });
});

describe("/api/cron/invoice-schedule", () => {
  it("401 without or with a wrong secret (nothing proposed); GET and POST run the pass", async () => {
    expect((await invoiceScheduleCron(cron("/api/cron/invoice-schedule", {}))).status).toBe(401);
    expect((await invoiceScheduleCron(cron("/api/cron/invoice-schedule", { authorization: "Bearer wrong" }))).status).toBe(401);
    expect((await invoiceScheduleCronPost(cron("/api/cron/invoice-schedule", { "x-cron-secret": "wrong" }))).status).toBe(401);
    expect(await statuses()).toEqual(["planned", "planned", "planned"]);
    const viaPost = await json(await invoiceScheduleCronPost(cron("/api/cron/invoice-schedule", { "x-cron-secret": SECRET })));
    expect(viaPost.status).toBe(200);
    expect(viaPost.body.totals).toMatchObject({ proposed: 2 });
  });

  it("idempotent over three runs; managers notified once per due entry; never an invoice", async () => {
    const first = await json(await invoiceScheduleCron(cron("/api/cron/invoice-schedule")));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ success: true, ran: true, totals: { proposed: 2 } });
    expect(await statuses()).toEqual(["proposed", "proposed", "planned"]);
    const notified = await Notification.countDocuments({ companyId: W.companyId, type: "invoice_proposal_ready" });
    expect(notified).toBeGreaterThan(0);
    for (const run of [2, 3]) {
      const again = await json(await invoiceScheduleCron(cron("/api/cron/invoice-schedule")));
      expect(again.status, `run ${run}`).toBe(200);
      expect(again.body.totals, `run ${run}`).toMatchObject({ proposed: 0, notified: 0, emailed: 0 });
    }
    expect(await statuses()).toEqual(["proposed", "proposed", "planned"]);
    expect(await Notification.countDocuments({ companyId: W.companyId, type: "invoice_proposal_ready" })).toBe(notified);
    expect(await Invoice.countDocuments({})).toBe(0);
  });
});

describe("/api/cron/reminders runs the M07 passes too (M07-D14)", () => {
  it("twice: the due entries proposed once, the expired amendment expired once, never an invoice", async () => {
    const expiring = await makeAmendment({ companyId: W.companyId, projectId: W.projectId, createdBy: W.manager.id, title: "Old offer", status: "sent", number: "AVN-2026-001", validUntil: dayDate(addDays(today, -1)) });
    const stillOpen = await makeAmendment({ companyId: W.companyId, projectId: W.projectId, createdBy: W.manager.id, title: "Open offer", status: "sent", number: "AVN-2026-002", validUntil: dayDate(addDays(today, 3)) });
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const first = await json(await remindersCron(cron("/api/cron/reminders")));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.totals.invoiceSchedule).toMatchObject({ proposed: 2 });
    expect(first.body.totals.amendmentExpiry).toMatchObject({ expired: 1 });

    const second = await json(await remindersCron(cron("/api/cron/reminders")));
    expect(second.status).toBe(200);
    expect(second.body.totals.invoiceSchedule).toMatchObject({ proposed: 0, notified: 0 });
    expect(second.body.totals.amendmentExpiry).toMatchObject({ expired: 0 });

    expect(await statuses()).toEqual(["proposed", "proposed", "planned"]);
    expect((await Amendment.findOne({ _id: expiring._id }).lean<{ status: string }>())!.status).toBe("expired");
    expect((await Amendment.findOne({ _id: stillOpen._id }).lean<{ status: string }>())!.status).toBe("sent");
    expect(await Invoice.countDocuments({})).toBe(0);
    expect((await remindersCron(cron("/api/cron/reminders", { authorization: "Bearer nope" }))).status).toBe(401);
    info.mockRestore();
  });
});
