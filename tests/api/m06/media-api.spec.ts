/**
 * M06/B5 (T3): project media API contract on Alpha, on two draft projects created here (deleted afterwards):
 * presign shape (≤ 300 s), presigned PUT of the committed fixtures, finalisation, inline processing until "ready",
 * strict Zod response schemas, the three file variants (302 → bytes; the original is byte-identical), no storage key and
 * no location (keepGps off) in any response, 400 field paths, 404 for unknown / Beta ids and for a technician who is not
 * on the project, another company's storage key → 400, a key attached twice → 409, PATCH / DELETE rules, list filters
 * and pagination (cap 100, page past the end), media_added for the managers.
 * 402 (quota) needs a company quota change: proven through the real route handlers in
 * tests/integration/media/media-upload.test.ts (Alpha's quota is shared by parallel specs, so it is never lowered here).
 */
import { createHash, randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const fixture = (name: string) => readFileSync(path.join(process.cwd(), "tests", "fixtures", "images", name));
const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");

const PHASE = z.enum(["before", "during", "after"]);
const CATEGORY = z.enum(["progress", "defect", "incident", "unexpected", "delivery", "document", "other"]);
const fileUrl = z.string().regex(/^\/api\/projects\/[a-f0-9]{24}\/media\/[a-f0-9]{24}\/file\?variant=(original|display|thumb)$/);
const previewUrl = z.string().regex(/^\/api\/projects\/[a-f0-9]{24}\/media\/[a-f0-9]{24}\/file\?variant=preview$/);
const mediaSchema = z
  .object({
    _id: z.string().regex(/^[a-f0-9]{24}$/),
    projectId: z.string(),
    workItemId: z.string().nullable(),
    kind: z.enum(["photo", "video", "document", "comment"]),
    phase: PHASE,
    category: CATEGORY,
    title: z.string().nullable(),
    comment: z.string().nullable(),
    file: z
      .object({
        originalName: z.string().nullable(),
        mimeType: z.string().nullable(),
        sizeBytes: z.number().int().nullable(),
        checksum: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
        width: z.number().int().nullable(),
        height: z.number().int().nullable(),
      })
      .strict()
      .nullable(),
    thumbnail: z.object({ width: z.number().int().nullable(), height: z.number().int().nullable() }).strict().nullable(),
    hasThumbnail: z.boolean(),
    hasDisplay: z.boolean(),
    /** Client report 18 Dec 2026 (I13): display / thumb point to the original (variant=preview) until processed. */
    preview: z.boolean(),
    urls: z.object({ original: fileUrl.nullable(), display: fileUrl.or(previewUrl).nullable(), thumb: fileUrl.or(previewUrl).nullable() }).strict(),
    processingStatus: z.enum(["pending", "ready", "failed"]),
    processingError: z.string().nullable(),
    capturedAt: z.string().datetime().nullable(),
    uploadedBy: z.object({ _id: z.string(), name: z.string().nullable() }).strict(),
    sharedExternally: z.boolean(),
    linkedAmendmentId: z.string().nullable(),
    createdAt: z.string().datetime().nullable(),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();
const itemResponse = z.object({ success: z.literal(true), item: mediaSchema }).strict();
const listResponse = z
  .object({
    success: z.literal(true),
    items: z.array(mediaSchema),
    pagination: z.object({ page: z.number().int(), limit: z.number().int(), total: z.number().int(), totalPages: z.number().int() }).strict(),
  })
  .strict();
const presignResponse = z
  .object({
    success: z.literal(true),
    item: z.object({ uploadUrl: z.string().url(), storageKey: z.string(), mediaDraftToken: z.string().min(20), expiresIn: z.number().int().positive().max(300) }).strict(),
  })
  .strict();

const manager = () => as(alpha, "manager");
const technician = () => as(alpha, "technician");
let teamProject = "";
let emptyProject = "";
const created: Array<[string, string]> = [];

async function newProject(request: APIRequestContext, body: Record<string, unknown>): Promise<string> {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `M06 media ${randomUUID()}`, clientId: alpha.clients[0], ...body });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).item._id;
}

async function presign(request: APIRequestContext, projectId: string, headers: Record<string, string>, body: Record<string, unknown>) {
  const response = await send(request, "POST", `/api/projects/${projectId}/media/presign`, headers, body);
  expect(response.status(), await response.text()).toBe(200);
  return presignResponse.parse(await response.json()).item;
}

async function upload(request: APIRequestContext, projectId: string, headers: Record<string, string>, file: { name: string; type: string; body: Buffer; kind: string }, extra: Record<string, unknown> = {}) {
  const signed = await presign(request, projectId, headers, { fileName: file.name, mimeType: file.type, sizeBytes: file.body.length, kind: file.kind });
  expect((await request.put(signed.uploadUrl, { data: file.body, headers: { "content-type": file.type } })).status()).toBeLessThan(300);
  const response = await send(request, "POST", `/api/projects/${projectId}/media`, headers, { kind: file.kind, storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken, ...extra });
  return { response, signed };
}

async function uploadOk(request: APIRequestContext, projectId: string, headers: Record<string, string>, file: { name: string; type: string; body: Buffer; kind: string }, extra: Record<string, unknown> = {}) {
  const { response, signed } = await upload(request, projectId, headers, file, extra);
  expect(response.status(), await response.text()).toBe(201);
  const item = itemResponse.parse(await response.json()).item;
  created.push([projectId, item._id]);
  return { item, signed };
}

/** Inline processing runs right after the response; wait for its result (bounded). */
async function waitProcessed(request: APIRequestContext, projectId: string, mediaId: string) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const item = itemResponse.parse(await (await send(request, "GET", `/api/projects/${projectId}/media/${mediaId}`, manager())).json()).item;
    if (item.processingStatus !== "pending") return item;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`media ${mediaId} still pending`);
}

async function fetchVariant(request: APIRequestContext, projectId: string, mediaId: string, variant: string, headers = manager()) {
  const redirect = await send(request, "GET", `/api/projects/${projectId}/media/${mediaId}/file?variant=${variant}`, headers);
  expect(redirect.status(), await redirect.text()).toBe(302);
  const location = new URL(redirect.headers()["location"]);
  expect(Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
  expect(redirect.headers()["cache-control"]).toContain("no-store");
  const file = await request.get(location.toString());
  expect(file.status()).toBe(200);
  return Buffer.from(await file.body());
}

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => strings(item, out));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => strings(item, out));
  return out;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  teamProject = await newProject(request, { supervisorId: alpha.users.technician!.id });
  emptyProject = await newProject(request, {});
});

test.afterAll(async ({ request }) => {
  for (const [projectId, mediaId] of created) await send(request, "DELETE", `/api/projects/${projectId}/media/${mediaId}`, manager());
  for (const id of [teamProject, emptyProject]) expect((await send(request, "DELETE", `/api/projects/${id}`, as(alpha))).status()).toBe(200);
});

test("presign → PUT → create → processed: shapes, file variants, original byte-identical, no storage key, no location", async ({ request }) => {
  const body = fixture("sample-gps.jpg");
  const { item, signed } = await uploadOk(request, teamProject, technician(), { name: "Façade nord.jpg", type: "image/jpeg", body, kind: "photo" }, { phase: "before", category: "progress", title: "North wall", location: { lat: 49.6, lng: 6.1 } });
  expect(signed.storageKey).toMatch(new RegExp(`^companies/${alpha.id}/media/${teamProject}/[0-9a-f-]{36}/original\\.jpg$`));
  expect(item).toMatchObject({ projectId: teamProject, kind: "photo", phase: "before", title: "North wall", processingStatus: "pending", uploadedBy: { _id: alpha.users.technician!.id }, file: { originalName: "Façade nord.jpg", sizeBytes: body.length, checksum: sha(body) } });

  const ready = await waitProcessed(request, teamProject, item._id);
  expect(ready).toMatchObject({ processingStatus: "ready", hasThumbnail: true, hasDisplay: true, thumbnail: { width: 400, height: 215 }, file: { width: 2600, height: 1400 }, capturedAt: "2026-05-20T12:30:00.000Z" });
  expect(sha(await fetchVariant(request, teamProject, item._id, "original"))).toBe(sha(body));
  const display = await fetchVariant(request, teamProject, item._id, "display");
  const thumb = await fetchVariant(request, teamProject, item._id, "thumb", technician());
  for (const derivative of [display, thumb]) {
    expect([...derivative.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(derivative.includes(Buffer.from("Exif\0\0"))).toBe(false); // no EXIF segment (date, GPS) in the derivatives
  }
  expect(thumb.length).toBeLessThan(display.length);

  for (const payload of [
    await (await send(request, "GET", `/api/projects/${teamProject}/media/${item._id}`, manager())).json(),
    await (await send(request, "GET", `/api/projects/${teamProject}/media`, manager())).json(),
  ]) {
    expect(strings(payload).filter((value) => value.includes("companies/") || value.includes("original."))).toEqual([]);
    expect(JSON.stringify(payload)).not.toContain('"location"');
  }
});

test("HEIC photo from an iPhone is processed; documents and comments need no processing", async ({ request }) => {
  const heic = fixture("sample.heic");
  const { item } = await uploadOk(request, teamProject, manager(), { name: "IMG_0042.HEIC", type: "image/heic", body: heic, kind: "photo" });
  expect(await waitProcessed(request, teamProject, item._id)).toMatchObject({ processingStatus: "ready", hasThumbnail: true, file: { mimeType: "image/heic", width: 2600, height: 1400 } });
  expect(sha(await fetchVariant(request, teamProject, item._id, "original"))).toBe(sha(heic));

  const { item: pdf } = await uploadOk(request, teamProject, manager(), { name: "plan.pdf", type: "application/pdf", body: Buffer.from("%PDF-1.4\n% m06\n%%EOF\n"), kind: "document" });
  expect(await waitProcessed(request, teamProject, pdf._id)).toMatchObject({ processingStatus: "ready", hasThumbnail: false, hasDisplay: false, urls: { display: null, thumb: null } });
  await expectStatus(await send(request, "GET", `/api/projects/${teamProject}/media/${pdf._id}/file?variant=thumb`, manager()), 404, "__i18n__:projectMedia.fileNotFound");

  const comment = await send(request, "POST", `/api/projects/${teamProject}/media`, technician(), { kind: "comment", comment: "Water in the basement", category: "unexpected" });
  expect(comment.status()).toBe(201);
  const commentItem = itemResponse.parse(await comment.json()).item;
  created.push([teamProject, commentItem._id]);
  expect(commentItem).toMatchObject({ kind: "comment", processingStatus: "ready", file: null });
});

test("defect reported by the technician → media_added for the managers (not for the uploader)", async ({ request }) => {
  const { item } = await uploadOk(request, teamProject, technician(), { name: "crack.jpg", type: "image/jpeg", body: fixture("sample.jpg"), kind: "photo" }, { category: "defect", title: `Crack ${randomUUID()}` });
  const managerNotifications = (await (await send(request, "GET", "/api/notifications", manager())).json()).data as Array<{ type: string; entityId: string; link: string }>;
  expect(managerNotifications.find((row) => row.type === "media_added" && String(row.entityId) === item._id)).toMatchObject({ link: `/projects/${teamProject}?tab=photos` });
  const own = (await (await send(request, "GET", "/api/notifications", technician())).json()).data as Array<{ type: string; entityId: string }>;
  expect(own.some((row) => row.type === "media_added" && String(row.entityId) === item._id)).toBe(false);
});

test("400 field paths (presign and create)", async ({ request }) => {
  const base = { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 100, kind: "photo" };
  for (const [body, field] of [
    [{ ...base, mimeType: "application/x-msdownload" }, "mimeType"],
    [{ ...base, mimeType: "application/pdf" }, "mimeType"],
    [{ ...base, kind: "comment" }, "kind"],
    [{ ...base, kind: "audio" }, "kind"],
    [{ ...base, sizeBytes: 0 }, "sizeBytes"],
    [{ ...base, sizeBytes: 26 * 1024 * 1024 }, "sizeBytes"],
    [{ ...base, fileName: "" }, "fileName"],
  ] as const) {
    await expectValidationError(await send(request, "POST", `/api/projects/${teamProject}/media/presign`, manager(), body), field);
  }
  const signed = await presign(request, teamProject, manager(), base);
  for (const [body, field] of [
    [{ kind: "photo" }, "storageKey"],
    [{ kind: "photo", storageKey: signed.storageKey }, "mediaDraftToken"],
    [{ kind: "comment" }, "comment"],
    [{ kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken }, "storageKey"], // nothing uploaded
    [{ kind: "photo", storageKey: signed.storageKey, mediaDraftToken: "forged.token" }, "mediaDraftToken"],
    [{ kind: "document", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken }, "kind"],
    [{ kind: "comment", comment: "x", workItemId: UNKNOWN_ID }, "workItemId"],
    [{ kind: "comment", comment: "x", capturedAt: "yesterday" }, "capturedAt"],
    [{ kind: "comment", comment: "x", phase: "later" }, "phase"],
  ] as const) {
    await expectValidationError(await send(request, "POST", `/api/projects/${teamProject}/media`, manager(), body), field);
  }
});

test("another company's storage key → 400; a key attached twice → 409", async ({ request }) => {
  const betaKey = `companies/${beta.id}/media/${beta.projects.inProgress}/${randomUUID()}/original.jpg`;
  const signed = await presign(request, teamProject, manager(), { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "photo" });
  for (const storageKey of [betaKey, `companies/${alpha.id}/media/${emptyProject}/${randomUUID()}/original.jpg`]) {
    await expectValidationError(await send(request, "POST", `/api/projects/${teamProject}/media`, manager(), { kind: "photo", storageKey, mediaDraftToken: signed.mediaDraftToken }), "storageKey");
  }
  const { signed: used } = await uploadOk(request, teamProject, manager(), { name: "a.jpg", type: "image/jpeg", body: fixture("sample.jpg"), kind: "photo" });
  const again = await send(request, "POST", `/api/projects/${teamProject}/media`, manager(), { kind: "photo", storageKey: used.storageKey, mediaDraftToken: used.mediaDraftToken });
  await expectStatus(again, 409, "__i18n__:projectMedia.storageKeyInUse");
});

test("404: unknown, malformed and Beta ids; Beta project; technician not on the project", async ({ request }) => {
  const betaMedia = beta.media.before;
  for (const mediaId of [UNKNOWN_ID, "nope", betaMedia]) {
    await expectStatus(await send(request, "GET", `/api/projects/${teamProject}/media/${mediaId}`, manager()), 404);
    await expectStatus(await send(request, "PATCH", `/api/projects/${teamProject}/media/${mediaId}`, manager(), { title: "x" }), 404);
    await expectStatus(await send(request, "DELETE", `/api/projects/${teamProject}/media/${mediaId}`, manager()), 404);
    await expectStatus(await send(request, "GET", `/api/projects/${teamProject}/media/${mediaId}/file?variant=original`, manager()), 404);
  }
  // A seeded Alpha media through another Alpha project → 404 (project-scoped lookup).
  await expectStatus(await send(request, "GET", `/api/projects/${teamProject}/media/${alpha.media.before}`, manager()), 404);
  for (const url of [`/api/projects/${beta.projects.inProgress}/media`, `/api/projects/${beta.projects.inProgress}/timeline`, `/api/projects/${beta.projects.inProgress}/media/${betaMedia}`]) {
    await expectStatus(await send(request, "GET", url, manager()), 404);
  }
  // The technician supervises teamProject but is not on emptyProject.
  for (const [method, url, body] of [
    ["GET", `/api/projects/${emptyProject}/media`, undefined],
    ["POST", `/api/projects/${emptyProject}/media/presign`, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "photo" }],
    ["POST", `/api/projects/${emptyProject}/media`, { kind: "comment", comment: "x" }],
    ["GET", `/api/projects/${emptyProject}/timeline`, undefined],
  ] as const) {
    await expectStatus(await send(request, method, url, technician(), body), 404, "__i18n__:projects.notFound");
  }
  expect((await send(request, "GET", `/api/projects/${teamProject}/media`, technician())).status()).toBe(200);
});

test("PATCH: editable fields; sharedExternally only for managers; DELETE: uploader within 24 h, never someone else's", async ({ request }) => {
  const { item } = await uploadOk(request, teamProject, technician(), { name: "a.jpg", type: "image/jpeg", body: fixture("sample.jpg"), kind: "photo" });
  const patched = await send(request, "PATCH", `/api/projects/${teamProject}/media/${item._id}`, technician(), { title: "Ceiling", phase: "after", category: "delivery", comment: "", companyId: beta.id });
  expect(patched.status()).toBe(200);
  expect(itemResponse.parse(await patched.json()).item).toMatchObject({ title: "Ceiling", phase: "after", category: "delivery", comment: null });
  await expectStatus(await send(request, "PATCH", `/api/projects/${teamProject}/media/${item._id}`, technician(), { sharedExternally: true }), 403, "__i18n__:projectMedia.shareForbidden");
  expect(itemResponse.parse(await (await send(request, "PATCH", `/api/projects/${teamProject}/media/${item._id}`, manager(), { sharedExternally: true })).json()).item.sharedExternally).toBe(true);
  await expectValidationError(await send(request, "PATCH", `/api/projects/${teamProject}/media/${item._id}`, manager(), {}), "general");
  await expectValidationError(await send(request, "PATCH", `/api/projects/${teamProject}/media/${item._id}`, manager(), { category: "x" }), "category");

  const { item: managers } = await uploadOk(request, teamProject, manager(), { name: "b.jpg", type: "image/jpeg", body: fixture("sample.jpg"), kind: "photo" });
  await expectStatus(await send(request, "DELETE", `/api/projects/${teamProject}/media/${managers._id}`, technician()), 403, "__i18n__:projectMedia.deleteForbidden");
  await expectStatus(await send(request, "DELETE", `/api/projects/${teamProject}/media/${item._id}`, as(alpha, "secretary")), 403, "Forbidden");
  const deleted = await send(request, "DELETE", `/api/projects/${teamProject}/media/${item._id}`, technician());
  expect(deleted.status()).toBe(200);
  expect(await deleted.json()).toEqual({ success: true, item: { _id: item._id } });
  await expectStatus(await send(request, "GET", `/api/projects/${teamProject}/media/${item._id}`, manager()), 404, "__i18n__:projectMedia.notFound");
});

test("list: filters, capturedAt desc, pagination cap 100, page past the end → []", async ({ request }) => {
  const listed = listResponse.parse(await (await send(request, "GET", `/api/projects/${teamProject}/media?limit=500`, manager())).json());
  expect(listed.pagination.limit).toBe(100);
  const times = listed.items.map((item) => item.capturedAt ?? "");
  expect([...times].sort().reverse()).toEqual(times);
  const before = listResponse.parse(await (await send(request, "GET", `/api/projects/${teamProject}/media?phase=before`, manager())).json());
  expect(before.items.length).toBeGreaterThan(0);
  expect(before.items.every((item) => item.phase === "before")).toBe(true);
  const heic = listResponse.parse(await (await send(request, "GET", `/api/projects/${teamProject}/media?kind=document`, manager())).json());
  expect(heic.items.every((item) => item.kind === "document")).toBe(true);
  expect(listResponse.parse(await (await send(request, "GET", `/api/projects/${teamProject}/media?page=999`, manager())).json()).items).toEqual([]);
  await expectValidationError(await send(request, "GET", `/api/projects/${teamProject}/media?from=2026-13-40`, manager()), "from");
  await expectValidationError(await send(request, "GET", `/api/projects/${teamProject}/media/${listed.items[0]._id}/file?variant=raw`, manager()), "variant");

  // The seeded project: 6 media, newest first.
  const seeded = listResponse.parse(await (await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/media`, as(alpha, "read_only"))).json());
  expect(seeded.items.map((item) => item._id).sort()).toEqual([...alpha.media.all].sort());
  expect(seeded.items[0]._id).toBe(alpha.media.shared);
});

test("reprocess: 409 when the item did not fail; 403 for a technician", async ({ request }) => {
  await expectStatus(await send(request, "POST", `/api/projects/${alpha.projects.inProgress}/media/${alpha.media.before}/reprocess`, manager()), 409, "__i18n__:projectMedia.notFailed");
  await expectStatus(await send(request, "POST", `/api/projects/${alpha.projects.inProgress}/media/${alpha.media.before}/reprocess`, technician()), 403, "Forbidden");
});
