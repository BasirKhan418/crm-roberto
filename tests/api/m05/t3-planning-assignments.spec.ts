/**
 * M05/T3: GET /api/planning and the dated assignments (GET|POST /api/projects/[id]/assignments, PATCH|DELETE
 * …/[assignmentId]) on Alpha (construction ON): full response shapes (strict Zod), money absent for every role
 * (recursive key scan + the documented KPI `totals`), the 30 s cache (miss → hit, x-no-cache, invalidation on an
 * assignment write), 400 field paths, 404 for unknown / Beta / mismatched ids, double bookings refused (409 with the
 * conflicts, Universal Planning P05) while two jobs the same day at different hours stay allowed, soft delete.
 * Role matrix + 401: t3-role-matrix.spec.ts; Beta feature off: m02-feature-flags.spec.ts.
 * Uses two draft projects of its own (deleted afterwards) and far-future days (2044); never the seeded assignment.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const iso = z.string().datetime();
const ref = z.object({ id: z.string(), name: z.string() }).strict();

const planningSchema = z
  .object({
    success: z.literal(true),
    range: z.object({ from: day, to: day, granularity: z.enum(["day", "week", "month"]), today: day }).strict(),
    buckets: z.array(z.object({ start: day, end: day, label: z.string() }).strict()),
    projects: z.array(
      z
        .object({
          id: z.string(),
          number: z.string(),
          name: z.string(),
          status: z.string(),
          clientName: z.string().nullable(),
          siteCity: z.string().nullable(),
          supervisor: ref.nullable(),
          startDate: day.nullable(),
          endDate: day.nullable(),
          progressPercent: z.number().min(0).max(100),
          isLate: z.boolean(),
          upcoming: z.boolean(),
          assignedCountByBucket: z.array(z.number().int().min(0)),
          lane: z.number().int().min(0),
        })
        .strict()
    ),
    people: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          jobTitle: z.string().nullable(),
          availabilityByBucket: z.array(z.enum(["available", "assigned", "absent", "partial"])),
          absenceTypeByBucket: z.array(z.string().nullable()),
          absenceStatusByBucket: z.array(z.enum(["approved", "pending"]).nullable()),
          assignmentsByBucket: z.array(z.array(z.string())),
          // Test report v3 I19: the sites whose team this person is on, per day.
          teamByBucket: z.array(z.array(z.string())),
        })
        .strict()
    ),
    // Test report v3 I19: every site someone can be planned on (the assign dialog), whatever the filters.
    assignableSites: z.array(z.object({ id: z.string(), number: z.string(), name: z.string(), startDate: day.nullable() }).strict()),
    projectLabels: z.record(z.string(), z.object({ number: z.string(), name: z.string() }).strict()),
    totals: z.object({ activeSites: z.number().int(), upcomingSites: z.number().int(), assignedEmployees: z.number().int(), absentToday: z.number().int(), availableToday: z.number().int() }).strict(),
  })
  .strict();

const assignmentSchema = z
  .object({
    _id: z.string(),
    projectId: z.string(),
    userId: z.string(),
    user: z.object({ _id: z.string(), name: z.string() }).strict().nullable(),
    role: z.enum(["supervisor", "worker"]),
    startDate: day,
    endDate: day,
    startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
    departureTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
    endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
    intervention: z.string(),
    teamId: z.string().nullable(),
    batchId: z.string().nullable(),
    instructions: z.string(),
    createdAt: iso.nullable(),
    updatedAt: iso.nullable(),
  })
  .strict();
const warningSchema = z.object({ code: z.literal("double_booked"), assignmentId: z.string(), projectId: z.string(), projectNumber: z.string(), projectName: z.string(), startDate: day, endDate: day }).strict();
const writeSchema = z.object({ success: z.literal(true), item: assignmentSchema, warnings: z.array(warningSchema) }).strict();
const listSchema = z.object({ success: z.literal(true), items: z.array(assignmentSchema), total: z.number().int() }).strict();

/** Money keys (the planning's KPI object `totals` holds counters, checked separately by the strict schema). */
const MONEY_KEY = /price|amount|cost|budget|contract/i;
function keysOf(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => keysOf(item, found));
  else if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      found.push(key);
      keysOf(nested, found);
    }
  }
  return found;
}

function addDays(value: string, days: number): string {
  return new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const D1 = "2044-03-07";
const D2 = "2044-03-11";
const manager = () => as(alpha, "manager");
const projects: string[] = [];
const assignments: Array<{ projectId: string; id: string }> = [];

async function draftProject(request: APIRequestContext): Promise<string> {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 planning ${randomUUID()}`, clientId: alpha.clients[0], supervisorId: alpha.users.manager!.id });
  expect(response.status(), await response.text()).toBe(201);
  const id = (await response.json()).item._id as string;
  projects.push(id);
  return id;
}

async function assign(request: APIRequestContext, projectId: string, body: Record<string, unknown>) {
  const response = await send(request, "POST", `/api/projects/${projectId}/assignments`, manager(), body);
  expect(response.status(), await response.text()).toBe(201);
  const parsed = writeSchema.parse(await response.json());
  assignments.push({ projectId, id: parsed.item._id });
  return parsed;
}

test.describe.configure({ mode: "serial" });

test.afterAll(async ({ request }) => {
  for (const row of assignments) await send(request, "DELETE", `/api/projects/${row.projectId}/assignments/${row.id}`, manager());
  for (const id of projects) await send(request, "DELETE", `/api/projects/${id}`, as(alpha));
});

test.describe("GET /api/planning", () => {
  test("week view: full shape, the seeded site and the technician planned today, no money key for any role", async ({ request }) => {
    const { today } = (await (await send(request, "GET", "/api/me/work/today", as(alpha, "technician"))).json()) as { today: string };
    const url = `/api/planning?from=${today}&to=${addDays(today, 6)}&granularity=week`;
    for (const role of ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const) {
      const response = await send(request, "GET", url, as(alpha, role));
      await expectStatus(response, 200);
      expect(["hit", "miss"]).toContain(response.headers()["x-planning-cache"]);
      const json = await response.json();
      const planning = planningSchema.parse(json);
      expect(planning.range).toEqual({ from: today, to: addDays(today, 6), granularity: "week", today });
      expect(planning.buckets.map((bucket) => bucket.start)).toEqual(Array.from({ length: 7 }, (_, index) => addDays(today, index)));
      const site = planning.projects.find((project) => project.id === alpha.projects.inProgress);
      expect(site, role).toBeDefined();
      expect(site!.assignedCountByBucket).toHaveLength(7);
      expect(site!.assignedCountByBucket[0]).toBeGreaterThanOrEqual(1);
      const technician = planning.people.find((person) => person.id === alpha.users.technician!.id);
      expect(technician!.assignmentsByBucket[0]).toContain(alpha.projects.inProgress);
      expect(technician!.availabilityByBucket[0]).toBe("assigned");
      expect(planning.people.some((person) => person.id === alpha.users.external_accountant?.id)).toBe(false);
      const money = keysOf(json).filter((key) => MONEY_KEY.test(key));
      expect(money, `${role} money keys`).toEqual([]);
    }
  });

  test("day and month granularities: bucket count = days of the range", async ({ request }) => {
    const dayView = planningSchema.parse(await (await send(request, "GET", "/api/planning?from=2044-03-07&to=2044-03-07&granularity=day", manager())).json());
    expect(dayView.buckets).toHaveLength(1);
    const month = planningSchema.parse(await (await send(request, "GET", "/api/planning?from=2044-02-01&to=2044-03-13&granularity=month", manager())).json());
    expect(month.buckets).toHaveLength(42);
    expect(month.people.every((person) => person.availabilityByBucket.length === 42)).toBe(true);
  });

  test("cache: miss then hit for the same query, an assignment write invalidates; test-only overrides work on the test server", async ({ request }) => {
    const projectId = await draftProject(request);
    const url = `/api/planning?from=${D1}&to=${D2}&granularity=week&search=${randomUUID()}`;
    const first = await send(request, "GET", url, manager());
    expect(first.headers()["x-planning-cache"]).toBe("miss");
    // Other specs write in parallel (each write clears the company's entries): poll until two reads in a row hit.
    await expect
      .poll(async () => {
        await send(request, "GET", url, manager());
        return (await send(request, "GET", url, manager())).headers()["x-planning-cache"];
      })
      .toBe("hit");
    // Test-only overrides work on the test server (ENABLE_TEST_ROUTES=1, M05-D39): x-no-cache bypasses the cache, asOf
    // moves "today".
    expect((await send(request, "GET", url, { ...manager(), "x-no-cache": "1" })).headers()["x-planning-cache"]).toBe("miss");
    expect(planningSchema.parse(await (await send(request, "GET", `${url}&asOf=2044-03-08`, manager())).json()).range.today).toBe("2044-03-08");

    await assign(request, projectId, { userId: alpha.users.secretary!.id, startDate: D1, endDate: D1 });
    expect((await send(request, "GET", url, manager())).headers()["x-planning-cache"]).toBe("miss");
  });

  test("400 with the offending field", async ({ request }) => {
    const headers = manager();
    await expectValidationError(await send(request, "GET", "/api/planning?to=2044-03-07&granularity=week", headers), "from");
    await expectValidationError(await send(request, "GET", "/api/planning?from=2044-03-07&to=2044-03-07&granularity=year", headers), "granularity");
    await expectValidationError(await send(request, "GET", "/api/planning?from=2044-03-07&to=2044-03-06&granularity=week", headers), "to");
    await expectValidationError(await send(request, "GET", "/api/planning?from=2044-03-07&to=2044-03-14&granularity=week", headers), "to");
    await expectValidationError(await send(request, "GET", "/api/planning?from=2044-03-07&to=2044-03-08&granularity=day", headers), "to");
    await expectValidationError(await send(request, "GET", "/api/planning?from=2044-02-01&to=2044-03-14&granularity=month", headers), "to");
    await expectValidationError(await send(request, "GET", "/api/planning?from=2044-02-30&to=2044-03-01&granularity=week", headers), "from");
    await expectValidationError(await send(request, "GET", `/api/planning?from=${D1}&to=${D2}&granularity=week&supervisorId=nope`, headers), "supervisorId");
    await expectValidationError(await send(request, "GET", `/api/planning?from=${D1}&to=${D2}&granularity=week&status=sleeping`, headers), "status");
    await expectValidationError(await send(request, "GET", `/api/planning?from=${D1}&to=${D2}&granularity=week&search=${"x".repeat(101)}`, headers), "search");
  });
});

test.describe("assignments", () => {
  test("lifecycle: create (201, full shape) → list → filter → patch → delete (soft, then 404)", async ({ request }) => {
    const projectId = await draftProject(request);
    const created = await assign(request, projectId, { userId: alpha.users.standard_user!.id, role: "supervisor", startDate: D1, endDate: D2, startTime: "07:30", departureTime: "06:45", instructions: "Gate code 1234" });
    expect(created.item).toMatchObject({ projectId, userId: alpha.users.standard_user!.id, user: { _id: alpha.users.standard_user!.id }, role: "supervisor", startDate: D1, endDate: D2, startTime: "07:30", departureTime: "06:45", instructions: "Gate code 1234" });
    expect(created.warnings).toEqual([]);
    const id = created.item._id;

    for (const role of ["technician", "read_only"] as const) {
      const listed = listSchema.parse(await (await send(request, "GET", `/api/projects/${projectId}/assignments`, as(alpha, role))).json());
      expect(listed.items.map((item) => item._id), role).toEqual([id]);
      expect(listed.total).toBe(1);
    }
    const outside = listSchema.parse(await (await send(request, "GET", `/api/projects/${projectId}/assignments?from=2044-03-12&to=2044-03-31`, manager())).json());
    expect(outside.items).toEqual([]);
    const inside = listSchema.parse(await (await send(request, "GET", `/api/projects/${projectId}/assignments?from=${D2}&to=${D2}`, manager())).json());
    expect(inside.items.map((item) => item._id)).toEqual([id]);

    const patched = await send(request, "PATCH", `/api/projects/${projectId}/assignments/${id}`, manager(), { role: "worker", startTime: "", departureTime: null, instructions: "Updated", endDate: "2044-03-08" });
    await expectStatus(patched, 200);
    expect(writeSchema.parse(await patched.json()).item).toMatchObject({ _id: id, role: "worker", startTime: null, departureTime: null, instructions: "Updated", startDate: D1, endDate: "2044-03-08" });

    const deleted = await send(request, "DELETE", `/api/projects/${projectId}/assignments/${id}`, manager());
    await expectStatus(deleted, 200);
    expect(await deleted.json()).toEqual({ success: true, item: { _id: id } });
    await expectStatus(await send(request, "DELETE", `/api/projects/${projectId}/assignments/${id}`, manager()), 404, "__i18n__:planning.errors.assignmentNotFound");
    await expectStatus(await send(request, "PATCH", `/api/projects/${projectId}/assignments/${id}`, manager(), { instructions: "x" }), 404, "__i18n__:planning.errors.assignmentNotFound");
    expect(listSchema.parse(await (await send(request, "GET", `/api/projects/${projectId}/assignments`, manager())).json()).items).toEqual([]);
  });

  test("the same person on two sites at the same hours → 409 with the conflicts; different hours the same day → 201", async ({ request }) => {
    const first = await draftProject(request);
    const second = await draftProject(request);
    const user = alpha.users.secretary!;
    const a = await assign(request, first, { userId: user.id, startDate: "2044-04-04", endDate: "2044-04-06" });
    // Whole working days overlapping on the 6th: refused, nothing created, the conflict names the person and the site.
    const refused = await send(request, "POST", `/api/projects/${second}/assignments`, manager(), { userId: user.id, startDate: "2044-04-06", endDate: "2044-04-08" });
    await expectStatus(refused, 409, "__i18n__:planner.errors.conflict");
    const conflicts = ((await refused.json()) as { conflicts: Array<Record<string, string>> }).conflicts;
    expect(conflicts).toEqual([expect.objectContaining({ resourceType: "person", resourceId: user.id, resourceName: user.name, source: "assignment", sourceId: a.item._id })]);
    expect(listSchema.parse(await (await send(request, "GET", `/api/projects/${second}/assignments`, manager())).json()).items).toEqual([]);

    // Morning on the first site, afternoon on the second, the same day: allowed (P05), with an informative warning.
    const morning = await assign(request, first, { userId: alpha.users.technician!.id, startDate: "2044-04-11", endDate: "2044-04-11", startTime: "08:00", endTime: "12:00" });
    expect(morning.warnings).toEqual([]);
    const afternoon = await assign(request, second, { userId: alpha.users.technician!.id, startDate: "2044-04-11", endDate: "2044-04-11", startTime: "13:00", endTime: "16:00" });
    expect(afternoon.warnings).toEqual([expect.objectContaining({ code: "double_booked", assignmentId: morning.item._id, projectId: first })]);
    // Moving the afternoon over the morning is refused too; moving it to another day removes the warning.
    await expectStatus(await send(request, "PATCH", `/api/projects/${second}/assignments/${afternoon.item._id}`, manager(), { startTime: "11:00" }), 409, "__i18n__:planner.errors.conflict");
    const moved = writeSchema.parse(await (await send(request, "PATCH", `/api/projects/${second}/assignments/${afternoon.item._id}`, manager(), { startDate: "2044-04-12", endDate: "2044-04-12" })).json());
    expect(moved.warnings).toEqual([]);
  });

  test("400 with the offending field (body and query)", async ({ request }) => {
    const projectId = await draftProject(request);
    const url = `/api/projects/${projectId}/assignments`;
    // A day of its own: the secretary is already planned on D1 by an earlier test, and a double booking is now refused (P05).
    const DAY = "2044-05-16";
    const valid = { userId: alpha.users.secretary!.id, startDate: DAY, endDate: DAY };
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...valid, userId: "nope" }, "userId"],
      [{ ...valid, userId: undefined }, "userId"],
      [{ ...valid, startDate: "07/03/2044" }, "startDate"],
      [{ ...valid, endDate: "2044-05-15" }, "endDate"],
      [{ ...valid, endDate: "2045-05-17" }, "endDate"],
      [{ ...valid, startTime: "25:00" }, "startTime"],
      [{ ...valid, departureTime: "7h" }, "departureTime"],
      [{ ...valid, role: "boss" }, "role"],
      [{ ...valid, instructions: "x".repeat(4001) }, "instructions"],
      // Another company's member, the external accountant: not assignable (repository check, same error shape).
      [{ ...valid, userId: beta.users.technician!.id }, "userId"],
      [{ ...valid, userId: alpha.users.external_accountant!.id }, "userId"],
      [{ ...valid, userId: UNKNOWN_ID }, "userId"],
    ];
    for (const [body, field] of cases) await expectValidationError(await send(request, "POST", url, manager(), body), field);
    await expectValidationError(await send(request, "GET", `${url}?from=2044-13-01`, manager()), "from");
    await expectValidationError(await send(request, "GET", `${url}?from=${D2}&to=${D1}`, manager()), "to");

    const { item } = await assign(request, projectId, valid);
    const one = `${url}/${item._id}`;
    await expectValidationError(await send(request, "PATCH", one, manager(), { startDate: D2, endDate: D1 }), "endDate");
    await expectValidationError(await send(request, "PATCH", one, manager(), { startTime: "7:61" }), "startTime");
    // Only the end, before the stored start: refused by the repository with the same shape.
    await expectValidationError(await send(request, "PATCH", one, manager(), { endDate: "2044-03-01" }), "endDate");
  });

  test("404 for unknown, malformed, Beta and mismatched ids", async ({ request }) => {
    const first = await draftProject(request);
    const second = await draftProject(request);
    const { item } = await assign(request, first, { userId: alpha.users.secretary!.id, startDate: "2044-05-02", endDate: "2044-05-02" });
    const body = { userId: alpha.users.secretary!.id, startDate: D1, endDate: D1 };
    for (const project of [UNKNOWN_ID, "not-an-id", beta.projects.inProgress]) {
      await expectStatus(await send(request, "GET", `/api/projects/${project}/assignments`, manager()), 404, "__i18n__:planning.errors.projectNotFound");
      await expectStatus(await send(request, "POST", `/api/projects/${project}/assignments`, manager(), body), 404, "__i18n__:planning.errors.projectNotFound");
      await expectStatus(await send(request, "PATCH", `/api/projects/${project}/assignments/${item._id}`, manager(), { instructions: "x" }), 404);
      await expectStatus(await send(request, "DELETE", `/api/projects/${project}/assignments/${item._id}`, manager()), 404);
    }
    // An assignment addressed through another project of the same company, or Beta's assignment through Alpha's project.
    for (const [project, assignment] of [[second, item._id], [first, beta.planning.technicianToday], [first, UNKNOWN_ID], [first, "nope"]]) {
      await expectStatus(await send(request, "PATCH", `/api/projects/${project}/assignments/${assignment}`, manager(), { instructions: "x" }), 404, "__i18n__:planning.errors.assignmentNotFound");
      await expectStatus(await send(request, "DELETE", `/api/projects/${project}/assignments/${assignment}`, manager()), 404, "__i18n__:planning.errors.assignmentNotFound");
    }
    const still = listSchema.parse(await (await send(request, "GET", `/api/projects/${first}/assignments`, manager())).json());
    expect(still.items.map((row) => [row._id, row.instructions])).toEqual([[item._id, ""]]);
  });
});
