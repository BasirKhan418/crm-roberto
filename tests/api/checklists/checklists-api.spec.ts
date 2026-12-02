/**
 * M05/B3: checklist API contract on Alpha (construction ON): 401, role matrix (templates: managers write, others read;
 * checklists:create for a project/day; item confirmation only for the people planned that day, the supervisor or a
 * manager), response shape, idempotent creation (201 then 200), completion guard (409 + missing[]), completed lock,
 * 400 / 404 (unknown and Beta ids). Uses its own draft project (deleted afterwards), never the seeded checklist.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const person = z.object({ _id: z.string(), name: z.string() }).nullable();
const itemSchema = z.object({
  itemId: z.string(),
  category: z.enum(["materials", "tools", "machinery", "safety", "documents", "instructions", "other"]),
  label: z.string(),
  required: z.boolean(),
  source: z.enum(["template", "material_requirement", "manual"]),
  confirmed: z.boolean(),
  confirmedBy: person,
  confirmedAt: z.string().nullable(),
  note: z.string(),
  photoMediaId: z.string().nullable(),
  photo: z.object({ fileName: z.string(), mimeType: z.string() }).nullable(),
}).strict();
const checklistSchema = z.object({
  _id: z.string(),
  projectId: z.string(),
  project: z.object({ _id: z.string(), number: z.string(), name: z.string() }).nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  templateId: z.string().nullable(),
  title: z.string(),
  status: z.enum(["open", "completed"]),
  completedAt: z.string().nullable(),
  completedBy: person,
  items: z.array(itemSchema),
  progress: z.object({ confirmed: z.number(), total: z.number(), requiredMissing: z.number() }),
}).strict();

const DAY = "2031-03-12";
let projectId = "";
let assignmentId = "";

async function draftProject(request: APIRequestContext) {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `Checklist API ${randomUUID()}`, clientId: alpha.clients[0], supervisorId: alpha.users.manager!.id });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).item._id as string;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  projectId = await draftProject(request);
});

test.afterAll(async ({ request }) => {
  if (assignmentId) await send(request, "DELETE", `/api/projects/${projectId}/assignments/${assignmentId}`, as(alpha, "manager"));
  await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha));
});

test("401 without a session", async ({ request }) => {
  for (const [method, url] of [["GET", "/api/checklists/templates"], ["POST", `/api/projects/${projectId}/checklists`], ["PATCH", `/api/checklists/${alpha.checklists.today}/items/default-helmets`], ["POST", `/api/checklists/${alpha.checklists.today}/complete`]] as const) {
    expect((await send(request, method, url, {}, {})).status()).toBe(401);
  }
});

test("templates: everyone with checklists:view reads (default first); only managers write", async ({ request }) => {
  const listed = await send(request, "GET", "/api/checklists/templates", as(alpha, "technician"));
  await expectStatus(listed, 200);
  const items = (await listed.json()).items as Array<{ _id: string; isDefault: boolean; items: unknown[] }>;
  expect(items[0]).toMatchObject({ _id: alpha.checklists.template, isDefault: true });
  for (const role of ["technician", "standard_user", "secretary", "read_only"] as const) {
    await expectStatus(await send(request, "POST", "/api/checklists/templates", as(alpha, role), { name: "x", items: [{ category: "tools", label: "x" }] }), 403, "Forbidden");
  }
  await expectValidationError(await send(request, "POST", "/api/checklists/templates", as(alpha, "manager"), { name: "x", items: [] }), "items");
  const created = await send(request, "POST", "/api/checklists/templates", as(alpha, "manager"), { name: `Tpl ${randomUUID()}`, items: [{ category: "safety", label: "Harness" }] });
  await expectStatus(created, 201);
  const id = (await created.json()).item._id as string;
  await expectStatus(await send(request, "DELETE", `/api/checklists/templates/${id}`, as(alpha, "manager")), 200);
  await expectStatus(await send(request, "PATCH", `/api/checklists/templates/${beta.checklists.template}`, as(alpha, "manager"), { name: "x" }), 404);
});

test("creates the project's checklist for a day once (201 then 200), full shape", async ({ request }) => {
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "secretary"), { date: DAY }), 403, "Forbidden");
  await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "manager"), { date: "12/03/2031" }), "date");
  const first = await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "manager"), { date: DAY });
  await expectStatus(first, 201);
  const body = await first.json();
  const checklist = checklistSchema.parse(body.item);
  expect(body.created).toBe(true);
  expect(checklist).toMatchObject({ projectId, date: DAY, status: "open", templateId: alpha.checklists.template });
  const again = await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "technician"), { date: DAY });
  await expectStatus(again, 200);
  expect((await again.json()).item._id).toBe(checklist._id);
  const listed = await send(request, "GET", `/api/projects/${projectId}/checklists?date=${DAY}`, as(alpha, "read_only"));
  expect((await listed.json()).items.map((row: { _id: string }) => row._id)).toEqual([checklist._id]);
  await expectStatus(await send(request, "GET", `/api/projects/${beta.projects.inProgress}/checklists`, as(alpha)), 404);
});

test("confirmation: 403 until the technician is planned that day; then confirm, guard, complete, lock", async ({ request }) => {
  const checklist = checklistSchema.parse((await (await send(request, "POST", `/api/projects/${projectId}/checklists`, as(alpha, "manager"), { date: DAY })).json()).item);
  const url = (itemId: string) => `/api/checklists/${checklist._id}/items/${itemId}`;
  await expectStatus(await send(request, "PATCH", url(checklist.items[0].itemId), as(alpha, "technician"), { confirmed: true }), 403, "__i18n__:checklists.errors.notAllowed");

  const assigned = await send(request, "POST", `/api/projects/${projectId}/assignments`, as(alpha, "manager"), { userId: alpha.users.technician!.id, startDate: DAY, endDate: DAY, startTime: "07:30" });
  await expectStatus(assigned, 201);
  assignmentId = (await assigned.json()).item._id;

  const confirmed = await send(request, "PATCH", url(checklist.items[0].itemId), as(alpha, "technician"), { confirmed: true, confirmedBy: alpha.users.administrator!.id });
  await expectStatus(confirmed, 200);
  const after = checklistSchema.parse((await confirmed.json()).item);
  expect(after.items[0]).toMatchObject({ confirmed: true, confirmedBy: { _id: alpha.users.technician!.id } });
  expect(after.progress.confirmed).toBe(1);

  const incomplete = await send(request, "POST", `/api/checklists/${checklist._id}/complete`, as(alpha, "technician"));
  expect(incomplete.status()).toBe(409);
  const guard = await incomplete.json();
  expect(guard.code).toBe("checklist_incomplete");
  expect(guard.missing).toHaveLength(checklist.items.length - 1);

  for (const item of checklist.items.slice(1)) {
    await expectStatus(await send(request, "PATCH", url(item.itemId), as(alpha, "technician"), { confirmed: true }), 200);
  }
  const done = await send(request, "POST", `/api/checklists/${checklist._id}/complete`, as(alpha, "technician"));
  await expectStatus(done, 200);
  expect(checklistSchema.parse((await done.json()).item)).toMatchObject({ status: "completed", completedBy: { _id: alpha.users.technician!.id } });
  const locked = await send(request, "PATCH", url(checklist.items[0].itemId), as(alpha, "manager"), { confirmed: false });
  expect(locked.status()).toBe(409);
  expect((await locked.json()).code).toBe("checklist_completed");
});

test("404 on unknown and Beta checklist ids; 400 on an empty item update", async ({ request }) => {
  for (const id of [UNKNOWN_ID, beta.checklists.today]) {
    await expectStatus(await send(request, "GET", `/api/checklists/${id}`, as(alpha)), 404);
    await expectStatus(await send(request, "PATCH", `/api/checklists/${id}/items/default-helmets`, as(alpha), { confirmed: true }), 404);
    await expectStatus(await send(request, "POST", `/api/checklists/${id}/complete`, as(alpha)), 404);
  }
  await expectValidationError(await send(request, "PATCH", `/api/checklists/${alpha.checklists.today}/items/default-helmets`, as(alpha), {}), "confirmed");
});
