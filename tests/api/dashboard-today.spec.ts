/**
 * M03/B7: GET /api/dashboard/today-tasks, GET /api/dashboard/upcoming and GET /api/clients/[id]/projects (Alpha).
 * Feature-off checks live in m02-feature-flags.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, send, UNKNOWN_ID } from "./helpers";

const todaySchema = z
  .object({
    success: z.literal(true),
    items: z.array(z.object({ _id: z.string(), title: z.string(), status: z.enum(["todo", "in_progress", "blocked"]), overdue: z.boolean(), dueDate: z.string() }).passthrough()).max(10),
    total: z.number(),
  })
  .strict();
const upcomingSchema = z
  .object({
    success: z.literal(true),
    items: z.array(z.object({ id: z.string(), source: z.string(), title: z.string(), start: z.string(), end: z.string(), allDay: z.boolean(), link: z.string() }).passthrough()).max(15),
    total: z.number(),
    range: z.object({ from: z.string(), to: z.string() }).strict(),
  })
  .strict();
const MONEY = /Excl|Incl|amount|price|cost|"total[A-Z]/;

test.describe("/api/dashboard/today-tasks + /api/dashboard/upcoming", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/dashboard/today-tasks", {}), 401);
    await expectStatus(await send(request, "GET", "/api/dashboard/upcoming", {}), 401);
  });

  test("today-tasks: the technician's seeded overdue + due-today tasks, oldest first, no money", async ({ request }) => {
    const body = todaySchema.parse(await (await send(request, "GET", "/api/dashboard/today-tasks", as(alpha, "technician"))).json());
    const ids = body.items.map((item) => item._id);
    expect(ids).toContain(alpha.tasks.overdue);
    expect(ids).toContain(alpha.tasks.dueToday);
    expect(ids).not.toContain(alpha.tasks.done);
    expect(ids.indexOf(alpha.tasks.overdue)).toBeLessThan(ids.indexOf(alpha.tasks.dueToday));
    expect(body.items.find((item) => item._id === alpha.tasks.overdue)!.overdue).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(MONEY);
    expect(JSON.stringify(body)).not.toContain(beta.tasks.overdue);
  });

  test("upcoming: next 7 days for me (seeded appointment tomorrow + site visit), sorted, no money", async ({ request }) => {
    const body = upcomingSchema.parse(await (await send(request, "GET", "/api/dashboard/upcoming", as(alpha, "technician"))).json());
    const ids = body.items.map((item) => item.id);
    expect(ids).toContain(`event-${alpha.calendar.appointment}`);
    expect(ids).toContain(`event-${alpha.calendar.siteVisit}`);
    expect(ids).not.toContain(`event-${alpha.calendar.meeting}`); // admin-only meeting
    const starts = body.items.map((item) => Date.parse(item.start));
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(JSON.stringify(body)).not.toMatch(MONEY);
  });
});

test.describe("/api/clients/[id]/projects", () => {
  test("401 / 404 cross-company and unknown / technician sees only team projects / admin sees money", async ({ request }) => {
    const url = `/api/clients/${alpha.clients[2]}/projects`;
    await expectStatus(await send(request, "GET", url, {}), 401);
    await expectStatus(await send(request, "GET", `/api/clients/${beta.clients[2]}/projects`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/clients/${UNKNOWN_ID}/projects`, as(alpha)), 404);
    const admin = await (await send(request, "GET", url, as(alpha))).json();
    expect(admin.items.map((item: { _id: string }) => item._id)).toContain(alpha.projects.inProgress);
    expect(admin.pagination).toMatchObject({ page: 1, limit: 20 });
    expect(JSON.stringify(admin)).toContain("amountExclTax");
    const technician = await (await send(request, "GET", url, as(alpha, "technician"))).json();
    expect(technician.items.map((item: { _id: string }) => item._id)).toEqual([alpha.projects.inProgress]);
    expect(JSON.stringify(technician)).not.toContain("amountExclTax");
    const completed = await (await send(request, "GET", `/api/clients/${alpha.clients[1]}/projects`, as(alpha, "technician"))).json();
    expect(completed.items).toEqual([]);
  });
});
