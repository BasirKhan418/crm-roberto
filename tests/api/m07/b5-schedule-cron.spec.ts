/**
 * M07/B5 (T3): invoicing schedule API (GET / PUT / skip) and the /api/cron/invoice-schedule pass, on a project this
 * spec creates from its own accepted quote (never the seeded schedule). PUT rules (Σ percent advances ≤ 100, dates
 * today or later in Luxembourg, unknown entry 400), 403 by role, 404 other company; the cron route (401 without the
 * secret, GET and POST) turns this spec's entry due today into "proposed", notifies the administrator once (link to
 * the billing tab with the entry) and creates NO invoice; issuing from the entry marks it "issued" (then immutable).
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { TEST_CRON_SECRET } from "../../setup/test-env";
import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";
import { removeOwnProject, removeOwnQuote } from "./m07-cleanup";

const totalsSchema = z.object({ companies: z.number().int(), schedules: z.number().int(), proposed: z.number().int(), notified: z.number().int(), emailed: z.number().int() }).strict();
const cronSchema = z.object({ success: z.literal(true), ran: z.boolean(), totals: totalsSchema }).strict();
const entrySchema = z
  .object({
    _id: z.string(),
    type: z.enum(["advance", "progress", "final", "fixed"]),
    mode: z.enum(["percent", "fixed", "from_progress"]),
    value: z.number().nullable(),
    label: z.string().nullable(),
    plannedDate: z.string(),
    status: z.enum(["planned", "proposed", "issued", "skipped", "closed"]),
    proposedAt: z.string().nullable(),
    invoiceId: z.string().nullable(),
    // Client report 18 Dec 2026 (B5): invoice numbers of the step.
    invoiceNumber: z.string().nullable(),
    closedByInvoiceId: z.string().nullable(),
    closedByInvoiceNumber: z.string().nullable(),
    autoPropose: z.boolean(),
  })
  .strict();
const scheduleSchema = z.object({ success: z.literal(true), item: z.object({ advanceRecoveryMode: z.enum(["prorata", "final"]), retentionPercent: z.number().min(0), retentionReleaseDate: z.string().nullable(), retentionMonths: z.number().nullable(), retentionMode: z.enum(["retention", "bank_guarantee"]), bankGuarantee: z.object({ number: z.string().nullable(), bank: z.string().nullable(), amount: z.number().nullable(), expiryDate: z.string().nullable(), documentId: z.string().nullable(), documentName: z.string().nullable(), documentUrl: z.string().nullable() }).strict().nullable(), receptionDate: z.string().nullable(), retentionRelease: z.object({ releaseDay: z.string().nullable(), basis: z.enum(["reception", "awaitingReception", "fixedDate", "none"]) }).strict(), entries: z.array(entrySchema), updatedAt: z.string().nullable() }).strict() }).strict();

const CRON = "/api/cron/invoice-schedule";
const luxembourgDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Luxembourg" }).format(new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000));

let projectId = "";
const schedule = () => `/api/projects/${projectId}/billing/schedule`;
const admin = () => as(alpha);

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const created = await send(request, "POST", "/api/quotes", admin(), {
    clientId: alpha.clients[0],
    subject: `M07 schedule ${randomUUID()}`,
    lineItems: [{ kind: "item", number: "1", level: 0, unit: "u", name: "Travaux", quantity: 10, unitPriceExcludingTax: 10000, vatRate: 17 }],
  });
  expect(created.status(), await created.text()).toBe(201);
  const quoteId = (await created.json()).data._id;
  for (const to of ["sent", "accepted"]) expect((await send(request, "PATCH", `/api/quotes/${quoteId}/status`, admin(), { to })).status()).toBe(200);
  const project = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, admin(), { status: "planned" });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).project._id;
  await removeOwnQuote(request, quoteId);
});

test.afterAll(async ({ request }) => {
  await removeOwnProject(request, projectId);
});

test("schedule: 403 by role, 404 other company, PUT validation and rules, skip", async ({ request }) => {
  for (const role of ["technician", "secretary", "standard_user"] as const) {
    await expectStatus(await send(request, "GET", schedule(), as(alpha, role)), 403);
    await expectStatus(await send(request, "PUT", schedule(), as(alpha, role), { entries: [] }), 403);
  }
  await expectStatus(await send(request, "PUT", schedule(), as(alpha, "read_only"), { entries: [] }), 403);
  for (const id of [UNKNOWN_ID, beta.m07.multiVatProject]) {
    await expectStatus(await send(request, "GET", `/api/projects/${id}/billing/schedule`, admin()), 404);
    await expectStatus(await send(request, "POST", `/api/projects/${id}/billing/schedule/${alpha.m07.scheduleEntries[0]}/skip`, admin()), 404);
  }

  const empty = scheduleSchema.parse(await (await send(request, "GET", schedule(), admin())).json()).item;
  expect(empty).toMatchObject({ advanceRecoveryMode: "prorata", entries: [], updatedAt: null });

  await expectValidationError(await send(request, "PUT", schedule(), admin(), { entries: [{ type: "advance", mode: "percent", value: 130, plannedDate: luxembourgDay(1) }] }), "entries.0.value");
  await expectValidationError(await send(request, "PUT", schedule(), admin(), { entries: [{ type: "progress", mode: "percent", value: 10, plannedDate: luxembourgDay(1) }] }), "entries.0.mode");
  await expectValidationError(await send(request, "PUT", schedule(), admin(), { entries: [{ type: "advance", mode: "percent", value: 10, plannedDate: "2026-13-01" }] }), "entries.0.plannedDate");
  await expectStatus(
    await send(request, "PUT", schedule(), admin(), { entries: [{ type: "advance", mode: "percent", value: 60, plannedDate: luxembourgDay(1) }, { type: "advance", mode: "percent", value: 50, plannedDate: luxembourgDay(2) }] }),
    400,
    "__i18n__:billing.schedule.advancesOver100"
  );
  await expectStatus(await send(request, "PUT", schedule(), admin(), { entries: [{ type: "final", mode: "from_progress", value: null, plannedDate: luxembourgDay(-2) }] }), 400, "__i18n__:billing.schedule.dateInPast");
  await expectStatus(await send(request, "PUT", schedule(), admin(), { entries: [{ _id: UNKNOWN_ID, type: "final", mode: "from_progress", value: null, plannedDate: luxembourgDay(5) }] }), 400, "__i18n__:billing.schedule.entryNotFound");

  const saved = scheduleSchema.parse(
    await (
      await send(request, "PUT", schedule(), admin(), {
        advanceRecoveryMode: "final",
        entries: [
          { type: "progress", mode: "from_progress", value: null, plannedDate: luxembourgDay(20) },
          { type: "fixed", mode: "fixed", value: 25000, label: "Forfait", plannedDate: luxembourgDay(10), autoPropose: false },
          // Mass assignment: status / invoiceId are not accepted from the body.
          { type: "advance", mode: "percent", value: 20, label: "Acompte 20 %", plannedDate: luxembourgDay(0), status: "issued", invoiceId: UNKNOWN_ID },
        ],
      })
    ).json()
  ).item;
  expect(saved.advanceRecoveryMode).toBe("final");
  expect(saved.entries.map((entry) => [entry.type, entry.status, entry.invoiceId, entry.autoPropose])).toEqual([
    // Client report 17 Dec 2026 (B5): a step dated today is « à émettre » as soon as the schedule is read.
    ["advance", "proposed", null, true],
    ["fixed", "planned", null, false],
    ["progress", "planned", null, true],
  ]);

  const fixed = saved.entries[1];
  const skipped = scheduleSchema.parse(await (await send(request, "POST", `${schedule()}/${fixed._id}/skip`, admin())).json()).item;
  expect(skipped.entries[1].status).toBe("skipped");
  await expectStatus(await send(request, "POST", `${schedule()}/${fixed._id}/skip`, admin()), 409, "__i18n__:billing.schedule.invalidTransition");
  await expectStatus(await send(request, "POST", `${schedule()}/${UNKNOWN_ID}/skip`, admin()), 404, "__i18n__:billing.schedule.entryNotFound");
  await expectStatus(await send(request, "POST", `${schedule()}/${fixed._id}/skip`, as(alpha, "technician")), 403);
});

test("cron: 401 without the secret; the due entry is proposed once, the admin notified, NO invoice; issue from the entry", async ({ request }) => {
  for (const method of ["GET", "POST"] as const) {
    await expectStatus(await send(request, method, CRON), 401, "Unauthorized");
    await expectStatus(await send(request, method, CRON, { authorization: "Bearer wrong" }), 401, "Unauthorized");
    await expectStatus(await send(request, method, CRON, admin()), 401, "Unauthorized");
  }
  const due = scheduleSchema.parse(await (await send(request, "GET", schedule(), admin())).json()).item.entries.find((entry) => entry.type === "advance");
  // Already proposed by the read (B5): the pass still owes, and sends, the managers' notification — once.
  expect(due?.status).toBe("proposed");

  const first = cronSchema.parse(await (await send(request, "GET", CRON, { authorization: `Bearer ${TEST_CRON_SECRET}` })).json());
  expect(first.ran).toBe(true);
  cronSchema.parse(await (await send(request, "POST", CRON, { "x-cron-secret": TEST_CRON_SECRET })).json());

  const after = scheduleSchema.parse(await (await send(request, "GET", schedule(), admin())).json()).item;
  const proposed = after.entries.find((entry) => entry._id === due?._id);
  expect(proposed).toMatchObject({ status: "proposed", invoiceId: null });
  expect(proposed?.proposedAt).toBeTruthy();
  // The future progress entry stays planned; nothing was invoiced.
  expect(after.entries.find((entry) => entry.type === "progress")?.status).toBe("planned");
  const summary = (await (await send(request, "GET", `/api/projects/${projectId}/billing/summary`, admin())).json()).item as { invoices: unknown[]; I: number };
  expect(summary.invoices).toEqual([]);
  expect(summary.I).toBe(0);

  const bell = (await (await send(request, "GET", "/api/notifications", admin())).json()).data as Array<{ type: string; link: string }>;
  const link = `/projects/${projectId}?tab=billing&entry=${due?._id}`;
  expect(bell.filter((row) => row.type === "invoice_proposal_ready" && row.link === link)).toHaveLength(1);

  // The manager issues it from the entry: 20 % of 1 000.00 → 200.00; the entry becomes issued, then immutable.
  const issued = await send(request, "POST", `/api/projects/${projectId}/billing/issue`, admin(), { scheduleEntryId: due?._id, date: `${new Date().getUTCFullYear() - 1}-11-15`, dueDate: `${new Date().getUTCFullYear() + 1}-12-31` });
  expect(issued.status(), await issued.text()).toBe(201);
  const invoice = (await issued.json()).item as { _id: string; invoiceKind: string; totals: { totalExcludingTax: number } };
  expect(invoice).toMatchObject({ invoiceKind: "advance", totals: { totalExcludingTax: 20000 } });
  const final = scheduleSchema.parse(await (await send(request, "GET", schedule(), admin())).json()).item;
  expect(final.entries.find((entry) => entry._id === due?._id)).toMatchObject({ status: "issued", invoiceId: invoice._id });
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/billing/issue`, admin(), { scheduleEntryId: due?._id }), 409, "__i18n__:billing.schedule.invalidTransition");
  await expectStatus(await send(request, "POST", `${schedule()}/${due?._id}/skip`, admin()), 409, "__i18n__:billing.schedule.invalidTransition");
  const changed = final.entries.map((entry) => ({ ...entry, value: entry._id === due?._id ? 30 : entry.value }));
  await expectStatus(await send(request, "PUT", schedule(), admin(), { entries: changed }), 409, "__i18n__:billing.schedule.issuedImmutable");
});
