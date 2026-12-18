/**
 * M05/B6 (T3): GET /api/me/work and /api/me/work/today. 401; response shape (Zod, strict); the technician sees only
 * their own assignments (a colleague's assignment created for the test is absent), today's checklist of their site,
 * the supervisor's name; a recursive key scan finds no money key (/price|amount|total|cost|budget/i) for every
 * role of Alpha (even with projectFinancials) and Beta (construction off → empty construction lists); 400 on
 * invalid ranges.
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send } from "../helpers";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const person = z.object({ _id: z.string(), name: z.string(), phone: z.string().nullable() }).strict();
const workSchema = z
  .object({
    success: z.literal(true),
    range: z.object({ from: day, to: day }).strict(),
    today: day,
    construction: z.boolean(),
    assignments: z.array(
      z
        .object({
          _id: z.string(),
          role: z.enum(["supervisor", "worker"]),
          startDate: day,
          endDate: day,
          startTime: z.string().nullable(),
          departureTime: z.string().nullable(),
          instructions: z.string(),
          project: z
            .object({
              _id: z.string(),
              number: z.string(),
              name: z.string(),
              status: z.string(),
              siteAddress: z.object({ street: z.string().nullable(), postalCode: z.string().nullable(), city: z.string().nullable(), country: z.string().nullable(), notes: z.string().nullable(), label: z.string() }).strict(),
              supervisor: person.nullable(),
            })
            .strict()
            .nullable(),
        })
        .strict()
    ),
    checklists: z.array(
      z.object({ _id: z.string(), projectId: z.string(), date: day, title: z.string(), status: z.enum(["open", "completed"]), progress: z.object({ confirmed: z.number(), itemCount: z.number(), requiredMissing: z.number() }).strict() }).strict()
    ),
    tasks: z.array(z.object({ _id: z.string(), title: z.string(), status: z.string(), priority: z.string(), dueDate: z.string().nullable(), projectId: z.string().nullable(), projectNumber: z.string().nullable() }).strict()),
    absences: z.array(z.object({ _id: z.string(), type: z.string(), status: z.string(), startDate: day, endDate: day, halfDayStart: z.boolean(), halfDayEnd: z.boolean() }).strict()),
    unreadNotifications: z.number().int().min(0),
  })
  .strict();

const MONEY_KEY = /price|amount|total|cost|budget/i;

/** Every object key of the payload, at any depth (arrays included). */
function keysOf(value: unknown, path = "$", found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item, index) => keysOf(item, `${path}[${index}]`, found));
  else if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      found.push(`${path}.${key}`);
      keysOf(nested, `${path}.${key}`, found);
    }
  }
  return found;
}

const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const;

test.describe("GET /api/me/work*", () => {
  test("401 without a session", async ({ request }) => {
    expect((await send(request, "GET", "/api/me/work")).status()).toBe(401);
    expect((await send(request, "GET", "/api/me/work/today")).status()).toBe(401);
  });

  test("no money key anywhere in the payload, for every role of Alpha and Beta", async ({ request }) => {
    for (const company of [alpha, beta]) {
      for (const role of ROLES) {
        for (const url of ["/api/me/work/today", "/api/me/work"]) {
          const response = await send(request, "GET", url, as(company, role));
          await expectStatus(response, 200);
          const json = await response.json();
          const work = workSchema.parse(json);
          expect(work.construction, `${company.key} ${role}`).toBe(company.key === "alpha");
          const moneyKeys = keysOf(json).filter((key) => MONEY_KEY.test(key.split(".").pop() ?? ""));
          expect(moneyKeys, `${company.key} ${role} ${url}`).toEqual([]);
          // Universal Planning (18 Dec 2026): assignments and absences reach every sector; site checklists stay construction-only.
          if (company.key === "beta") expect(work.checklists, `${company.key} ${role} ${url}`).toEqual([]);
        }
      }
    }
  });

  test("the technician sees their own assignment, today's checklist and the supervisor, never a colleague's assignment", async ({ request }) => {
    const manager = as(alpha, "manager");
    // The business day (Luxembourg), not the UTC date: they differ around midnight.
    const { today } = workSchema.parse(await (await send(request, "GET", "/api/me/work/today", as(alpha, "technician"))).json());
    const created = await send(request, "POST", `/api/projects/${alpha.projects.inProgress}/assignments`, manager, {
      userId: alpha.users.standard_user!.id,
      startDate: today,
      endDate: today,
      instructions: `Colleague ${randomUUID()}`,
    });
    await expectStatus(created, 201);
    const colleagueAssignment = (await created.json()).item._id as string;
    try {
      const work = workSchema.parse(await (await send(request, "GET", "/api/me/work/today", as(alpha, "technician"))).json());
      const ids = work.assignments.map((assignment) => assignment._id);
      expect(ids).toContain(alpha.planning.technicianToday);
      expect(ids).not.toContain(colleagueAssignment);
      const seeded = work.assignments.find((assignment) => assignment._id === alpha.planning.technicianToday)!;
      expect(seeded.project).toMatchObject({ _id: alpha.projects.inProgress });
      expect(seeded.startTime).toMatch(/^\d{2}:\d{2}$/);
      expect(seeded.departureTime).toMatch(/^\d{2}:\d{2}$/);
      expect(work.checklists.map((checklist) => checklist._id)).toContain(alpha.checklists.today);
      expect(work.range).toEqual({ from: work.today, to: work.today });

      const colleague = workSchema.parse(await (await send(request, "GET", "/api/me/work/today", as(alpha, "standard_user"))).json());
      expect(colleague.assignments.map((assignment) => assignment._id)).toEqual(expect.arrayContaining([colleagueAssignment]));
      expect(colleague.assignments.map((assignment) => assignment._id)).not.toContain(alpha.planning.technicianToday);
    } finally {
      await expectStatus(await send(request, "DELETE", `/api/projects/${alpha.projects.inProgress}/assignments/${colleagueAssignment}`, manager), 200);
    }
  });

  test("default range today → today + 6; 400 for invalid or too long ranges", async ({ request }) => {
    const headers = as(alpha, "technician");
    const work = workSchema.parse(await (await send(request, "GET", "/api/me/work", headers)).json());
    expect(work.range.from).toBe(work.today);
    expect(Math.round((Date.parse(work.range.to) - Date.parse(work.range.from)) / 86_400_000)).toBe(6);
    await expectValidationError(await send(request, "GET", "/api/me/work?from=2026-13-01", headers), "from");
    await expectValidationError(await send(request, "GET", "/api/me/work?from=2026-12-10&to=2026-12-01", headers), "to");
    await expectValidationError(await send(request, "GET", "/api/me/work?from=2026-12-01&to=2027-01-15", headers), "to");
  });
});
