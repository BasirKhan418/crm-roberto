/**
 * M02/B2 + T3: API contract of /api/custom-fields*.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "./helpers";

const definitionSchema = z.object({
  _id: z.string(),
  companyId: z.string(),
  entity: z.enum(["client", "supplier", "catalogue", "quote", "invoice", "project", "task"]),
  key: z.string(),
  label: z.object({ en: z.string(), fr: z.string() }),
  type: z.enum(["text", "number", "date", "list", "boolean", "amount_unit"]),
  options: z.array(z.object({ value: z.string(), archived: z.boolean() }).passthrough()),
  multiple: z.boolean(),
  unit: z.string().nullable(),
  allowedUnits: z.array(z.string()),
  decimals: z.number(),
  required: z.boolean(),
  showInForm: z.boolean(),
  showInList: z.boolean(),
  filterable: z.boolean(),
  showOnPdf: z.boolean(),
  includeInExport: z.boolean(),
  order: z.number(),
  archivedAt: z.string().nullable(),
});
const listSchema = z.object({ success: z.literal(true), items: z.array(definitionSchema) });
const itemSchema = z.object({ success: z.literal(true), item: definitionSchema });

const uniqueKey = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

const newField = (key: string) => ({
  entity: "supplier",
  key,
  label: { en: "Rating", fr: "Note" },
  type: "number",
  decimals: 1,
  showInList: true,
});

test.describe("GET /api/custom-fields", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/custom-fields?entity=client"), 401);
  });

  test("200 for the administrator with the response shape, only own company", async ({ request }) => {
    const response = await send(request, "GET", "/api/custom-fields?entity=client", as(alpha));
    expect(response.status()).toBe(200);
    const body = listSchema.parse(await response.json());
    expect(body.items.map((item) => item.key)).toEqual(expect.arrayContaining(["site_code", "segment", "surface"]));
    expect(body.items.every((item) => item.companyId === alpha.id)).toBe(true);
  });

  test("secretary (clients:view) may read client definitions", async ({ request }) => {
    const response = await send(request, "GET", "/api/custom-fields?entity=client", as(alpha, "secretary"));
    expect(response.status()).toBe(200);
    listSchema.parse(await response.json());
  });

  test("secretary cannot list every entity (needs customFields:view)", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/custom-fields", as(alpha, "secretary")), 403);
  });

  test("technician (no clients:view) → 403", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/custom-fields?entity=client", as(alpha, "technician")), 403);
  });

  test("400 on an unknown entity", async ({ request }) => {
    await expectValidationError(await send(request, "GET", "/api/custom-fields?entity=planet", as(alpha)), "entity");
  });
});

test.describe("POST /api/custom-fields", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/custom-fields", {}, newField(uniqueKey("anon"))), 401);
  });

  test("standard_user → 403", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/custom-fields", as(alpha, "standard_user"), newField(uniqueKey("std"))), 403);
  });

  test("manager (view only) → 403", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/custom-fields", as(alpha, "manager"), newField(uniqueKey("mgr"))), 403);
  });

  test("400 with field paths on an invalid body", async ({ request }) => {
    await expectValidationError(await send(request, "POST", "/api/custom-fields", as(alpha), { ...newField("Bad Key"), key: "Bad Key" }), "key");
    await expectValidationError(
      await send(request, "POST", "/api/custom-fields", as(alpha), { ...newField(uniqueKey("lst")), type: "list", options: [] }),
      "options"
    );
    await expectValidationError(
      await send(request, "POST", "/api/custom-fields", as(alpha), { ...newField(uniqueKey("amt")), type: "amount_unit" }),
      "unit"
    );
    await expectValidationError(
      await send(request, "POST", "/api/custom-fields", as(alpha), { ...newField(uniqueKey("lbl")), label: { en: "Only EN", fr: " " } }),
      "label.fr"
    );
  });

  test("201 happy path; companyId and createdBy in the body are ignored; duplicate key → 409", async ({ request }) => {
    const key = uniqueKey("rating");
    const response = await send(request, "POST", "/api/custom-fields", as(alpha), {
      ...newField(key),
      companyId: beta.id,
      createdBy: beta.users.administrator!.id,
    });
    expect(response.status()).toBe(201);
    const body = itemSchema.parse(await response.json());
    expect(body.item).toMatchObject({ companyId: alpha.id, key, entity: "supplier", type: "number", decimals: 1 });
    const duplicate = await send(request, "POST", "/api/custom-fields", as(alpha), newField(key));
    expect(duplicate.status()).toBe(409);
  });
});

test.describe("PATCH / archive / restore / reorder", () => {
  test("PATCH: 404 for another company's id and an unknown id; 403 for manager", async ({ request }) => {
    await expectStatus(await send(request, "PATCH", `/api/custom-fields/${beta.customFields.siteCode}`, as(alpha), { showInList: false }), 404);
    await expectStatus(await send(request, "PATCH", `/api/custom-fields/${UNKNOWN_ID}`, as(alpha), { showInList: false }), 404);
    await expectStatus(await send(request, "PATCH", `/api/custom-fields/${alpha.customFields.siteCode}`, as(alpha, "manager"), { showInList: false }), 403);
  });

  test("PATCH: 400 on an empty body; 200 relabel keeps key and type", async ({ request }) => {
    const created = itemSchema.parse(await (await send(request, "POST", "/api/custom-fields", as(alpha), newField(uniqueKey("patch")))).json());
    await expectValidationError(await send(request, "PATCH", `/api/custom-fields/${created.item._id}`, as(alpha), {}), "general");
    const response = await send(request, "PATCH", `/api/custom-fields/${created.item._id}`, as(alpha), {
      label: { en: "Score", fr: "Score" },
      key: "changed",
      type: "text",
    });
    expect(response.status()).toBe(200);
    const body = itemSchema.parse(await response.json());
    expect(body.item).toMatchObject({ key: created.item.key, type: "number", label: { en: "Score" } });
  });

  test("archive and restore: 200, 404 cross-company, 403 standard_user", async ({ request }) => {
    const created = itemSchema.parse(await (await send(request, "POST", "/api/custom-fields", as(alpha), newField(uniqueKey("arch")))).json());
    const archived = itemSchema.parse(await (await send(request, "POST", `/api/custom-fields/${created.item._id}/archive`, as(alpha))).json());
    expect(archived.item.archivedAt).not.toBeNull();
    const restored = itemSchema.parse(await (await send(request, "POST", `/api/custom-fields/${created.item._id}/restore`, as(alpha))).json());
    expect(restored.item.archivedAt).toBeNull();
    await expectStatus(await send(request, "POST", `/api/custom-fields/${beta.customFields.siteCode}/archive`, as(alpha)), 404);
    await expectStatus(await send(request, "POST", `/api/custom-fields/${beta.customFields.siteCode}/restore`, as(alpha)), 404);
    await expectStatus(await send(request, "POST", `/api/custom-fields/${created.item._id}/archive`, as(alpha, "standard_user")), 403);
  });

  test("reorder: 400 with a foreign id, 400 on a bad body, 403 for read_only", async ({ request }) => {
    await expectStatus(
      await send(request, "PUT", "/api/custom-fields/reorder", as(alpha), {
        entity: "client",
        orderedIds: [alpha.customFields.siteCode, beta.customFields.segment],
      }),
      400
    );
    await expectValidationError(await send(request, "PUT", "/api/custom-fields/reorder", as(alpha), { entity: "client", orderedIds: ["x"] }), "orderedIds.0");
    await expectStatus(
      await send(request, "PUT", "/api/custom-fields/reorder", as(alpha, "read_only"), { entity: "client", orderedIds: [alpha.customFields.siteCode] }),
      403
    );
  });

  test("reorder: 200 keeps the seeded client order", async ({ request }) => {
    const response = await send(request, "PUT", "/api/custom-fields/reorder", as(alpha), {
      entity: "client",
      orderedIds: [alpha.customFields.siteCode, alpha.customFields.segment, alpha.customFields.surface],
    });
    expect(response.status()).toBe(200);
    const body = listSchema.parse(await response.json());
    expect(body.items.slice(0, 3).map((item) => item.key)).toEqual(["site_code", "segment", "surface"]);
  });
});
