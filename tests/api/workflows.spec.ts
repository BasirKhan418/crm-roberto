/**
 * M02/B7 + T3: API contract of /api/workflows*. Alpha only. The seeded quote and supplier workflows stay
 * active and unchanged; activation is exercised on a "project" workflow (no project records before M03).
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "./helpers";

const label = z.object({ en: z.string(), fr: z.string() });
const workflowSchema = z.object({
  _id: z.string(),
  companyId: z.string(),
  entity: z.enum(["client", "supplier", "quote", "invoice", "project", "task"]),
  name: label,
  isActive: z.boolean(),
  steps: z.array(
    z.object({
      key: z.string(),
      label,
      color: z.enum(["gray", "blue", "amber", "green", "red", "purple"]),
      order: z.number(),
      isInitial: z.boolean(),
      isFinal: z.boolean(),
    })
  ),
  transitions: z.array(z.object({ from: z.string(), to: z.string(), allowedRoles: z.array(z.string()), requireComment: z.boolean() })),
  automations: z.array(
    z.object({
      trigger: z.object({ onEnterStep: z.string() }),
      action: z.object({ type: z.enum(["notify_users", "notify_roles", "create_task"]), userIds: z.array(z.string()), roles: z.array(z.string()) }).passthrough(),
      isActive: z.boolean(),
    })
  ),
});
const listSchema = z.object({ success: z.literal(true), items: z.array(workflowSchema) });
const itemSchema = z.object({ success: z.literal(true), item: workflowSchema });
const transitionSchema = z.object({
  success: z.literal(true),
  item: z.object({
    _id: z.string(),
    entity: z.string(),
    workflowStep: z.string(),
    workflowHistory: z.array(z.object({ from: z.string().nullable(), to: z.string(), by: z.string(), at: z.string(), comment: z.string().nullable() })),
  }),
});
const failureSchema = z.object({ success: z.literal(false), message: z.string() });

const projectWorkflow = (name = "Project check") => ({
  entity: "project",
  name: { en: name, fr: name },
  steps: [
    { key: "planned", label: { en: "Planned", fr: "Planifié" }, order: 0, isInitial: true, color: "blue" },
    { key: "done", label: { en: "Done", fr: "Terminé" }, order: 1, isFinal: true, color: "green" },
  ],
  transitions: [{ from: "planned", to: "done", allowedRoles: ["manager"], requireComment: false }],
  automations: [{ trigger: { onEnterStep: "done" }, action: { type: "notify_roles", roles: ["administrator"] } }],
});

async function newQuote(request: Parameters<typeof send>[0]) {
  const response = await send(request, "POST", "/api/quotes", as(alpha), {
    clientId: alpha.clients[0],
    lineItems: [{ name: "Workflow test", quantity: 1, unitPriceExcludingTax: 1000, vatRate: 17 }],
  });
  expect(response.status(), await response.text()).toBe(201);
  const quote = (await response.json()).data;
  expect(quote.workflowStep).toBe("to_approve");
  return quote._id as string;
}

test.describe("GET /api/workflows", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/workflows"), 401);
  });

  test("200 for the administrator: the seeded active quote and supplier workflows, own company only", async ({ request }) => {
    const response = await send(request, "GET", "/api/workflows", as(alpha));
    expect(response.status()).toBe(200);
    const body = listSchema.parse(await response.json());
    expect(body.items.map((item) => item._id)).toEqual(expect.arrayContaining([alpha.workflows.quote, alpha.workflows.supplier]));
    expect(body.items.every((item) => item.companyId === alpha.id)).toBe(true);
  });

  test("secretary (quotes:view) may read the active quote workflow; not every workflow", async ({ request }) => {
    const response = await send(request, "GET", "/api/workflows?entity=quote&activeOnly=true", as(alpha, "secretary"));
    expect(response.status()).toBe(200);
    const body = listSchema.parse(await response.json());
    expect(body.items.map((item) => item._id)).toEqual([alpha.workflows.quote]);
    await expectStatus(await send(request, "GET", "/api/workflows", as(alpha, "secretary")), 403);
  });

  test("technician (no quotes:view) → 403", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/workflows?entity=quote", as(alpha, "technician")), 403);
  });

  test("400 on an unknown entity", async ({ request }) => {
    await expectValidationError(await send(request, "GET", "/api/workflows?entity=planet", as(alpha)), "entity");
  });
});

test.describe("POST /api/workflows", () => {
  test("401 without a session; 403 for the manager (workflows:view only)", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/workflows", {}, projectWorkflow()), 401);
    await expectStatus(await send(request, "POST", "/api/workflows", as(alpha, "manager"), projectWorkflow()), 403);
  });

  test("400 with the path of the broken rule", async ({ request }) => {
    const body = { ...projectWorkflow(), transitions: [{ from: "done", to: "planned" }] };
    const error = await expectValidationError(await send(request, "POST", "/api/workflows", as(alpha), body), "transitions.0");
    expect(error.fieldErrors["transitions.0"]).toEqual(["workflow.transitionFromFinal"]);
    await expectValidationError(await send(request, "POST", "/api/workflows", as(alpha), { ...projectWorkflow(), steps: [] }), "steps");
  });

  test("201 creates an inactive workflow in the caller's company (companyId in the body ignored)", async ({ request }) => {
    const response = await send(request, "POST", "/api/workflows", as(alpha), { ...projectWorkflow(), companyId: beta.id });
    expect(response.status()).toBe(201);
    const body = itemSchema.parse(await response.json());
    expect(body.item.companyId).toBe(alpha.id);
    expect(body.item.isActive).toBe(false);
    expect(body.item.automations[0].action.roles).toEqual(["administrator"]);
  });
});

test.describe("/api/workflows/[id]", () => {
  test("GET 200 with the shape; 404 for an unknown id and for Beta's workflow", async ({ request }) => {
    const response = await send(request, "GET", `/api/workflows/${alpha.workflows.quote}`, as(alpha));
    expect(response.status()).toBe(200);
    const body = itemSchema.parse(await response.json());
    expect(body.item.steps.map((step) => step.key)).toEqual(["to_approve", "approved", "sent"]);
    await expectStatus(await send(request, "GET", `/api/workflows/${UNKNOWN_ID}`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/workflows/${beta.workflows.quote}`, as(alpha)), 404);
  });

  test("PATCH: 403 manager, 400 invalid, 200 rename (entity ignored), 404 Beta's id", async ({ request }) => {
    const created = itemSchema.parse(await (await send(request, "POST", "/api/workflows", as(alpha), projectWorkflow("To rename"))).json());
    const url = `/api/workflows/${created.item._id}`;
    await expectStatus(await send(request, "PATCH", url, as(alpha, "manager"), { name: { en: "x", fr: "x" } }), 403);
    await expectValidationError(await send(request, "PATCH", url, as(alpha), { name: { en: "", fr: "x" } }), "name.en");

    const renamed = await send(request, "PATCH", url, as(alpha), { name: { en: "Renamed", fr: "Renommé" }, entity: "quote" });
    expect(renamed.status()).toBe(200);
    const body = itemSchema.parse(await renamed.json());
    expect(body.item.name).toEqual({ en: "Renamed", fr: "Renommé" });
    expect(body.item.entity).toBe("project");

    await expectStatus(await send(request, "PATCH", `/api/workflows/${beta.workflows.quote}`, as(alpha), { name: { en: "x", fr: "x" } }), 404);
  });

  test("activate / deactivate: one active per entity; 403 manager; 404 Beta's id", async ({ request }) => {
    const first = itemSchema.parse(await (await send(request, "POST", "/api/workflows", as(alpha), projectWorkflow("First"))).json()).item;
    const second = itemSchema.parse(await (await send(request, "POST", "/api/workflows", as(alpha), projectWorkflow("Second"))).json()).item;

    await expectStatus(await send(request, "POST", `/api/workflows/${first._id}/activate`, as(alpha, "manager")), 403);
    const activated = itemSchema.parse(await (await send(request, "POST", `/api/workflows/${first._id}/activate`, as(alpha))).json());
    expect(activated.item.isActive).toBe(true);
    itemSchema.parse(await (await send(request, "POST", `/api/workflows/${second._id}/activate`, as(alpha))).json());

    const active = listSchema.parse(await (await send(request, "GET", "/api/workflows?entity=project&activeOnly=true", as(alpha))).json());
    expect(active.items.map((item) => item._id)).toEqual([second._id]);

    const deactivated = itemSchema.parse(await (await send(request, "POST", `/api/workflows/${second._id}/deactivate`, as(alpha))).json());
    expect(deactivated.item.isActive).toBe(false);
    await expectStatus(await send(request, "POST", `/api/workflows/${beta.workflows.supplier}/activate`, as(alpha)), 404);
    await expectStatus(await send(request, "POST", `/api/workflows/${beta.workflows.quote}/deactivate`, as(alpha)), 404);
  });
});

test.describe("POST /api/workflows/transition", () => {
  test("401 without a session; 400 on an invalid body", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/workflows/transition", {}, { entity: "quote" }), 401);
    await expectValidationError(await send(request, "POST", "/api/workflows/transition", as(alpha), { entity: "quote", to: "approved" }), "recordId");
  });

  test("secretary cannot approve a quote (no quotes:edit → 403)", async ({ request }) => {
    const quoteId = await newQuote(request);
    const response = await send(request, "POST", "/api/workflows/transition", as(alpha, "secretary"), {
      entity: "quote",
      recordId: quoteId,
      to: "approved",
      comment: "x",
    });
    expect(response.status()).toBe(403);
    failureSchema.parse(await response.json());
  });

  test("a role outside allowedRoles → 403 workflow.roleNotAllowed (secretary validating a supplier)", async ({ request }) => {
    const created = await send(request, "POST", "/api/suppliers", as(alpha, "secretary"), { fullName: `Workflow supplier ${Date.now()}` });
    expect(created.status()).toBe(201);
    const supplier = (await created.json()).data;
    expect(supplier.workflowStep).toBe("to_check");

    const response = await send(request, "POST", "/api/workflows/transition", as(alpha, "secretary"), {
      entity: "supplier",
      recordId: supplier._id,
      to: "validated",
    });
    expect(response.status()).toBe(403);
    expect(failureSchema.parse(await response.json()).message).toBe("__i18n__:workflow.roleNotAllowed");
  });

  test("comment required → 400; manager approves with a comment → 200 with history; invalid edge → 409", async ({ request }) => {
    const quoteId = await newQuote(request);
    const missing = await send(request, "POST", "/api/workflows/transition", as(alpha, "manager"), { entity: "quote", recordId: quoteId, to: "approved" });
    expect(missing.status()).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.message).toBe("__i18n__:workflow.commentRequired");
    expect(missingBody.fieldErrors.comment).toEqual(["__i18n__:workflow.commentRequired"]);

    const approved = await send(request, "POST", "/api/workflows/transition", as(alpha, "manager"), {
      entity: "quote",
      recordId: quoteId,
      to: "approved",
      comment: "Prices checked",
    });
    expect(approved.status()).toBe(200);
    const body = transitionSchema.parse(await approved.json());
    expect(body.item.workflowStep).toBe("approved");
    expect(body.item.workflowHistory.at(-1)).toMatchObject({ from: "to_approve", to: "approved", by: alpha.users.manager?.id, comment: "Prices checked" });

    const back = await send(request, "POST", "/api/workflows/transition", as(alpha), { entity: "quote", recordId: quoteId, to: "to_approve" });
    expect(back.status()).toBe(409);
    expect(failureSchema.parse(await back.json()).message).toBe("__i18n__:workflow.invalidTransition");
  });

  test("another company's record (Beta's quote) → 404", async ({ request }) => {
    await expectStatus(
      await send(request, "POST", "/api/workflows/transition", as(alpha), { entity: "quote", recordId: beta.quotes.draft, to: "approved", comment: "x" }),
      404
    );
  });
});
