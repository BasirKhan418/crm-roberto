/**
 * M04/B6: API contract of POST /api/quotes/[id]/create-project, GET /api/projects/[id]/work-items and
 * PATCH /api/work-items/[id]. Alpha only (construction on). The seeded project PRJ-2026-004 (from the seeded
 * structured quote) is only read; the create flow builds its own quote and deletes what it creates.
 * Feature-off (Beta) lives in m02-feature-flags.spec.ts; role-matrix overrides in tests/integration.
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";
import { removeOwnProject } from "../m07/m07-cleanup";

const MONEY_KEYS = ["unitPriceExcludingTax", "vatRate", "contractAmountExcludingTax"];
const workItemSchema = z
  .object({
    _id: z.string(),
    projectId: z.string(),
    sourceQuoteId: z.string().nullable(),
    sourceQuoteLineId: z.string().nullable(),
    kind: z.enum(["item", "section", "note"]),
    number: z.string().nullable(),
    level: z.number(),
    parentId: z.string().nullable(),
    order: z.number(),
    description: z.string(),
    unit: z.string().nullable(),
    contractQuantity: z.number(),
    instructions: z.string(),
    completedQuantity: z.number(),
    completedPercent: z.number(),
    status: z.enum(["not_started", "in_progress", "done", "removed"]),
    updatedAt: z.string().nullable(),
    unitPriceExcludingTax: z.number().optional(),
    vatRate: z.number().optional(),
    contractAmountExcludingTax: z.number().optional(),
  })
  .strict();
const listSchema = z.object({ success: z.literal(true), items: z.array(workItemSchema), total: z.number() }).strict();
const createdSchema = z
  .object({
    success: z.literal(true),
    project: z.object({ _id: z.string(), number: z.string(), status: z.string(), sourceQuoteId: z.string() }).passthrough(),
    alreadyExisted: z.boolean(),
    workItemCount: z.number(),
  })
  .strict();

const project = alpha.quoteProject.project;
const itemId = alpha.quoteProject.workItems[1];

test.describe("work items", () => {
  test("401 without a session; 403 for roles without projects access; 404 unknown / other company", async ({ request }) => {
    await expectStatus(await send(request, "GET", `/api/projects/${project}/work-items`), 401);
    await expectStatus(await send(request, "PATCH", `/api/work-items/${itemId}`, {}, { status: "done" }), 401);
    await expectStatus(await send(request, "POST", `/api/quotes/${alpha.quoteProject.quote}/create-project`, {}, {}), 401);
    const accountant = await send(request, "GET", `/api/projects/${project}/work-items`, as(alpha, "external_accountant"));
    expect([401, 403]).toContain(accountant.status());
    // secretary / read_only / technician: view only.
    for (const role of ["secretary", "read_only", "technician"] as const) {
      await expectStatus(await send(request, "PATCH", `/api/work-items/${itemId}`, as(alpha, role), { status: "done" }), 403);
    }
    // technician and secretary lack projects:create; standard_user lacks quotes:view.
    for (const role of ["technician", "secretary", "standard_user", "read_only"] as const) {
      await expectStatus(await send(request, "POST", `/api/quotes/${alpha.quoteProject.quote}/create-project`, as(alpha, role), {}), 403);
    }
    for (const id of [UNKNOWN_ID, beta.quoteProject.project]) {
      const response = await send(request, "GET", `/api/projects/${id}/work-items`, as(alpha));
      expect(response.status()).toBe(404);
      expect(await response.text()).not.toContain(beta.quoteProject.project);
    }
    await expectStatus(await send(request, "PATCH", `/api/work-items/${beta.quoteProject.workItems[1]}`, as(alpha), { status: "done" }), 404);
    await expectStatus(await send(request, "POST", `/api/quotes/${beta.quoteProject.quote}/create-project`, as(alpha), {}), 404);
    await expectStatus(await send(request, "POST", `/api/quotes/${UNKNOWN_ID}/create-project`, as(alpha), {}), 404);
  });

  test("technician (team member) gets the work items WITHOUT any money key; the manager gets them", async ({ request }) => {
    const technician = await send(request, "GET", `/api/projects/${project}/work-items`, as(alpha, "technician"));
    expect(technician.status()).toBe(200);
    const text = await technician.text();
    const body = listSchema.parse(JSON.parse(text));
    expect(body.items.map((item) => [item.kind, item.number, item.contractQuantity])).toEqual([
      ["section", "1", 0],
      ["item", "1.1", 12.5],
      ["item", "1.2", 40],
      ["note", null, 0],
      ["section", "2", 0],
      ["item", "2.1", 85.25],
    ]);
    for (const item of body.items) for (const key of MONEY_KEYS) expect(Object.keys(item)).not.toContain(key);
    for (const key of MONEY_KEYS) expect(text).not.toContain(key);

    const manager = listSchema.parse(await (await send(request, "GET", `/api/projects/${project}/work-items`, as(alpha, "manager"))).json());
    expect(manager.items[1]).toMatchObject({ unitPriceExcludingTax: 9500, vatRate: 17, contractAmountExcludingTax: 118750 });
    expect(manager.items.reduce((sum, item) => sum + (item.contractAmountExcludingTax ?? 0), 0)).toBe(595350);
  });

  test("PATCH: instructions + status; quantity and companyId ignored; non-member 404; 400 on invalid bodies", async ({ request }) => {
    await expectValidationError(await send(request, "PATCH", `/api/work-items/${itemId}`, as(alpha), { status: "finished" }), "status");
    await expectValidationError(await send(request, "PATCH", `/api/work-items/${itemId}`, as(alpha), { unitPriceExcludingTax: 12.5 }), "unitPriceExcludingTax");
    const before = listSchema.parse(await (await send(request, "GET", `/api/projects/${project}/work-items`, as(alpha))).json()).items[1];
    try {
      const response = await send(request, "PATCH", `/api/work-items/${itemId}`, as(alpha, "standard_user"), { instructions: "Couler en deux passes", unitPriceExcludingTax: 1 });
      // standard_user: projects edit only on projects they belong to (not this one) → 404.
      expect(response.status()).toBe(404);
      const updated = await send(request, "PATCH", `/api/work-items/${itemId}`, as(alpha), { instructions: `Couler en deux passes ${randomUUID()}`, status: "in_progress", companyId: beta.id, contractQuantity: 1 });
      expect(updated.status()).toBe(200);
      const item = workItemSchema.parse((await updated.json()).item);
      expect(item).toMatchObject({ status: "in_progress", contractQuantity: 12.5, unitPriceExcludingTax: 9500 });
    } finally {
      await send(request, "PATCH", `/api/work-items/${itemId}`, as(alpha), { instructions: before.instructions, status: before.status });
    }
  });

  test("create-project: 409 for a quote that is not accepted; 200 alreadyExisted for the seeded quote; 201 for a new accepted quote", async ({ request }) => {
    const notAccepted = await send(request, "POST", `/api/quotes/${alpha.quotes.draft}/create-project`, as(alpha), {});
    expect(notAccepted.status()).toBe(409);
    expect(await notAccepted.json()).toMatchObject({ code: "quote_not_accepted" });
    await expectValidationError(await send(request, "POST", `/api/quotes/${alpha.quoteProject.quote}/create-project`, as(alpha), { status: "completed" }), "status");

    const existing = createdSchema.parse(await (await send(request, "POST", `/api/quotes/${alpha.quoteProject.quote}/create-project`, as(alpha), {})).json());
    // Client report 16 Dec 2026: the count is the real work items (1.1, 1.2, 2.1), never sections or notes.
    expect(existing).toMatchObject({ alreadyExisted: true, workItemCount: 3, project: { _id: project } });

    const created = await send(request, "POST", "/api/quotes", as(alpha), {
      clientId: alpha.clients[0],
      subject: `Create project ${randomUUID()}`,
      lineItems: [
        { kind: "section", number: "1", level: 0, name: "LOT 1", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
        { kind: "item", number: "1.1", level: 1, unit: "m²", name: "Chape", quantity: 20.5, unitPriceExcludingTax: 3000, vatRate: 17 },
      ],
    });
    expect(created.status(), await created.text()).toBe(201);
    const quoteId = (await created.json()).data._id as string;
    let projectId: string | null = null;
    try {
      for (const to of ["sent", "accepted"]) {
        const changed = await send(request, "PATCH", `/api/quotes/${quoteId}/status`, as(alpha), { to });
        expect(changed.status(), await changed.text()).toBe(200);
      }
      const response = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, as(alpha), { status: "planned", teamUserIds: [alpha.users.technician!.id] });
      expect(response.status(), await response.text()).toBe(201);
      const body = createdSchema.parse(await response.json());
      projectId = body.project._id;
      // One real work item (1.1); the section « 1 » is listed but not counted (client report 16 Dec 2026).
      expect(body).toMatchObject({ alreadyExisted: false, workItemCount: 1, project: { status: "planned", sourceQuoteId: quoteId, budget: { amountExclTax: 615 } } });
      const again = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, as(alpha), {});
      expect(again.status()).toBe(200);
      expect((await again.json()).project._id).toBe(projectId);
      const items = listSchema.parse(await (await send(request, "GET", `/api/projects/${projectId}/work-items`, as(alpha, "technician"))).json()).items;
      expect(items.map((item) => [item.number, item.unit, item.contractQuantity])).toEqual([
        ["1", null, 0],
        ["1.1", "m²", 20.5],
      ]);
    } finally {
      // A planned project is cancelled before its soft delete (canDeleteProject: draft or cancelled only).
      await removeOwnProject(request, projectId);
      await send(request, "DELETE", `/api/quotes/${quoteId}`, as(alpha));
    }
  });
});
