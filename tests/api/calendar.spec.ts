/**
 * M03/B3: API contract of /api/calendar and /api/calendar/feed-token (01-TESTING-STRATEGY §4.3). Alpha only; events
 * created here are deleted; feed tokens are created/revoked for the read-only user only (the administrator's seeded
 * token is used by the security spec). Feature-off checks live in m02-feature-flags.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const from = new Date(Date.now() - DAY).toISOString();
const to = new Date(Date.now() + 31 * DAY).toISOString();
const RANGE = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

const itemSchema = z
  .object({
    id: z.string(),
    source: z.enum(["event", "quote_expiry", "invoice_due", "task_due", "supplier_payment_due", "follow_up", "project_start", "project_end"]),
    title: z.string(),
    start: z.string(),
    end: z.string(),
    allDay: z.boolean(),
    link: z.string().startsWith("/"),
    color: z.string(),
    readOnly: z.boolean(),
    recordId: z.string(),
  })
  .passthrough();
const feedSchema = z
  .object({ success: z.literal(true), items: z.array(itemSchema), sources: z.array(z.string()), range: z.object({ from: z.string(), to: z.string() }).strict() })
  .strict();
const eventSchema = z
  .object({ success: z.literal(true), item: z.object({ _id: z.string(), companyId: z.string(), title: z.string(), start: z.string(), end: z.string(), createdBy: z.string() }).passthrough() })
  .strict();

test.describe("GET /api/calendar", () => {
  test("401 / 403 external accountant / 400 range > 92 days, reversed or unknown source", async ({ request }) => {
    await expectStatus(await send(request, "GET", `/api/calendar?${RANGE}`), 401);
    expect([401, 403]).toContain((await send(request, "GET", `/api/calendar?${RANGE}`, as(alpha, "external_accountant"))).status());
    await expectValidationError(await send(request, "GET", "/api/calendar?from=2026-12-01&to=2027-03-15", as(alpha)), "to");
    await expectValidationError(await send(request, "GET", "/api/calendar?from=2026-12-10&to=2026-12-01", as(alpha)), "to");
    await expectValidationError(await send(request, "GET", `/api/calendar?${RANGE}&sources=birthdays`, as(alpha)), "sources.0");
  });

  test("administrator sees seeded appointments and task deadlines; technician only theirs, without invoices", async ({ request }) => {
    const admin = feedSchema.parse(await (await send(request, "GET", `/api/calendar?${RANGE}`, as(alpha))).json());
    const adminIds = admin.items.map((item) => item.recordId);
    expect(adminIds).toEqual(expect.arrayContaining([alpha.calendar.appointment, alpha.calendar.siteVisit, alpha.calendar.meeting, alpha.tasks.upcoming]));
    expect(JSON.stringify(admin)).not.toMatch(/ExclTax|ExcludingTax|IncludingTax|Cents/);

    const technician = feedSchema.parse(await (await send(request, "GET", `/api/calendar?${RANGE}`, as(alpha, "technician"))).json());
    const techIds = technician.items.map((item) => item.recordId);
    expect(techIds).toEqual(expect.arrayContaining([alpha.calendar.appointment, alpha.calendar.siteVisit, alpha.tasks.dueToday]));
    expect(techIds).not.toContain(alpha.calendar.meeting);
    expect(techIds).not.toContain(alpha.tasks.upcoming);
    expect(technician.sources).not.toContain("invoice_due");
    expect(technician.items.find((item) => item.recordId === alpha.calendar.appointment)?.readOnly).toBe(true);
  });

  test("projectId (M03-D59): only the project's items; 400 invalid; 404 other company or not visible", async ({ request }) => {
    const project = feedSchema.parse(await (await send(request, "GET", `/api/calendar?${RANGE}&projectId=${alpha.projects.inProgress}`, as(alpha))).json());
    const ids = project.items.map((item) => item.recordId);
    expect(ids).toContain(alpha.calendar.siteVisit);
    expect(ids).not.toContain(alpha.calendar.appointment);
    expect(ids).not.toContain(alpha.tasks.upcoming);
    expect(project.sources).not.toContain("follow_up");
    await expectValidationError(await send(request, "GET", `/api/calendar?${RANGE}&projectId=nope`, as(alpha)), "projectId");
    await expectStatus(await send(request, "GET", `/api/calendar?${RANGE}&projectId=${beta.projects.inProgress}`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/calendar?${RANGE}&projectId=${UNKNOWN_ID}`, as(alpha)), 404);
    // The technician is not on the draft project's team.
    await expectStatus(await send(request, "GET", `/api/calendar?${RANGE}&projectId=${alpha.projects.draft}`, as(alpha, "technician")), 404);
  });
});

test.describe("POST / PATCH / DELETE /api/calendar[/id]", () => {
  test("validation, permissions, ownership, cross-company 404", async ({ request }) => {
    const start = new Date(Date.now() + 10 * DAY);
    const body = { title: "API contract appointment", start: start.toISOString(), end: new Date(start.getTime() + 3600_000).toISOString(), attendeeUserIds: [alpha.users.technician!.id] };
    await expectStatus(await send(request, "POST", "/api/calendar", {}, body), 401);
    await expectStatus(await send(request, "POST", "/api/calendar", as(alpha, "read_only"), body), 403);
    await expectValidationError(await send(request, "POST", "/api/calendar", as(alpha), { ...body, end: new Date(start.getTime() - 1).toISOString() }), "end");
    await expectValidationError(await send(request, "POST", "/api/calendar", as(alpha), { ...body, reminders: [{ minutesBefore: 50000, channels: ["in_app"] }] }), "reminders.0.minutesBefore");
    await expectValidationError(await send(request, "POST", "/api/calendar", as(alpha), { ...body, attendeeUserIds: [beta.users.technician!.id] }), "attendeeUserIds");

    const created = eventSchema.parse(await (await send(request, "POST", "/api/calendar", as(alpha), { ...body, companyId: beta.id, createdBy: beta.ownerUserId })).json()).item;
    try {
      expect(created.companyId).toBe(alpha.id);
      expect(created.createdBy).toBe(alpha.users.administrator!.id);
      await expectStatus(await send(request, "PATCH", `/api/calendar/${created._id}`, as(alpha, "technician"), { title: "Mine now" }), 403);
      await expectStatus(await send(request, "DELETE", `/api/calendar/${created._id}`, as(alpha, "technician")), 403);
      await expectStatus(await send(request, "PATCH", `/api/calendar/${created._id}`, as(beta), { title: "x" }), 404);
      await expectStatus(await send(request, "PATCH", `/api/calendar/${UNKNOWN_ID}`, as(alpha), { title: "x" }), 404);
      const patched = eventSchema.parse(await (await send(request, "PATCH", `/api/calendar/${created._id}`, as(alpha), { title: "Renamed appointment" })).json());
      expect(patched.item.title).toBe("Renamed appointment");
    } finally {
      await send(request, "DELETE", `/api/calendar/${created._id}`, as(alpha));
    }
    await expectStatus(await send(request, "PATCH", `/api/calendar/${created._id}`, as(alpha), { title: "gone" }), 404);
  });
});

test.describe("/api/calendar/feed-token", () => {
  test("status → create (URL once) → ICS 200 → revoke → ICS 404", async ({ request }) => {
    const user = as(alpha, "read_only");
    await expectStatus(await send(request, "POST", "/api/calendar/feed-token"), 401);
    const created = await send(request, "POST", "/api/calendar/feed-token", user);
    expect(created.status()).toBe(201);
    const { url } = z.object({ success: z.literal(true), item: z.object({ url: z.string(), createdAt: z.string() }).strict() }).strict().parse(await created.json()).item;
    expect(url).toMatch(/\/api\/calendar\/ics\/[A-Za-z0-9_-]{43}$/);
    const status = await (await send(request, "GET", "/api/calendar/feed-token", user)).json();
    expect(status.item.active).toBe(true);
    expect(JSON.stringify(status)).not.toContain(url.split("/").pop());

    const path = new URL(url).pathname;
    const ics = await send(request, "GET", path);
    expect(ics.status()).toBe(200);
    expect(ics.headers()["content-type"]).toContain("text/calendar");
    expect(ics.headers()["cache-control"]).toBe("private, max-age=900");
    expect(await ics.text()).toMatch(/^BEGIN:VCALENDAR\r\n/);

    expect((await (await send(request, "DELETE", "/api/calendar/feed-token", user)).json()).item.revoked).toBe(true);
    await expectStatus(await send(request, "GET", path), 404);
    expect((await (await send(request, "GET", "/api/calendar/feed-token", user)).json()).item.active).toBe(false);
  });
});
