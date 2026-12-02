/**
 * M05/T3: checklist API contract gaps not covered by tests/api/checklists/checklists-api.spec.ts, on Alpha:
 * templates (full shapes, PATCH / archive lifecycle, includeArchived for managers only, 400 field paths, 404 unknown /
 * malformed / Beta), photo presign (shape + 400), a checklist photo end to end (upload → item → 302 for viewers, no
 * storage key in any response, removal), item note / unconfirm / 400 / unknown item 404, D15 (the project supervisor
 * may confirm without checklists:manage; someone not planned may not complete), project checklists from an explicit
 * template and the 400 / 404 of the project routes. Role matrix + 401: t3-role-matrix.spec.ts.
 * Uses its own draft project (deleted afterwards) and templates (archived afterwards); never the seeded checklist.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const CATEGORY = z.enum(["materials", "tools", "machinery", "safety", "documents", "instructions", "other"]);
const templateSchema = z
  .object({
    _id: z.string(),
    name: z.string(),
    items: z.array(z.object({ itemId: z.string().min(1), category: CATEGORY, label: z.string(), required: z.boolean() }).strict()),
    isDefault: z.boolean(),
    archivedAt: z.string().datetime().nullable(),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();
const templateList = z.object({ success: z.literal(true), items: z.array(templateSchema), total: z.number().int() }).strict();
const templateWrite = z.object({ success: z.literal(true), item: templateSchema }).strict();

const person = z.object({ _id: z.string(), name: z.string() }).strict().nullable();
const itemSchema = z
  .object({
    itemId: z.string(),
    category: CATEGORY,
    label: z.string(),
    required: z.boolean(),
    source: z.enum(["template", "material_requirement", "manual"]),
    confirmed: z.boolean(),
    confirmedBy: person,
    confirmedAt: z.string().datetime().nullable(),
    note: z.string(),
    photoMediaId: z.string().nullable(),
    photo: z.object({ fileName: z.string(), mimeType: z.string() }).strict().nullable(),
  })
  .strict();
const checklistSchema = z
  .object({
    _id: z.string(),
    projectId: z.string(),
    project: z.object({ _id: z.string(), number: z.string(), name: z.string() }).strict().nullable(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    templateId: z.string().nullable(),
    title: z.string(),
    status: z.enum(["open", "completed"]),
    completedAt: z.string().datetime().nullable(),
    completedBy: person,
    items: z.array(itemSchema),
    progress: z.object({ confirmed: z.number(), total: z.number(), requiredMissing: z.number() }).strict(),
  })
  .strict();
const checklistWrite = z.object({ success: z.literal(true), item: checklistSchema }).strict();
const presignSchema = z.object({ success: z.literal(true), item: z.object({ uploadUrl: z.string().url(), storageKey: z.string(), expiresIn: z.number().int().positive().max(300) }).strict() }).strict();

const manager = () => as(alpha, "manager");
let projectId = "";
const templates: string[] = [];

async function newTemplate(request: APIRequestContext, items = [{ category: "safety", label: "Harness" }, { category: "tools", label: "Drill", required: false }]) {
  const response = await send(request, "POST", "/api/checklists/templates", manager(), { name: `T3 ${randomUUID()}`, items });
  expect(response.status(), await response.text()).toBe(201);
  const item = templateWrite.parse(await response.json()).item;
  templates.push(item._id);
  return item;
}

async function checklistOn(request: APIRequestContext, date: string, templateId?: string) {
  const response = await send(request, "POST", `/api/projects/${projectId}/checklists`, manager(), { date, ...(templateId ? { templateId } : {}) });
  expect(response.status(), await response.text()).toBe(201);
  return checklistSchema.parse((await response.json()).item);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  // The standard user supervises this project: D15 lets the supervisor confirm items without checklists:manage.
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 checklists ${randomUUID()}`, clientId: alpha.clients[0], supervisorId: alpha.users.standard_user!.id });
  expect(response.status(), await response.text()).toBe(201);
  projectId = (await response.json()).item._id;
});

test.afterAll(async ({ request }) => {
  for (const id of templates) await send(request, "DELETE", `/api/checklists/templates/${id}`, manager());
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
});

test("templates: list + create shapes; PATCH; archive; includeArchived only for managers", async ({ request }) => {
  const listed = templateList.parse(await (await send(request, "GET", "/api/checklists/templates", as(alpha, "read_only"))).json());
  expect(listed.items.filter((row) => row.isDefault)).toHaveLength(1);
  expect(listed.total).toBe(listed.items.length);
  expect(listed.items.every((row) => row.archivedAt === null)).toBe(true);

  const created = await newTemplate(request, [{ category: "safety", label: "Harness" }, { category: "tools", label: "Drill", required: false }, { itemId: "same", category: "other", label: "A" }, { itemId: "same", category: "other", label: "B" }] as never);
  expect(created).toMatchObject({ isDefault: false, archivedAt: null });
  expect(created.items.map((item) => [item.category, item.label, item.required])).toEqual([["safety", "Harness", true], ["tools", "Drill", false], ["other", "A", true], ["other", "B", true]]);
  expect(new Set(created.items.map((item) => item.itemId)).size).toBe(4);

  const patched = await send(request, "PATCH", `/api/checklists/templates/${created._id}`, manager(), { name: "Renamed", items: [{ category: "documents", label: "Plans" }] });
  await expectStatus(patched, 200);
  expect(templateWrite.parse(await patched.json()).item).toMatchObject({ _id: created._id, name: "Renamed", items: [{ category: "documents", label: "Plans", required: true }] });

  const archived = await send(request, "DELETE", `/api/checklists/templates/${created._id}`, manager());
  await expectStatus(archived, 200);
  expect(await archived.json()).toEqual({ success: true, item: { _id: created._id } });
  await expectStatus(await send(request, "DELETE", `/api/checklists/templates/${created._id}`, manager()), 404, "__i18n__:checklists.errors.templateNotFound");
  await expectStatus(await send(request, "PATCH", `/api/checklists/templates/${created._id}`, manager(), { name: "x" }), 404, "__i18n__:checklists.errors.templateNotFound");
  const active = templateList.parse(await (await send(request, "GET", "/api/checklists/templates", manager())).json());
  expect(active.items.map((row) => row._id)).not.toContain(created._id);
  const all = templateList.parse(await (await send(request, "GET", "/api/checklists/templates?includeArchived=1", manager())).json());
  expect(all.items.find((row) => row._id === created._id)?.archivedAt).not.toBeNull();
  const technician = templateList.parse(await (await send(request, "GET", "/api/checklists/templates?includeArchived=1", as(alpha, "technician"))).json());
  expect(technician.items.map((row) => row._id)).not.toContain(created._id);
});

test("templates: 400 field paths; 404 unknown, malformed and Beta ids", async ({ request }) => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ items: [{ category: "tools", label: "x" }] }, "name"],
    [{ name: " ", items: [{ category: "tools", label: "x" }] }, "name"],
    [{ name: "x".repeat(121), items: [{ category: "tools", label: "x" }] }, "name"],
    [{ name: "x" }, "items"],
    [{ name: "x", items: [{ category: "food", label: "x" }] }, "items.0.category"],
    [{ name: "x", items: [{ category: "tools", label: "" }] }, "items.0.label"],
    [{ name: "x", items: [{ category: "tools", label: "x".repeat(301) }] }, "items.0.label"],
    [{ name: "x", items: [{ category: "tools", label: "x", required: "no" }] }, "items.0.required"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", "/api/checklists/templates", manager(), body), field);
  const template = await newTemplate(request);
  await expectValidationError(await send(request, "PATCH", `/api/checklists/templates/${template._id}`, manager(), { name: "" }), "name");
  await expectValidationError(await send(request, "PATCH", `/api/checklists/templates/${template._id}`, manager(), { items: [] }), "items");
  for (const id of [UNKNOWN_ID, "nope", beta.checklists.template]) {
    await expectStatus(await send(request, "PATCH", `/api/checklists/templates/${id}`, manager(), { name: "x" }), 404, "__i18n__:checklists.errors.templateNotFound");
    await expectStatus(await send(request, "DELETE", `/api/checklists/templates/${id}`, manager()), 404, "__i18n__:checklists.errors.templateNotFound");
  }
});

test("project checklist from an explicit template; GET by id for every viewer; 400 / 404 of the project routes", async ({ request }) => {
  const template = await newTemplate(request);
  const checklist = await checklistOn(request, "2044-06-01", template._id);
  expect(checklist).toMatchObject({ projectId, templateId: template._id, title: template.name, status: "open", completedAt: null, completedBy: null, progress: { confirmed: 0, total: 2, requiredMissing: 1 } });
  expect(checklist.items.map((item) => [item.itemId, item.source, item.required])).toEqual(template.items.map((item) => [item.itemId, "template", item.required]));
  for (const role of ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const) {
    const got = await send(request, "GET", `/api/checklists/${checklist._id}`, as(alpha, role));
    await expectStatus(got, 200);
    expect(checklistWrite.parse(await got.json()).item._id).toBe(checklist._id);
  }

  await expectValidationError(await send(request, "GET", `/api/projects/${projectId}/checklists?date=2044-6-1`, manager()), "date");
  await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/checklists`, manager(), {}), "date");
  await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/checklists`, manager(), { date: "2044-06-02", templateId: "nope" }), "templateId");
  // Another company's template, an unknown one, an archived one: refused, nothing created.
  const archived = await newTemplate(request);
  await expectStatus(await send(request, "DELETE", `/api/checklists/templates/${archived._id}`, manager()), 200);
  for (const templateId of [beta.checklists.template, UNKNOWN_ID, archived._id]) {
    await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/checklists`, manager(), { date: "2044-06-02", templateId }), "templateId");
  }
  const day = await send(request, "GET", `/api/projects/${projectId}/checklists?date=2044-06-02`, manager());
  expect((await day.json()).items).toEqual([]);
  for (const id of [UNKNOWN_ID, "nope", beta.projects.inProgress]) {
    await expectStatus(await send(request, "GET", `/api/projects/${id}/checklists`, manager()), 404, "__i18n__:checklists.errors.projectNotFound");
    await expectStatus(await send(request, "POST", `/api/projects/${id}/checklists`, manager(), { date: "2044-06-02" }), 404, "__i18n__:checklists.errors.projectNotFound");
    await expectStatus(await send(request, "GET", `/api/checklists/${id}`, manager()), 404, "__i18n__:checklists.errors.notFound");
  }
});

test("items: supervisor confirms (D15), note, unconfirm, 400 field paths, unknown item 404; someone not planned cannot complete", async ({ request }) => {
  const checklist = await checklistOn(request, "2044-06-03");
  const first = checklist.items[0].itemId;
  const url = (itemId: string) => `/api/checklists/${checklist._id}/items/${itemId}`;

  const confirmed = await send(request, "PATCH", url(first), as(alpha, "standard_user"), { confirmed: true, note: "Checked" });
  await expectStatus(confirmed, 200);
  const after = checklistWrite.parse(await confirmed.json()).item.items[0];
  expect(after).toMatchObject({ confirmed: true, confirmedBy: { _id: alpha.users.standard_user!.id }, note: "Checked" });
  expect(Date.now() - Date.parse(after.confirmedAt!)).toBeLessThan(5 * 60_000);
  const unconfirmed = checklistWrite.parse(await (await send(request, "PATCH", url(first), manager(), { confirmed: false })).json()).item.items[0];
  expect(unconfirmed).toMatchObject({ confirmed: false, confirmedBy: null, confirmedAt: null, note: "Checked" });

  await expectStatus(await send(request, "PATCH", url(first), as(alpha, "technician"), { confirmed: true }), 403, "__i18n__:checklists.errors.notAllowed");
  await expectStatus(await send(request, "POST", `/api/checklists/${checklist._id}/complete`, as(alpha, "technician")), 403, "__i18n__:checklists.errors.notAllowed");

  await expectValidationError(await send(request, "PATCH", url(first), manager(), { note: "x".repeat(501) }), "note");
  await expectValidationError(await send(request, "PATCH", url(first), manager(), { confirmed: "yes" }), "confirmed");
  await expectValidationError(await send(request, "PATCH", url(first), manager(), { photoMediaId: "nope" }), "photoMediaId");
  await expectValidationError(await send(request, "PATCH", url(first), manager(), { photo: { storageKey: "k", fileName: "x.pdf", mimeType: "application/pdf" } }), "photo.mimeType");
  await expectValidationError(await send(request, "PATCH", url(first), manager(), { photo: { fileName: "x.jpg", mimeType: "image/jpeg" } }), "photo.storageKey");
  await expectStatus(await send(request, "PATCH", url("no-such-item"), manager(), { confirmed: true }), 404, "__i18n__:checklists.errors.itemNotFound");
});

test("photo: presign shape + 400; upload → item → 302 for every viewer, never a storage key; removal → 404", async ({ request }) => {
  const checklist = await checklistOn(request, "2044-06-04");
  const itemId = checklist.items[1].itemId;
  const signed = await send(request, "POST", "/api/checklists/upload-presign", as(alpha, "standard_user"), { fileName: "helmets.jpg", mimeType: "image/jpeg", sizeBytes: 4 });
  await expectStatus(signed, 200);
  const { item: presign } = presignSchema.parse(await signed.json());
  expect(presign.storageKey.startsWith(`companies/${alpha.id}/checklists/`)).toBe(true);
  for (const [body, field] of [
    [{ fileName: "plan.pdf", mimeType: "application/pdf", sizeBytes: 4 }, "mimeType"],
    [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 10 * 1024 * 1024 + 1 }, "sizeBytes"],
    [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 0 }, "sizeBytes"],
    [{ mimeType: "image/jpeg", sizeBytes: 4 }, "fileName"],
  ] as const) {
    await expectValidationError(await send(request, "POST", "/api/checklists/upload-presign", manager(), body), field);
  }
  expect((await request.put(presign.uploadUrl, { data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), headers: { "content-type": "image/jpeg" } })).status()).toBeLessThan(300);

  const photoUrl = `/api/checklists/${checklist._id}/items/${itemId}/photo`;
  expect((await send(request, "GET", photoUrl, manager())).status()).toBe(404);
  const saved = await send(request, "PATCH", `/api/checklists/${checklist._id}/items/${itemId}`, as(alpha, "standard_user"), { photo: { storageKey: presign.storageKey, fileName: "helmets.jpg", mimeType: "image/jpeg" } });
  await expectStatus(saved, 200);
  const savedText = await saved.text();
  expect(savedText).not.toContain(presign.storageKey);
  expect(checklistWrite.parse(JSON.parse(savedText)).item.items[1]).toMatchObject({ photo: { fileName: "helmets.jpg", mimeType: "image/jpeg" }, photoMediaId: null, confirmed: false });
  expect(await (await send(request, "GET", `/api/checklists/${checklist._id}`, as(alpha, "read_only"))).text()).not.toContain(presign.storageKey);
  expect(await (await send(request, "GET", `/api/projects/${projectId}/checklists`, as(alpha, "read_only"))).text()).not.toContain(presign.storageKey);

  for (const role of ["administrator", "secretary", "technician", "read_only"] as const) {
    const download = await send(request, "GET", photoUrl, as(alpha, role));
    expect(download.status(), role).toBe(302);
    expect(download.headers()["location"], role).toBeTruthy();
  }
  expect((await send(request, "GET", `/api/checklists/${checklist._id}/items/${checklist.items[2].itemId}/photo`, manager())).status()).toBe(404);
  expect((await send(request, "GET", `/api/checklists/${checklist._id}/items/no-such-item/photo`, manager())).status()).toBe(404);

  const removed = await send(request, "PATCH", `/api/checklists/${checklist._id}/items/${itemId}`, manager(), { photo: null });
  await expectStatus(removed, 200);
  expect(checklistWrite.parse(await removed.json()).item.items[1].photo).toBeNull();
  expect((await send(request, "GET", photoUrl, manager())).status()).toBe(404);
});
