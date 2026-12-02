/**
 * M05/T3: absence API contract gaps not covered by tests/api/absences/absences-api.spec.ts, on Alpha:
 * reject + cancel transitions with full response shapes (D10 cancel rules), approve with conflicts[] (D11 shape),
 * on-behalf requests (D9 sickness approved directly, other types stay pending), presign shape + 400, a private
 * attachment end to end (no storage key in any response, key reuse refused), list filters + pagination bounds, and
 * 400 / 404 field paths for every absence route. Role matrix + 401: t3-role-matrix.spec.ts.
 * Every request uses its own far-future week (2045–2046, one week per request) and is cancelled afterwards.
 */
import { randomInt, randomUUID } from "crypto";

import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID, type Role } from "../helpers";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const person = z.object({ _id: z.string(), name: z.string() }).strict();
const absenceSchema = z
  .object({
    _id: z.string(),
    userId: z.string(),
    user: person.nullable(),
    type: z.enum(["holiday", "sickness", "training", "unpaid", "other"]),
    startDate: day,
    endDate: day,
    halfDayStart: z.boolean(),
    halfDayEnd: z.boolean(),
    workingDays: z.number(),
    reason: z.string(),
    attachment: z.object({ fileName: z.string(), mimeType: z.string() }).strict().nullable(),
    status: z.enum(["pending", "approved", "rejected", "cancelled"]),
    reviewedBy: person.nullable(),
    reviewedAt: z.string().datetime().nullable(),
    reviewNote: z.string(),
    createdBy: z.string(),
    createdAt: z.string().datetime().nullable(),
  })
  .strict();
const conflictSchema = z.object({ assignmentId: z.string(), projectId: z.string(), projectNumber: z.string(), projectName: z.string(), date: day, from: day, to: day }).strict();
const writeSchema = z.object({ success: z.literal(true), item: absenceSchema, conflicts: z.array(conflictSchema) }).strict();
const cancelSchema = z.object({ success: z.literal(true), item: absenceSchema }).strict();
const listSchema = z
  .object({ success: z.literal(true), items: z.array(absenceSchema), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict() })
  .strict();
const presignSchema = z.object({ success: z.literal(true), item: z.object({ uploadUrl: z.string().url(), storageKey: z.string(), expiresIn: z.number().int().positive().max(300) }).strict() }).strict();

/** One distinct Monday–Friday per request in 2045–2046 (random start, then consecutive weeks: no overlap inside this file). */
const FIRST_MONDAY = Date.UTC(2045, 0, 2);
let week = randomInt(0, 60);
function nextWeek(): { startDate: string; endDate: string } {
  const monday = FIRST_MONDAY + 7 * 86_400_000 * (week++ % 100);
  return { startDate: new Date(monday).toISOString().slice(0, 10), endDate: new Date(monday + 4 * 86_400_000).toISOString().slice(0, 10) };
}

const created: string[] = [];
const cleanup: Array<(api: APIRequestContext) => Promise<APIResponse>> = [];

async function request_(api: APIRequestContext, role: Role, body: Record<string, unknown>) {
  const response = await send(api, "POST", "/api/absences", as(alpha, role), body);
  expect(response.status(), await response.text()).toBe(201);
  const parsed = writeSchema.parse(await response.json());
  created.push(parsed.item._id);
  return parsed.item;
}

test.describe.configure({ mode: "serial" });

test.afterAll(async ({ request }) => {
  for (const id of created) await send(request, "POST", `/api/absences/${id}/cancel`, as(alpha, "administrator"), { note: "T3 cleanup" });
  for (const step of cleanup.reverse()) expect((await step(request)).status(), "cleanup").toBe(200);
});

test("reject: manager refuses a pending request (full shape); terminal afterwards; own review 403", async ({ request }) => {
  const item = await request_(request, "secretary", { type: "training", ...nextWeek(), reason: "Course" });
  const rejected = await send(request, "POST", `/api/absences/${item._id}/reject`, as(alpha, "manager"), { note: "Busy week" });
  await expectStatus(rejected, 200);
  const body = writeSchema.parse(await rejected.json());
  expect(body.item).toMatchObject({ _id: item._id, status: "rejected", reviewNote: "Busy week", reviewedBy: { _id: alpha.users.manager!.id } });
  expect(body.conflicts).toEqual([]);
  for (const action of ["approve", "reject"]) {
    await expectStatus(await send(request, "POST", `/api/absences/${item._id}/${action}`, as(alpha, "administrator"), {}), 409, "__i18n__:absences.errors.invalidTransition");
  }
  await expectStatus(await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "secretary"), {}), 409, "__i18n__:absences.errors.invalidTransition");

  const own = await request_(request, "manager", { type: "holiday", ...nextWeek() });
  await expectStatus(await send(request, "POST", `/api/absences/${own._id}/reject`, as(alpha, "manager"), {}), 403, "__i18n__:absences.errors.ownReview");
});

test("approve over a planned site day → conflicts[] (D11 shape); the manager cancels the approved request with a note", async ({ request }) => {
  const range = nextWeek();
  const project = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 absences ${randomUUID()}`, clientId: alpha.clients[0] });
  expect(project.status()).toBe(201);
  const projectId = (await project.json()).item._id as string;
  cleanup.push((api) => send(api, "DELETE", `/api/projects/${projectId}`, as(alpha)));
  const assigned = await send(request, "POST", `/api/projects/${projectId}/assignments`, as(alpha, "manager"), { userId: alpha.users.secretary!.id, startDate: range.endDate, endDate: range.endDate });
  expect(assigned.status(), await assigned.text()).toBe(201);
  const assignmentId = (await assigned.json()).item._id as string;
  cleanup.push((api) => send(api, "DELETE", `/api/projects/${projectId}/assignments/${assignmentId}`, as(alpha, "manager")));

  const item = await request_(request, "secretary", { type: "holiday", ...range });
  const approved = await send(request, "POST", `/api/absences/${item._id}/approve`, as(alpha, "manager"), {});
  await expectStatus(approved, 200);
  const body = writeSchema.parse(await approved.json());
  expect(body.item).toMatchObject({ status: "approved", reviewNote: "" });
  expect(body.conflicts).toEqual([expect.objectContaining({ assignmentId, projectId, date: range.endDate, from: range.endDate, to: range.endDate })]);

  // D10: the owner (no manage) cannot cancel an approved request; a manager can, with a note only.
  await expectStatus(await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "secretary"), {}), 403, "__i18n__:absences.errors.cancelForbidden");
  await expectValidationError(await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "manager"), { note: "  " }), "note");
  const cancelled = await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "manager"), { note: "Site moved" });
  await expectStatus(cancelled, 200);
  expect(cancelSchema.parse(await cancelled.json()).item).toMatchObject({ status: "cancelled", reviewNote: "Site moved", reviewedBy: { _id: alpha.users.manager!.id } });
});

test("cancel: the owner cancels a pending request (200, shape); a colleague gets 404; twice → 409", async ({ request }) => {
  const item = await request_(request, "standard_user", { type: "other", ...nextWeek(), halfDayStart: true });
  expect(item.workingDays).toBe(4.5);
  await expectStatus(await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "secretary"), {}), 404, "__i18n__:absences.errors.notFound");
  await expectValidationError(await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "standard_user"), { note: "x".repeat(1001) }), "note");
  const cancelled = await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "standard_user"), {});
  await expectStatus(cancelled, 200);
  expect(cancelSchema.parse(await cancelled.json()).item).toMatchObject({ _id: item._id, status: "cancelled", reviewedBy: null });
  await expectStatus(await send(request, "POST", `/api/absences/${item._id}/cancel`, as(alpha, "standard_user"), {}), 409, "__i18n__:absences.errors.invalidTransition");
});

test("on behalf (absences:manage): a sickness may be approved directly (D9), any other type stays pending", async ({ request }) => {
  const sick = await request_(request, "manager", { type: "sickness", ...nextWeek(), userId: alpha.users.secretary!.id, status: "approved" });
  expect(sick).toMatchObject({ userId: alpha.users.secretary!.id, createdBy: alpha.users.manager!.id, status: "approved", reviewedBy: { _id: alpha.users.manager!.id } });
  expect(sick.reviewedAt).not.toBeNull();
  const holiday = await request_(request, "administrator", { type: "holiday", ...nextWeek(), userId: alpha.users.secretary!.id, status: "approved" });
  expect(holiday).toMatchObject({ userId: alpha.users.secretary!.id, createdBy: alpha.users.administrator!.id, status: "pending", reviewedBy: null, reviewedAt: null });
  // The team list filters by person; "mine" ignores a userId filter.
  const team = listSchema.parse(await (await send(request, "GET", `/api/absences?scope=team&userId=${alpha.users.secretary!.id}&limit=100`, as(alpha, "manager"))).json());
  expect(team.items.every((row) => row.userId === alpha.users.secretary!.id)).toBe(true);
  expect(team.items.map((row) => row._id)).toEqual(expect.arrayContaining([sick._id, holiday._id]));
  const mine = listSchema.parse(await (await send(request, "GET", `/api/absences?scope=mine&userId=${alpha.users.secretary!.id}&limit=100`, as(alpha, "manager"))).json());
  expect(mine.items.every((row) => row.userId === alpha.users.manager!.id)).toBe(true);
});

test("presign: shape, private key under the company's absences area, 400 field paths", async ({ request }) => {
  const signed = await send(request, "POST", "/api/absences/upload-presign", as(alpha, "technician"), { fileName: "note.pdf", mimeType: "application/pdf", sizeBytes: 1024 });
  await expectStatus(signed, 200);
  const { item } = presignSchema.parse(await signed.json());
  expect(item.storageKey.startsWith(`companies/${alpha.id}/absences/`)).toBe(true);
  expect(item.storageKey.endsWith("note.pdf")).toBe(true);
  const headers = as(alpha, "technician");
  await expectValidationError(await send(request, "POST", "/api/absences/upload-presign", headers, { fileName: "x.html", mimeType: "text/html", sizeBytes: 10 }), "mimeType");
  await expectValidationError(await send(request, "POST", "/api/absences/upload-presign", headers, { fileName: "x.pdf", mimeType: "application/pdf", sizeBytes: 10 * 1024 * 1024 + 1 }), "sizeBytes");
  await expectValidationError(await send(request, "POST", "/api/absences/upload-presign", headers, { fileName: "x.pdf", mimeType: "application/pdf", sizeBytes: 0 }), "sizeBytes");
  await expectValidationError(await send(request, "POST", "/api/absences/upload-presign", headers, { mimeType: "application/pdf", sizeBytes: 10 }), "fileName");
  await expectValidationError(await send(request, "POST", "/api/absences/upload-presign", headers, { fileName: "x.pdf", mimeType: "application/pdf", sizeBytes: "10" }), "sizeBytes");
});

test("attachment end to end: upload, request, owner + manager redirect, colleague 404, never a storage key, key reuse refused", async ({ request }) => {
  const owner = as(alpha, "standard_user");
  const signed = presignSchema.parse(await (await send(request, "POST", "/api/absences/upload-presign", owner, { fileName: "sick-note.pdf", mimeType: "application/pdf", sizeBytes: 9 })).json()).item;
  expect((await request.put(signed.uploadUrl, { data: Buffer.from("%PDF-1.4\n"), headers: { "content-type": "application/pdf" } })).status()).toBeLessThan(300);
  const attachment = { storageKey: signed.storageKey, fileName: "sick-note.pdf", mimeType: "application/pdf", sizeBytes: 9 };
  const response = await send(request, "POST", "/api/absences", owner, { type: "sickness", ...nextWeek(), attachment });
  expect(response.status(), await response.text()).toBe(201);
  const text = await response.text();
  expect(text).not.toContain(signed.storageKey);
  const item = writeSchema.parse(JSON.parse(text)).item;
  created.push(item._id);
  expect(item.attachment).toEqual({ fileName: "sick-note.pdf", mimeType: "application/pdf" });

  const listed = await (await send(request, "GET", "/api/absences?scope=team&limit=100", as(alpha, "manager"))).text();
  expect(listed).not.toContain(signed.storageKey);
  for (const role of ["standard_user", "manager", "administrator"] as const) {
    const download = await send(request, "GET", `/api/absences/${item._id}/attachment`, as(alpha, role));
    expect(download.status(), role).toBe(302);
    expect(download.headers()["location"]).toBeTruthy();
  }
  for (const role of ["secretary", "technician", "read_only"] as const) {
    const refused = await send(request, "GET", `/api/absences/${item._id}/attachment`, as(alpha, role));
    expect(refused.status(), role).toBe(404);
    expect(refused.headers()["location"]).toBeUndefined();
  }
  // The same stored file cannot be attached to a second request.
  await expectValidationError(await send(request, "POST", "/api/absences", owner, { type: "sickness", ...nextWeek(), attachment }), "attachment.storageKey");
});

test("POST 400 field paths", async ({ request }) => {
  const headers = as(alpha, "secretary");
  const base = { type: "holiday", startDate: "2045-06-05", endDate: "2045-06-06" };
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...base, type: undefined }, "type"],
    [{ ...base, startDate: "2045-02-30" }, "startDate"],
    [{ ...base, endDate: undefined }, "endDate"],
    [{ ...base, endDate: "2046-06-07" }, "endDate"],
    [{ ...base, endDate: base.startDate, halfDayStart: true, halfDayEnd: true }, "halfDayEnd"],
    [{ ...base, halfDayStart: "yes" }, "halfDayStart"],
    [{ ...base, reason: "x".repeat(1001) }, "reason"],
    [{ ...base, status: "archived" }, "status"],
    [{ ...base, userId: "someone" }, "userId"],
    [{ ...base, attachment: { storageKey: "k", fileName: "a.exe", mimeType: "application/x-msdownload" } }, "attachment.mimeType"],
    [{ ...base, attachment: { fileName: "a.pdf", mimeType: "application/pdf" } }, "attachment.storageKey"],
    [{ ...base, attachment: { storageKey: `companies/${alpha.id}/absences/2045/06/x-a.pdf`, fileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 10 * 1024 * 1024 + 1 } }, "attachment.sizeBytes"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", "/api/absences", headers, body), field);
  await expectValidationError(await send(request, "POST", `/api/absences/${UNKNOWN_ID}/approve`, as(alpha, "manager"), { note: "x".repeat(1001) }), "note");
  await expectValidationError(await send(request, "POST", `/api/absences/${UNKNOWN_ID}/reject`, as(alpha, "manager"), { note: 42 }), "note");
});

test("list: filters, limit 100 accepted, 101 / 0 / page 0 / bad scope / bad dates → 400, beyond the end → empty", async ({ request }) => {
  const item = await request_(request, "secretary", { type: "unpaid", ...nextWeek() });
  const headers = as(alpha, "manager");
  const filtered = listSchema.parse(await (await send(request, "GET", `/api/absences?scope=team&type=unpaid&status=pending&from=${item.startDate}&to=${item.endDate}&limit=100`, headers)).json());
  expect(filtered.items.map((row) => row._id)).toContain(item._id);
  expect(filtered.items.every((row) => row.type === "unpaid" && row.status === "pending")).toBe(true);
  expect(filtered.pagination.limit).toBe(100);
  const other = listSchema.parse(await (await send(request, "GET", `/api/absences?scope=team&type=holiday&from=${item.startDate}&to=${item.endDate}`, headers)).json());
  expect(other.items.map((row) => row._id)).not.toContain(item._id);
  const paged = listSchema.parse(await (await send(request, "GET", "/api/absences?scope=team&limit=1&page=1", headers)).json());
  expect(paged.items).toHaveLength(1);
  expect(paged.pagination).toMatchObject({ page: 1, limit: 1 });
  expect(paged.pagination.totalPages).toBe(paged.pagination.total);
  const beyond = listSchema.parse(await (await send(request, "GET", `/api/absences?scope=team&limit=100&page=${paged.pagination.total + 1}`, headers)).json());
  expect(beyond.items).toEqual([]);

  for (const [query, field] of [
    ["limit=101", "limit"],
    ["limit=0", "limit"],
    ["page=0", "page"],
    ["scope=everyone", "scope"],
    ["status=archived", "status"],
    ["type=beach", "type"],
    ["from=2045-13-01", "from"],
    ["from=2045-06-10&to=2045-06-01", "to"],
    ["userId=nope", "userId"],
  ]) {
    await expectValidationError(await send(request, "GET", `/api/absences?scope=team&${query}`, headers), field);
  }
});

test("404: unknown, malformed and Beta ids on every id route", async ({ request }) => {
  const headers = as(alpha, "administrator");
  for (const id of [UNKNOWN_ID, "not-an-id", beta.absences.pending, beta.absences.sickNote]) {
    for (const action of ["approve", "reject", "cancel"]) {
      await expectStatus(await send(request, "POST", `/api/absences/${id}/${action}`, headers, { note: "x" }), 404, "__i18n__:absences.errors.notFound");
    }
    const download = await send(request, "GET", `/api/absences/${id}/attachment`, headers);
    expect(download.status(), id).toBe(404);
    expect(download.headers()["location"]).toBeUndefined();
  }
  // An absence without an attachment → 404 as well.
  expect((await send(request, "GET", `/api/absences/${alpha.absences.pending}/attachment`, headers)).status()).toBe(404);
});
