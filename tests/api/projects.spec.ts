/**
 * M03/B1: API contract of /api/projects (01-TESTING-STRATEGY §4.3). Alpha only; projects created here are
 * deleted at the end (draft → soft delete). Seeded projects: inProgress (team: technician + standard user,
 * budget 25 000), draft, completed. Feature-off checks live in m02-feature-flags.spec.ts (Beta, serial).
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "./helpers";

const person = z.object({ _id: z.string(), name: z.string() }).strict();
const projectSchema = z
  .object({
    _id: z.string(),
    companyId: z.string(),
    number: z.string().regex(/^PRJ-\d{4}-\d{3,}$/),
    name: z.string(),
    clientId: z.string(),
    status: z.enum(["draft", "planned", "in_progress", "on_hold", "completed", "cancelled"]),
    budget: z.object({ amountExclTax: z.number().nullable().optional(), hours: z.number().nullable() }),
    teamUserIds: z.array(z.string()),
    client: person.nullable(),
    supervisor: person.nullable(),
    team: z.array(person),
    createdBy: z.string(),
  })
  .passthrough();
const listSchema = z
  .object({
    success: z.literal(true),
    items: z.array(projectSchema),
    pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict(),
  })
  .strict();
const itemSchema = z.object({ success: z.literal(true), item: projectSchema }).strict();

async function newProject(request: Parameters<typeof send>[0], body: Record<string, unknown> = {}) {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: "API contract project", clientId: alpha.clients[0], ...body });
  expect(response.status(), await response.text()).toBe(201);
  return itemSchema.parse(await response.json()).item;
}

async function removeProject(request: Parameters<typeof send>[0], id: string) {
  await send(request, "DELETE", `/api/projects/${id}`, as(alpha));
}

test.describe("GET /api/projects", () => {
  test("401 without a session; 403 for the external accountant", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/projects"), 401);
    expect([401, 403]).toContain((await send(request, "GET", "/api/projects", as(alpha, "external_accountant"))).status());
  });

  test("administrator: full shape with the budget amount", async ({ request }) => {
    const body = listSchema.parse(await (await send(request, "GET", "/api/projects?limit=100", as(alpha))).json());
    const inProgress = body.items.find((item) => item._id === alpha.projects.inProgress);
    expect(inProgress?.budget).toEqual({ amountExclTax: 25000, hours: 300 });
    expect(inProgress?.team.map((member) => member._id).sort()).toEqual([alpha.users.technician!.id, alpha.users.standard_user!.id].sort());
  });

  test("technician only sees the projects of their team, without any amount", async ({ request }) => {
    const response = await send(request, "GET", "/api/projects?limit=100", as(alpha, "technician"));
    const body = listSchema.parse(await response.json());
    const ids = body.items.map((item) => item._id);
    expect(ids).toContain(alpha.projects.inProgress);
    expect(ids).not.toContain(alpha.projects.draft);
    expect(ids).not.toContain(alpha.projects.completed);
    expect(JSON.stringify(body)).not.toContain("amountExclTax");
  });

  test("secretary sees every project, still without amounts", async ({ request }) => {
    const body = listSchema.parse(await (await send(request, "GET", "/api/projects?limit=100", as(alpha, "secretary"))).json());
    expect(body.items.map((item) => item._id)).toEqual(expect.arrayContaining([alpha.projects.draft, alpha.projects.completed, alpha.projects.inProgress]));
    expect(JSON.stringify(body)).not.toContain("amountExclTax");
  });

  test("filters, limit cap 100, page beyond the end → empty items, bad query → 400", async ({ request }) => {
    const byStatus = listSchema.parse(await (await send(request, "GET", "/api/projects?status=completed,draft", as(alpha))).json());
    expect(byStatus.items.every((item) => ["completed", "draft"].includes(item.status))).toBe(true);
    const capped = listSchema.parse(await (await send(request, "GET", "/api/projects?limit=1000", as(alpha))).json());
    expect(capped.pagination.limit).toBe(100);
    const beyond = listSchema.parse(await (await send(request, "GET", "/api/projects?page=999", as(alpha))).json());
    expect(beyond.items).toEqual([]);
    await expectValidationError(await send(request, "GET", "/api/projects?status=archived", as(alpha)), "status.0");
    await expectValidationError(await send(request, "GET", `/api/projects?search=${"x".repeat(101)}`, as(alpha)), "search");
    await expectValidationError(await send(request, "GET", `/api/projects?clientId=${encodeURIComponent('{"$gt":""}')}`, as(alpha)), "clientId");
  });
});

test.describe("POST /api/projects", () => {
  test("401 / 403 (secretary has view only) / 400 invalid body / 400 foreign client", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/projects", {}, { name: "x", clientId: alpha.clients[0] }), 401);
    await expectStatus(await send(request, "POST", "/api/projects", as(alpha, "secretary"), { name: "x", clientId: alpha.clients[0] }), 403);
    await expectValidationError(await send(request, "POST", "/api/projects", as(alpha), { clientId: alpha.clients[0] }), "name");
    await expectValidationError(
      await send(request, "POST", "/api/projects", as(alpha), { name: "x", clientId: alpha.clients[0], startDate: "2026-12-10", endDate: "2026-12-01" }),
      "endDate"
    );
    await expectValidationError(await send(request, "POST", "/api/projects", as(alpha), { name: "x", clientId: beta.clients[0] }), "clientId");
    await expectValidationError(await send(request, "POST", "/api/projects", as(alpha), { name: "x", clientId: alpha.clients[0], teamUserIds: [beta.users.technician!.id] }), "teamUserIds");
  });

  test("201: draft, allocated number, server-owned fields ignored; standard user without financials cannot set an amount", async ({ request }) => {
    const created = await newProject(request, { status: "completed", number: "X-1", companyId: beta.id, createdBy: beta.ownerUserId, budget: { amountExclTax: 1000, hours: 8 } });
    try {
      expect(created.status).toBe("draft");
      expect(created.companyId).toBe(alpha.id);
      expect(created.createdBy).toBe(alpha.users.administrator!.id);
      expect(created.budget).toEqual({ amountExclTax: 1000, hours: 8 });
      const own = await send(request, "POST", "/api/projects", as(alpha, "standard_user"), { name: "Std", clientId: alpha.clients[0], budget: { amountExclTax: 500, hours: 2 } });
      expect(own.status(), await own.text()).toBe(201);
      const ownItem = itemSchema.parse(await own.json()).item;
      expect(ownItem.budget).toEqual({ hours: 2 });
      // The creator keeps seeing the project (M03-D7) and the amount was never stored.
      await expectStatus(await send(request, "GET", `/api/projects/${ownItem._id}`, as(alpha, "standard_user")), 200);
      const stored = itemSchema.parse(await (await send(request, "GET", `/api/projects/${ownItem._id}`, as(alpha))).json()).item;
      expect(stored.budget.amountExclTax).toBeNull();
      await removeProject(request, ownItem._id);
    } finally {
      await removeProject(request, created._id);
    }
  });
});

test.describe("/api/projects/[id]", () => {
  test("404 for an unknown id, Beta's id, or a project outside the technician's team", async ({ request }) => {
    await expectStatus(await send(request, "GET", `/api/projects/${UNKNOWN_ID}`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/projects/${beta.projects.draft}`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/projects/${alpha.projects.draft}`, as(alpha, "technician")), 404);
    await expectStatus(await send(request, "PATCH", `/api/projects/${beta.projects.draft}`, as(alpha), { name: "x" }), 404);
    await expectStatus(await send(request, "DELETE", `/api/projects/${beta.projects.draft}`, as(alpha)), 404);
  });

  test("PATCH updates, validates, and is refused to roles without edit", async ({ request }) => {
    const created = await newProject(request);
    try {
      await expectStatus(await send(request, "PATCH", `/api/projects/${created._id}`, as(alpha, "technician"), { name: "x" }), 403);
      await expectValidationError(await send(request, "PATCH", `/api/projects/${created._id}`, as(alpha), { name: "" }), "name");
      const updated = itemSchema.parse(
        await (await send(request, "PATCH", `/api/projects/${created._id}`, as(alpha), { name: "Renamed", teamUserIds: [alpha.users.technician!.id] })).json()
      ).item;
      expect(updated.name).toBe("Renamed");
      await expectStatus(await send(request, "GET", `/api/projects/${created._id}`, as(alpha, "technician")), 200);
    } finally {
      await removeProject(request, created._id);
    }
  });

  test("DELETE: 409 unless draft/cancelled; 403 for a standard user", async ({ request }) => {
    await expectStatus(await send(request, "DELETE", `/api/projects/${alpha.projects.completed}`, as(alpha)), 409);
    const created = await newProject(request);
    await expectStatus(await send(request, "DELETE", `/api/projects/${created._id}`, as(alpha, "standard_user")), 403);
    await expectStatus(await send(request, "DELETE", `/api/projects/${created._id}`, as(alpha)), 200);
    await expectStatus(await send(request, "GET", `/api/projects/${created._id}`, as(alpha)), 404);
  });
});

test.describe("POST /api/projects/[id]/status", () => {
  test("400 invalid body, 409 invalid transition, 200 valid, 403 manager reopening", async ({ request }) => {
    const created = await newProject(request);
    try {
      const url = `/api/projects/${created._id}/status`;
      await expectValidationError(await send(request, "POST", url, as(alpha), { to: "archived" }), "to");
      await expectStatus(await send(request, "POST", url, as(alpha), { to: "completed" }), 409);
      for (const to of ["planned", "in_progress", "completed"]) {
        expect(itemSchema.parse(await (await send(request, "POST", url, as(alpha), { to })).json()).item.status).toBe(to);
      }
      await expectStatus(await send(request, "POST", url, as(alpha, "manager"), { to: "in_progress" }), 403);
      await expectStatus(await send(request, "POST", url, as(alpha), { to: "in_progress" }), 200);
      await expectStatus(await send(request, "POST", url, as(alpha), { to: "cancelled" }), 200);
    } finally {
      await removeProject(request, created._id);
    }
  });
});

const summarySchema = z
  .object({
    success: z.literal(true),
    item: z
      .object({
        project: projectSchema,
        counts: z.object({ quotes: z.number(), invoices: z.number(), expenses: z.number(), documents: z.number(), openTasks: z.number(), upcomingEvents: z.number(), tasks: z.number() }).strict(), // garage report 18 Dec 2026 (RG4): tasks
        links: z.object({ quotes: z.array(z.record(z.string(), z.unknown())), invoices: z.array(z.record(z.string(), z.unknown())), expenses: z.array(z.record(z.string(), z.unknown())), attachments: z.array(z.record(z.string(), z.unknown())) }).strict(),
        totals: z.object({ quotesExclTax: z.number(), invoicesExclTax: z.number(), expensesExclTax: z.number() }).strict().optional(),
      })
      .strict(),
  })
  .strict();

test.describe("GET /api/projects/[id]/summary", () => {
  test("administrator gets counts, links and totals", async ({ request }) => {
    const body = summarySchema.parse(await (await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/summary`, as(alpha))).json());
    expect(body.item.counts.quotes).toBeGreaterThanOrEqual(1);
    expect(body.item.counts.invoices).toBeGreaterThanOrEqual(1);
    expect(body.item.counts.expenses).toBeGreaterThanOrEqual(1);
    expect(body.item.links.quotes.map((quote) => quote._id)).toContain(alpha.quotes.accepted);
    expect(body.item.totals?.invoicesExclTax).toBeGreaterThan(0);
  });

  test("technician and secretary get no money at all", async ({ request }) => {
    for (const role of ["technician", "secretary"] as const) {
      const response = await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/summary`, as(alpha, role));
      const body = summarySchema.parse(await response.json());
      expect(body.item.totals).toBeUndefined();
      expect(JSON.stringify(body)).not.toMatch(/ExclTax|ExcludingTax|IncludingTax|Cents|"totalVat"/);
    }
  });
});

test.describe("POST/DELETE /api/projects/[id]/links", () => {
  test("links an existing quote of the same client, refuses another client's or company's, unlinks", async ({ request }) => {
    const created = await newProject(request, { clientId: alpha.clients[0] });
    const url = `/api/projects/${created._id}/links`;
    try {
      await expectValidationError(await send(request, "POST", url, as(alpha), { type: "note", id: alpha.quotes.draft }), "type");
      // quotes.sent belongs to client 2 → another client of the project.
      await expectValidationError(await send(request, "POST", url, as(alpha), { type: "quote", id: alpha.quotes.sent }), "id");
      await expectValidationError(await send(request, "POST", url, as(alpha), { type: "quote", id: beta.quotes.draft }), "id");
      await expectStatus(await send(request, "POST", url, as(alpha, "technician"), { type: "quote", id: alpha.quotes.draft }), 403);
      const linked = await send(request, "POST", url, as(alpha), { type: "quote", id: alpha.quotes.draft });
      expect(linked.status(), await linked.text()).toBe(200);
      expect((await linked.json()).item).toEqual({ type: "quote", id: alpha.quotes.draft, projectId: created._id });
      await expectStatus(await send(request, "DELETE", url, as(alpha), { type: "quote", id: alpha.quotes.draft }), 200);
      await expectStatus(await send(request, "DELETE", url, as(alpha), { type: "quote", id: alpha.quotes.draft }), 404);
    } finally {
      await send(request, "DELETE", url, as(alpha), { type: "quote", id: alpha.quotes.draft });
      await removeProject(request, created._id);
    }
  });
});
