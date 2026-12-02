/**
 * M06/T3: the reprocess happy path at the API level (media-api.spec.ts only proves 409 / 403): a file the processor
 * cannot read ends "failed" with an i18n key (never a stack trace or a path); POST …/reprocess → 202 with the item back
 * in "pending" (strict shape), the processor runs again and fails again; the original stays downloadable (302 ≤ 300 s),
 * the missing variants answer 404; a ready item → 409; Beta / unknown ids → 404. Own draft project on Alpha, deleted.
 */
import { randomBytes, randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, send, UNKNOWN_ID } from "../helpers";

const itemSchema = z
  .object({
    _id: z.string().regex(/^[a-f0-9]{24}$/),
    kind: z.literal("photo"),
    processingStatus: z.enum(["pending", "ready", "failed"]),
    processingError: z.string().nullable(),
    hasThumbnail: z.boolean(),
    hasDisplay: z.boolean(),
    urls: z.object({ original: z.string().nullable(), display: z.string().nullable(), thumb: z.string().nullable() }).strict(),
  })
  .passthrough();
const itemResponse = z.object({ success: z.literal(true), item: itemSchema }).strict();

const manager = () => as(alpha, "manager");
let projectId = "";

async function settled(request: APIRequestContext, mediaId: string) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const item = itemResponse.parse(await (await send(request, "GET", `/api/projects/${projectId}/media/${mediaId}`, manager())).json()).item;
    if (item.processingStatus !== "pending") return item;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`media ${mediaId} still pending`);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 reprocess ${randomUUID()}`, clientId: alpha.clients[0] });
  expect(response.status(), await response.text()).toBe(201);
  projectId = (await response.json()).item._id;
});

test.afterAll(async ({ request }) => {
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
});

test("an unreadable photo fails with an i18n key; reprocess → 202 pending → failed again; the original stays downloadable", async ({ request }) => {
  const garbage = randomBytes(2048);
  const signed = await send(request, "POST", `/api/projects/${projectId}/media/presign`, manager(), { fileName: "broken.jpg", mimeType: "image/jpeg", sizeBytes: garbage.length, kind: "photo" });
  expect(signed.status(), await signed.text()).toBe(200);
  const { uploadUrl, storageKey, mediaDraftToken } = (await signed.json()).item;
  expect((await request.put(uploadUrl, { data: garbage, headers: { "content-type": "image/jpeg" } })).status()).toBeLessThan(300);
  const created = await send(request, "POST", `/api/projects/${projectId}/media`, manager(), { kind: "photo", storageKey, mediaDraftToken });
  expect(created.status(), await created.text()).toBe(201);
  const mediaId = itemResponse.parse(await created.json()).item._id;

  const failed = await settled(request, mediaId);
  expect(failed).toMatchObject({ processingStatus: "failed", processingError: "__i18n__:projectMedia.processingFailed", hasThumbnail: false, hasDisplay: false });

  const reprocessed = await send(request, "POST", `/api/projects/${projectId}/media/${mediaId}/reprocess`, manager());
  expect(reprocessed.status(), await reprocessed.text()).toBe(202);
  expect(itemResponse.parse(await reprocessed.json()).item).toMatchObject({ _id: mediaId, processingStatus: "pending", processingError: null });
  const again = await settled(request, mediaId);
  expect(again).toMatchObject({ processingStatus: "failed", processingError: "__i18n__:projectMedia.processingFailed" });
  expect(JSON.stringify(again)).not.toMatch(/\bat \S+:\d+|node_modules|companies\//);

  const original = await send(request, "GET", `/api/projects/${projectId}/media/${mediaId}/file?variant=original`, manager());
  expect(original.status()).toBe(302);
  const location = new URL(original.headers()["location"]);
  expect(Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
  expect(Buffer.from(await (await request.get(location.toString())).body()).equals(garbage)).toBe(true);
  for (const variant of ["display", "thumb"]) {
    await expectStatus(await send(request, "GET", `/api/projects/${projectId}/media/${mediaId}/file?variant=${variant}`, manager()), 404, "__i18n__:projectMedia.fileNotFound");
  }

  // Only failed items can be reprocessed; other companies' / unknown items are 404.
  const comment = await send(request, "POST", `/api/projects/${projectId}/media`, manager(), { kind: "comment", comment: "ready at once" });
  const commentId = (await comment.json()).item._id as string;
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/media/${commentId}/reprocess`, manager()), 409, "__i18n__:projectMedia.notFailed");
  for (const id of [UNKNOWN_ID, beta.media.before, alpha.media.before]) {
    await expectStatus(await send(request, "POST", `/api/projects/${projectId}/media/${id}/reprocess`, manager()), 404);
  }
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/media/${mediaId}/reprocess`, as(alpha, "technician")), 403, "Forbidden");
});
