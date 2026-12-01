/**
 * M03/T3: API contract gaps of the Business Center (01-TESTING-STRATEGY §4.3), after auditing the per-module specs
 * (projects, tasks, calendar, documents, share-links, profitability, sidebar-business-center, dashboard-today) and the
 * serial feature-off block in m02-feature-flags.spec.ts (403 "Feature disabled" for every company route below).
 * This file adds, for every M03 company route and method:
 * - 401 without a session, and the external accountant refused;
 * - 403 for a role lacking the action (00-GROUND-RULES §4.1 defaults), where the per-module specs did not;
 * - 400 with the offending field path on the mutating sub-routes not yet covered;
 * - 404 for another company's id on every [id] sub-route (and no Beta data in the body);
 * - the response shapes of DELETE / revoke / email / feed-token / cron (Zod);
 * - money absent for the secretary on time entries.
 * Alpha only. Seeded records are only read, or refused before any write (validation, permission or 404 happens
 * before the repository touches them); everything created here is deleted.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { TEST_CRON_SECRET } from "../setup/test-env";
import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID, type Role } from "./helpers";

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Call = [method: Method, url: string, body?: Record<string, unknown>];

const P = alpha.projects.inProgress;
const today = () => new Date().toISOString().slice(0, 10);

/** Every company route M03 added (alpha ids). Public-token and cron routes are covered elsewhere / below. */
const ALPHA_CALLS: Call[] = [
  ["GET", "/api/projects"],
  ["POST", "/api/projects", { name: "x", clientId: alpha.clients[0] }],
  ["GET", `/api/projects/${P}`],
  ["PATCH", `/api/projects/${P}`, { name: "x" }],
  ["DELETE", `/api/projects/${alpha.projects.draft}`],
  ["POST", `/api/projects/${P}/status`, { to: "on_hold" }],
  ["GET", `/api/projects/${P}/summary`],
  ["POST", `/api/projects/${P}/links`, { type: "quote", id: alpha.quotes.draft }],
  ["DELETE", `/api/projects/${P}/links`, { type: "quote", id: alpha.quotes.accepted }],
  ["GET", `/api/projects/${P}/decisions`],
  ["POST", `/api/projects/${P}/decisions`, { title: "t", decision: "d" }],
  ["PATCH", `/api/projects/${P}/decisions/${alpha.decisions.recent}`, { title: "t" }],
  ["DELETE", `/api/projects/${P}/decisions/${alpha.decisions.recent}`],
  ["GET", `/api/projects/${P}/profitability`],
  ["GET", "/api/tasks"],
  ["POST", "/api/tasks", { title: "x" }],
  ["GET", "/api/tasks/supervision"],
  ["GET", "/api/tasks/assignees"],
  ["GET", `/api/tasks/${alpha.tasks.overdue}`],
  ["PATCH", `/api/tasks/${alpha.tasks.overdue}`, { title: "x" }],
  ["DELETE", `/api/tasks/${alpha.tasks.overdue}`],
  ["POST", `/api/tasks/${alpha.tasks.overdue}/status`, { to: "done" }],
  ["POST", `/api/tasks/${alpha.tasks.overdue}/delegate`, { toUserId: alpha.users.manager!.id }],
  ["POST", `/api/tasks/${alpha.tasks.overdue}/comments`, { body: "x" }],
  ["PATCH", `/api/tasks/${alpha.tasks.overdue}/comments/${alpha.tasks.comment}`, { body: "x" }],
  ["DELETE", `/api/tasks/${alpha.tasks.overdue}/comments/${alpha.tasks.comment}`],
  ["GET", "/api/calendar?from=2026-12-01&to=2026-12-31"],
  ["POST", "/api/calendar", { title: "x" }],
  ["PATCH", `/api/calendar/${alpha.calendar.appointment}`, { title: "x" }],
  ["DELETE", `/api/calendar/${alpha.calendar.appointment}`],
  ["GET", "/api/calendar/feed-token"],
  ["POST", "/api/calendar/feed-token"],
  ["DELETE", "/api/calendar/feed-token"],
  ["GET", "/api/documents"],
  ["POST", "/api/documents", { storageKey: "x", name: "x" }],
  ["POST", "/api/documents/upload-url", { fileName: "a.pdf", mimeType: "application/pdf", size: 10 }],
  ["GET", `/api/documents/${alpha.documents.sitePlan}`],
  ["PATCH", `/api/documents/${alpha.documents.sitePlan}`, { name: "x" }],
  ["DELETE", `/api/documents/${alpha.documents.sitePlan}`],
  ["POST", `/api/documents/${alpha.documents.sitePlan}/versions`, { storageKey: "x" }],
  ["GET", `/api/documents/${alpha.documents.sitePlan}/versions/${alpha.documents.sitePlanV1}/download`],
  ["GET", `/api/share-links?resourceType=document_version&resourceId=${alpha.documents.sitePlan}`],
  ["POST", "/api/share-links", { resourceType: "quote_pdf", resourceId: alpha.quotes.sent }],
  ["DELETE", `/api/share-links/${alpha.share.active}`],
  ["POST", `/api/share-links/${alpha.share.active}/email`, { to: ["a@example.test"], token: alpha.share.activeToken }],
  ["GET", "/api/time-entries"],
  ["POST", "/api/time-entries", { projectId: P, date: today(), hours: 1 }],
  ["PATCH", `/api/time-entries/${alpha.timeEntries.manager}`, { hours: 2 }],
  ["DELETE", `/api/time-entries/${alpha.timeEntries.manager}`],
  ["GET", "/api/profitability?groupBy=client"],
  ["PATCH", `/api/settings/users/${alpha.users.technician!.id}/cost-rate`, { hourlyCostRate: 50 }],
  ["GET", "/api/dashboard/today-tasks"],
  ["GET", "/api/dashboard/upcoming"],
  ["GET", `/api/clients/${alpha.clients[2]}/projects`],
  ["GET", "/api/sidebar"],
];

test.describe("authentication on every Business Center company route", () => {
  for (const [method, url, body] of ALPHA_CALLS) {
    test(`${method} ${url.split("?")[0]} → 401 without a session, refused for the external accountant`, async ({ request }) => {
      await expectStatus(await send(request, method, url, {}, body), 401);
      expect([401, 403]).toContain((await send(request, method, url, as(alpha, "external_accountant"), body)).status());
    });
  }
});

/** Role defaults (00-GROUND-RULES §4.1): projects view-only for secretary/technician/read_only; tasks/calendar view-only
 *  for read_only; documents view-only for technician/read_only; delete only for administrator/manager. */
const FORBIDDEN: Array<[role: Role, ...call: Call]> = [
  ["technician", "POST", `/api/projects/${P}/status`, { to: "on_hold" }],
  ["technician", "DELETE", `/api/projects/${P}/links`, { type: "quote", id: alpha.quotes.accepted }],
  ["secretary", "PATCH", `/api/projects/${P}`, { name: "x" }],
  ["technician", "PATCH", `/api/projects/${P}/decisions/${alpha.decisions.recent}`, { title: "x" }],
  ["technician", "DELETE", `/api/projects/${P}/decisions/${alpha.decisions.recent}`],
  ["read_only", "PATCH", `/api/tasks/${alpha.tasks.overdue}`, { title: "x" }],
  ["read_only", "POST", `/api/tasks/${alpha.tasks.overdue}/status`, { to: "done" }],
  ["read_only", "POST", `/api/tasks/${alpha.tasks.overdue}/delegate`, { toUserId: alpha.users.manager!.id }],
  ["read_only", "PATCH", `/api/tasks/${alpha.tasks.overdue}/comments/${alpha.tasks.comment}`, { body: "x" }],
  ["read_only", "DELETE", `/api/tasks/${alpha.tasks.overdue}/comments/${alpha.tasks.comment}`],
  ["standard_user", "DELETE", `/api/tasks/${alpha.tasks.overdue}`],
  ["read_only", "PATCH", `/api/calendar/${alpha.calendar.appointment}`, { title: "x" }],
  ["technician", "DELETE", `/api/calendar/${alpha.calendar.appointment}`],
  ["technician", "PATCH", `/api/documents/${alpha.documents.sitePlan}`, { name: "x" }],
  ["technician", "DELETE", `/api/documents/${alpha.documents.sitePlan}`],
  ["read_only", "POST", `/api/documents/${alpha.documents.sitePlan}/versions`, { storageKey: "x" }],
  // Sharing a document version needs documents:create (technician: view only); a quote needs quotes:view.
  ["technician", "GET", `/api/share-links?resourceType=quote_pdf&resourceId=${alpha.quotes.sent}`],
  ["technician", "DELETE", `/api/share-links/${alpha.share.active}`],
  ["technician", "POST", `/api/share-links/${alpha.share.active}/email`, { to: ["a@example.test"], token: alpha.share.activeToken }],
  ["technician", "PATCH", `/api/time-entries/${alpha.timeEntries.technician}`, { hours: 2 }],
  ["technician", "DELETE", `/api/time-entries/${alpha.timeEntries.technician}`],
];

test.describe("403 for roles lacking the action", () => {
  for (const [role, method, url, body] of FORBIDDEN) {
    test(`${role}: ${method} ${url.split("?")[0]} → 403`, async ({ request }) => {
      await expectStatus(await send(request, method, url, as(alpha, role), body), 403);
    });
  }
});

/** Invalid bodies on the mutating sub-routes; validation runs before the record is read, so seeded ids are safe. */
const INVALID: Array<[...call: Call, field: string]> = [
  ["DELETE", `/api/projects/${P}/links`, { type: "note", id: alpha.quotes.accepted }, "type"],
  ["PATCH", `/api/projects/${P}/decisions/${alpha.decisions.recent}`, { title: "" }, "title"],
  ["POST", `/api/tasks/${alpha.tasks.overdue}/delegate`, { toUserId: "nope" }, "toUserId"],
  ["PATCH", `/api/tasks/${alpha.tasks.overdue}/comments/${alpha.tasks.comment}`, { body: "" }, "body"],
  ["PATCH", `/api/calendar/${alpha.calendar.appointment}`, { title: "" }, "title"],
  ["PATCH", `/api/documents/${alpha.documents.sitePlan}`, { category: "secret" }, "category"],
  ["POST", `/api/documents/${alpha.documents.sitePlan}/versions`, {}, "storageKey"],
  ["GET", "/api/share-links?resourceType=quote&resourceId=x", undefined, "resourceType"],
  ["POST", `/api/share-links/${alpha.share.active}/email`, { to: ["a@example.test"] }, "token"],
  ["PATCH", `/api/time-entries/${alpha.timeEntries.manager}`, { hours: 0.3 }, "hours"],
];

test.describe("400 with the offending field", () => {
  for (const [method, url, body, field] of INVALID) {
    test(`${method} ${url.split("?")[0]} → 400 on ${field}`, async ({ request }) => {
      await expectValidationError(await send(request, method, url, as(alpha), body), field);
    });
  }
});

const BP = beta.projects.inProgress;
/** Beta ids with an Alpha administrator and a valid body: the record is not found in Alpha → 404. */
const CROSS_COMPANY: Call[] = [
  ["POST", `/api/projects/${BP}/status`, { to: "on_hold" }],
  ["GET", `/api/projects/${BP}/summary`],
  ["POST", `/api/projects/${BP}/links`, { type: "quote", id: beta.quotes.draft }],
  ["DELETE", `/api/projects/${BP}/links`, { type: "quote", id: beta.quotes.accepted }],
  ["GET", `/api/projects/${BP}/decisions`],
  ["POST", `/api/projects/${BP}/decisions`, { title: "t", decision: "d" }],
  ["PATCH", `/api/projects/${BP}/decisions/${beta.decisions.recent}`, { title: "t" }],
  ["DELETE", `/api/projects/${BP}/decisions/${beta.decisions.recent}`],
  ["PATCH", `/api/tasks/${beta.tasks.overdue}`, { title: "x" }],
  ["DELETE", `/api/tasks/${beta.tasks.overdue}`],
  ["POST", `/api/tasks/${beta.tasks.overdue}/status`, { to: "done" }],
  ["POST", `/api/tasks/${beta.tasks.overdue}/delegate`, { toUserId: alpha.users.manager!.id }],
  ["POST", `/api/tasks/${beta.tasks.overdue}/comments`, { body: "x" }],
  ["PATCH", `/api/tasks/${beta.tasks.overdue}/comments/${beta.tasks.comment}`, { body: "x" }],
  ["DELETE", `/api/tasks/${beta.tasks.overdue}/comments/${beta.tasks.comment}`],
  ["PATCH", `/api/calendar/${beta.calendar.appointment}`, { title: "x" }],
  ["DELETE", `/api/calendar/${beta.calendar.appointment}`],
  ["PATCH", `/api/documents/${beta.documents.sitePlan}`, { name: "x" }],
  ["DELETE", `/api/documents/${beta.documents.sitePlan}`],
  ["POST", `/api/documents/${beta.documents.sitePlan}/versions`, { storageKey: `companies/${alpha.id}/documents/2026/11/x.pdf` }],
  ["GET", `/api/documents/${beta.documents.sitePlan}/versions/${beta.documents.sitePlanV1}/download`],
  ["GET", `/api/documents/${alpha.documents.sitePlan}/versions/${beta.documents.sitePlanV1}/download`],
  ["GET", `/api/share-links?resourceType=document_version&resourceId=${beta.documents.sitePlan}`],
  ["POST", "/api/share-links", { resourceType: "document_version", resourceId: beta.documents.sitePlan, documentVersionId: beta.documents.sitePlanV2 }],
  ["POST", `/api/share-links/${beta.share.active}/email`, { to: ["a@example.test"], token: beta.share.activeToken }],
  ["DELETE", `/api/time-entries/${beta.timeEntries.manager}`],
  ["GET", `/api/projects/${BP}`],
  ["GET", `/api/tasks/${beta.tasks.overdue}`],
];

test.describe("404 for another company's ids", () => {
  for (const [method, url, body] of CROSS_COMPANY) {
    test(`${method} ${url.split("?")[0]} with Beta ids → 404, no Beta data`, async ({ request }) => {
      const response = await send(request, method, url, as(alpha), body);
      const text = await response.text();
      expect(response.status(), text).toBe(404);
      expect(text).not.toContain(beta.name);
      expect(text).not.toContain(beta.id);
    });
  }

  test("unknown ids on the sub-routes → 404", async ({ request }) => {
    const admin = as(alpha);
    await expectStatus(await send(request, "POST", `/api/projects/${UNKNOWN_ID}/status`, admin, { to: "on_hold" }), 404);
    await expectStatus(await send(request, "GET", `/api/projects/${UNKNOWN_ID}/summary`, admin), 404);
    await expectStatus(await send(request, "POST", `/api/tasks/${UNKNOWN_ID}/comments`, admin, { body: "x" }), 404);
    await expectStatus(await send(request, "GET", `/api/documents/${alpha.documents.sitePlan}/versions/${UNKNOWN_ID}/download`, admin), 404);
    await expectStatus(await send(request, "DELETE", `/api/calendar/${UNKNOWN_ID}`, admin), 404);
    await expectStatus(await send(request, "POST", `/api/share-links/${UNKNOWN_ID}/email`, admin, { to: ["a@example.test"], token: alpha.share.activeToken }), 404);
  });
});

// ── 2xx response shapes not asserted by the per-module specs ───────────────────────────────────────────────
const deleted = z.object({ success: z.literal(true), item: z.object({ _id: z.string() }).strict() }).strict();
const softDeleted = z.object({ success: z.literal(true), item: z.object({ _id: z.string(), deletedAt: z.string() }).strict() }).strict();

async function created(request: APIRequestContext, url: string, role: Role, body: Record<string, unknown>): Promise<string> {
  const response = await send(request, "POST", url, as(alpha, role), body);
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).item._id as string;
}

async function uploadPdf(request: APIRequestContext): Promise<string> {
  const content = "%PDF-1.4\n% T3 contract\n%%EOF\n";
  const signed = await send(request, "POST", "/api/documents/upload-url", as(alpha), { fileName: "t3.pdf", mimeType: "application/pdf", size: Buffer.byteLength(content) });
  expect(signed.status()).toBe(200);
  const { uploadUrl, storageKey } = (await signed.json()).item as { uploadUrl: string; storageKey: string };
  expect((await request.put(uploadUrl, { data: Buffer.from(content), headers: { "content-type": "application/pdf" } })).status()).toBeLessThan(300);
  return storageKey;
}

test.describe("response shapes", () => {
  test("DELETE answers { success, item: { _id } } (soft deletes also return deletedAt)", async ({ request }) => {
    const admin = as(alpha);
    const project = await created(request, "/api/projects", "administrator", { name: "T3 delete shape", clientId: alpha.clients[0] });
    expect(deleted.parse(await (await send(request, "DELETE", `/api/projects/${project}`, admin)).json()).item._id).toBe(project);

    const task = await created(request, "/api/tasks", "administrator", { title: "T3 delete shape" });
    expect(deleted.parse(await (await send(request, "DELETE", `/api/tasks/${task}`, admin)).json()).item._id).toBe(task);

    const start = new Date(Date.now() + 20 * 86_400_000);
    const event = await created(request, "/api/calendar", "administrator", { title: "T3 delete shape", start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString() });
    expect(deleted.parse(await (await send(request, "DELETE", `/api/calendar/${event}`, admin)).json()).item._id).toBe(event);

    const entry = await created(request, "/api/time-entries", "standard_user", { projectId: P, date: today(), hours: 0.25, note: "T3 delete shape" });
    expect(deleted.parse(await (await send(request, "DELETE", `/api/time-entries/${entry}`, as(alpha, "standard_user"))).json()).item._id).toBe(entry);

    const decision = await created(request, `/api/projects/${P}/decisions`, "manager", { title: "T3 delete shape", decision: "Contract" });
    expect(softDeleted.parse(await (await send(request, "DELETE", `/api/projects/${P}/decisions/${decision}`, as(alpha, "manager"))).json()).item._id).toBe(decision);

    const document = await created(request, "/api/documents", "administrator", { storageKey: await uploadPdf(request), name: "T3 delete shape", category: "other" });
    expect(softDeleted.parse(await (await send(request, "DELETE", `/api/documents/${document}`, admin)).json()).item._id).toBe(document);
  });

  test("share link revoke returns the revoked link (no token); email returns the recipient count", async ({ request }) => {
    const admin = as(alpha);
    const response = await send(request, "POST", "/api/share-links", admin, { resourceType: "quote_pdf", resourceId: alpha.quotes.sent, expiresInHours: 1 });
    expect(response.status()).toBe(201);
    const link = (await response.json()).item as { _id: string; url: string };
    const token = link.url.split("/share/")[1];
    try {
      const emailed = await send(request, "POST", `/api/share-links/${link._id}/email`, admin, { to: ["t3-a@example.test", "T3-A@example.test", "t3-b@example.test"], token });
      expect(z.object({ success: z.literal(true), item: z.object({ sent: z.literal(2) }).strict() }).strict().parse(await emailed.json()).item.sent).toBe(2);
    } finally {
      const revoked = await send(request, "DELETE", `/api/share-links/${link._id}`, admin);
      expect(revoked.status()).toBe(200);
      const body = z
        .object({
          success: z.literal(true),
          item: z.object({ _id: z.string(), companyId: z.string(), status: z.literal("revoked"), revokedAt: z.string(), downloadCount: z.number() }).passthrough(),
        })
        .strict()
        .parse(await revoked.json());
      expect(body.item._id).toBe(link._id);
      expect(JSON.stringify(body)).not.toContain(token);
      expect(JSON.stringify(body)).not.toContain("tokenHash");
    }
  });

  test("feed-token status shape, never the token (administrator's seeded feed; other roles' tokens are used by parallel specs)", async ({ request }) => {
    const statusSchema = z.object({ success: z.literal(true), item: z.object({ active: z.boolean(), createdAt: z.string().nullable() }).strict() }).strict();
    const response = await send(request, "GET", "/api/calendar/feed-token", as(alpha));
    const text = await response.text();
    expect(statusSchema.parse(JSON.parse(text)).item.active).toBe(true);
    expect(text).not.toContain(alpha.calendar.feedToken);
  });

  test("GET /api/clients/[id]/projects shape", async ({ request }) => {
    const body = z
      .object({
        success: z.literal(true),
        items: z.array(z.object({ _id: z.string(), number: z.string(), name: z.string(), status: z.string(), clientId: z.string() }).passthrough()),
        pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict(),
      })
      .strict()
      .parse(await (await send(request, "GET", `/api/clients/${alpha.clients[2]}/projects`, as(alpha))).json());
    expect(body.items.every((item) => item.clientId === alpha.clients[2])).toBe(true);
  });
});

test.describe("money absent without projectFinancials", () => {
  test("secretary: time entries carry no cost fields", async ({ request }) => {
    const response = await send(request, "GET", `/api/time-entries?projectId=${P}&limit=100`, as(alpha, "secretary"));
    expect(response.status()).toBe(200);
    const text = await response.text();
    expect(text).not.toMatch(/costRateSnapshot|"cost"|hourlyCostRate|amountExclTax/);
  });

  test("secretary and technician: project detail carries no amounts; the technician's task neither", async ({ request }) => {
    for (const role of ["secretary", "technician"] as const) {
      const project = await send(request, "GET", `/api/projects/${P}`, as(alpha, role));
      expect(project.status()).toBe(200);
      expect(await project.text()).not.toMatch(/amountExclTax|ExclTax|costRate/);
    }
    // M03-D16: the secretary (no tasks:manage) only sees tasks assigned to / created by them, so the technician reads it.
    const task = await send(request, "GET", `/api/tasks/${alpha.tasks.overdue}`, as(alpha, "technician"));
    expect(task.status()).toBe(200);
    expect(await task.text()).not.toMatch(/ExclTax|IncludingTax|ExcludingTax|costRate/);
  });
});

test.describe("GET|POST /api/cron/calendar-reminders (cron)", () => {
  test("401 without or with a wrong secret", async ({ request }) => {
    for (const method of ["GET", "POST"] as const) {
      await expectStatus(await send(request, method, "/api/cron/calendar-reminders"), 401);
      await expectStatus(await send(request, method, "/api/cron/calendar-reminders", { authorization: "Bearer wrong" }), 401);
      await expectStatus(await send(request, method, "/api/cron/calendar-reminders", { cookie: as(alpha).cookie }), 401);
    }
  });

  test("200 with the secret (Bearer or x-cron-secret): run totals", async ({ request }) => {
    const totals = z
      .object({
        locked: z.boolean(),
        skippedLocked: z.boolean(),
        eventReminders: z.number(),
        inApp: z.number(),
        emails: z.number(),
        dueSoon: z.number(),
        overdue: z.number(),
        failed: z.literal(0),
      })
      .passthrough();
    const schema = z.object({ success: z.literal(true), totals }).strict();
    schema.parse(await (await send(request, "GET", "/api/cron/calendar-reminders", { authorization: `Bearer ${TEST_CRON_SECRET}` })).json());
    schema.parse(await (await send(request, "POST", "/api/cron/calendar-reminders", { "x-cron-secret": TEST_CRON_SECRET })).json());
  });
});
