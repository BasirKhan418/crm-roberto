/**
 * M06/T3 (B6): the public external portal (/api/external/[token]/**, NO session) on Alpha. Its own draft project with
 * its own participants and threads (created through the API, deleted afterwards); every message POST sends its own
 * X-Forwarded-For so the 20 posts / minute / IP limit of other specs is never shared.
 * - strict shapes: portal summary, message page, posted message, presign; no internal email / user id / storage key;
 * - only external, non-archived member threads; an internal thread → 404;
 * - canPost / canUpload (403), voice / video kinds (400), audio presign (400), 400 field paths;
 * - file upload → message → 302 download; an internal user's reply is visible to the participant;
 * - the seeded active participant (read only): shared seeded media → 302, a non-shared one → 404.
 */
import { randomInt, randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, expectStatus, expectValidationError, send } from "../helpers";

const iso = z.string().datetime();
const portalSchema = z
  .object({
    success: z.literal(true),
    item: z
      .object({
        company: z.object({ name: z.string() }).strict(),
        project: z.object({ name: z.string(), city: z.string().nullable() }).strict(),
        participant: z.object({ name: z.string(), role: z.string(), permissions: z.object({ canPost: z.boolean(), canUpload: z.boolean(), canSeeSharedMedia: z.boolean() }).strict(), tokenExpiresAt: iso }).strict(),
        threads: z.array(z.object({ _id: z.string(), title: z.string(), lastMessageAt: iso.nullable() }).strict()),
      })
      .strict(),
  })
  .strict();
const externalMessage = z
  .object({
    _id: z.string(),
    author: z.object({ type: z.enum(["user", "external", "system"]), displayName: z.string(), isMe: z.boolean() }).strict(),
    kind: z.enum(["text", "file", "voice", "video", "system"]),
    body: z.string(),
    attachments: z.array(z.object({ index: z.number().int(), originalName: z.string(), mimeType: z.string(), sizeBytes: z.number().int(), durationSec: z.number().nullable() }).strict()),
    media: z.array(z.object({ _id: z.string(), title: z.string().nullable(), kind: z.string() }).strict()),
    transcript: z.object({ status: z.enum(["none", "pending", "ready", "failed"]), text: z.string().nullable(), language: z.string().nullable() }).strict(),
    editedAt: iso.nullable(),
    createdAt: iso,
  })
  .strict();
const pageSchema = z.object({ success: z.literal(true), items: z.array(externalMessage), pagination: z.object({ limit: z.number(), hasMore: z.boolean(), nextBefore: z.string().nullable() }).strict() }).strict();
const postedSchema = z.object({ success: z.literal(true), item: externalMessage }).strict();
const presignSchema = z.object({ success: z.literal(true), item: z.object({ uploadUrl: z.string().url(), storageKey: z.string(), expiresIn: z.number().int().positive().max(300) }).strict() }).strict();

const manager = () => as(alpha, "manager");
const ip = () => ({ "x-forwarded-for": `198.18.${randomInt(0, 255)}.${randomInt(1, 254)}` });
let projectId = "";
let token = "";
let participantId = "";
let externalThread = "";
let internalThread = "";
const ext = (rest = "", value = token) => `/api/external/${value}${rest}`;

async function inviteGuest(request: APIRequestContext, permissions: Record<string, boolean> = {}) {
  const response = await send(request, "POST", `/api/projects/${projectId}/external-participants`, manager(), { role: "customer", name: `Portal Guest ${randomUUID().slice(0, 8)}`, email: `portal-${randomUUID()}@guest.test`, permissions });
  expect(response.status(), await response.text()).toBe(201);
  const body = await response.json();
  return { id: body.item._id as string, token: String(body.inviteUrl).split("/external/")[1], name: body.item.name as string };
}

async function newThread(request: APIRequestContext, visibility: "internal" | "external", externalParticipantIds: string[] = []) {
  const response = await send(request, "POST", `/api/projects/${projectId}/threads`, manager(), { title: `Portal ${visibility} ${randomUUID().slice(0, 8)}`, visibility, externalParticipantIds });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).item._id as string;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 portal ${randomUUID()}`, clientId: alpha.clients[0] });
  expect(response.status(), await response.text()).toBe(201);
  projectId = (await response.json()).item._id;
  const guest = await inviteGuest(request);
  token = guest.token;
  participantId = guest.id;
  externalThread = await newThread(request, "external", [participantId]);
  internalThread = await newThread(request, "internal");
});

test.afterAll(async ({ request }) => {
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
});

test("GET /api/external/[token]: strict summary, only the participant's external threads, no-store, no internal data", async ({ request }) => {
  const response = await send(request, "GET", ext());
  await expectStatus(response, 200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  const text = await response.text();
  const body = portalSchema.parse(JSON.parse(text));
  expect(body.item.company.name).toBe("Alpha Bâtiment");
  expect(body.item.participant).toMatchObject({ role: "customer", permissions: { canPost: true, canUpload: true, canSeeSharedMedia: true } });
  expect(body.item.threads.map((row) => row._id)).toEqual([externalThread]);
  expect(text).not.toContain(internalThread);
  expect(text).not.toContain(alpha.users.manager!.email);
});

test("messages: an internal reply and the participant's post, display names only, no ids / emails / keys", async ({ request }) => {
  const internalPost = await send(request, "POST", `/api/projects/${projectId}/threads/${externalThread}/messages`, manager(), { body: "Hello from the team" });
  await expectStatus(internalPost, 201);
  const posted = await send(request, "POST", ext(`/threads/${externalThread}/messages`), ip(), { body: "Thanks, see you Monday.", author: { type: "user", userId: alpha.users.manager!.id }, mediaIds: [alpha.media.shared] });
  await expectStatus(posted, 201);
  expect(postedSchema.parse(await posted.json()).item).toMatchObject({ kind: "text", body: "Thanks, see you Monday.", author: { type: "external", isMe: true }, media: [] });

  const page = await send(request, "GET", ext(`/threads/${externalThread}/messages?limit=100`));
  const text = await page.text();
  const body = pageSchema.parse(JSON.parse(text));
  expect(body.items.map((row) => [row.author.type, row.body])).toEqual([
    ["user", "Hello from the team"],
    ["external", "Thanks, see you Monday."],
  ]);
  expect(body.items[0].author.displayName).toBe(alpha.users.manager!.name);
  for (const secret of [alpha.users.manager!.email, alpha.users.manager!.id, alpha.id, "storageKey", "userId"]) expect(text).not.toContain(secret);
  // The internal side sees the participant's reply.
  const internal = await (await send(request, "GET", `/api/projects/${projectId}/threads/${externalThread}/messages`, manager())).json();
  expect(internal.items.map((row: { body: string }) => row.body)).toContain("Thanks, see you Monday.");
  await expectValidationError(await send(request, "GET", ext(`/threads/${externalThread}/messages?limit=101`)), "limit");
});

test("an internal thread (or any thread that is not theirs) is a neutral 404", async ({ request }) => {
  for (const thread of [internalThread, alpha.chat.externalThread, alpha.chat.internalThread, "nope"]) {
    await expectStatus(await send(request, "GET", ext(`/threads/${thread}/messages`)), 404, "__i18n__:external.linkInvalid");
    await expectStatus(await send(request, "POST", ext(`/threads/${thread}/messages`), ip(), { body: "x" }), 404, "__i18n__:external.linkInvalid");
    await expectStatus(await send(request, "POST", ext(`/threads/${thread}/upload-presign`), {}, { fileName: "a.pdf", mimeType: "application/pdf", size: 10 }), 404);
  }
});

test("posting rules: 400 field paths, voice / video never accepted, audio presign refused, canPost / canUpload", async ({ request }) => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ body: " " }, "body"],
    [{ body: "x".repeat(8001) }, "body"],
    [{ kind: "voice", body: "x" }, "kind"],
    [{ kind: "video", body: "x" }, "kind"],
    [{ kind: "file", body: "x", attachments: [] }, "attachments"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", ext(`/threads/${externalThread}/messages`), ip(), body), field);
  await expectValidationError(await send(request, "POST", ext(`/threads/${externalThread}/upload-presign`), {}, { fileName: "v.webm", mimeType: "audio/webm", size: 10 }), "mimeType");
  await expectValidationError(await send(request, "POST", ext(`/threads/${externalThread}/upload-presign`), {}, { fileName: "c.mp4", mimeType: "video/mp4", size: 10 }), "mimeType");

  const readOnly = await inviteGuest(request, { canPost: false });
  const noUpload = await inviteGuest(request, { canUpload: false });
  const shared = await newThread(request, "external", [readOnly.id, noUpload.id]);
  await expectStatus(await send(request, "POST", ext(`/threads/${shared}/messages`, readOnly.token), ip(), { body: "x" }), 403, "__i18n__:external.postingDisabled");
  await expectStatus(await send(request, "POST", ext(`/threads/${shared}/upload-presign`, noUpload.token), {}, { fileName: "a.pdf", mimeType: "application/pdf", size: 10 }), 403, "__i18n__:external.uploadDisabled");
  await expectStatus(await send(request, "POST", ext(`/threads/${shared}/messages`, noUpload.token), ip(), { kind: "file", body: "", attachments: [{ storageKey: `companies/${alpha.id}/chat/${shared}/0f8fad5b-d9cb-469f-a165-70867728950e-a.pdf`, originalName: "a.pdf", mimeType: "application/pdf" }] }), 403);
  await expectStatus(await send(request, "POST", ext(`/threads/${shared}/messages`, noUpload.token), ip(), { body: "Text is fine" }), 201);
});

test("files: presign → PUT → message → 302 download for the participant and the team", async ({ request }) => {
  const signed = await send(request, "POST", ext(`/threads/${externalThread}/upload-presign`), {}, { fileName: "Photo chantier.pdf", mimeType: "application/pdf", size: 30 });
  await expectStatus(signed, 200);
  const { uploadUrl, storageKey } = presignSchema.parse(await signed.json()).item;
  expect(storageKey.startsWith(`companies/${alpha.id}/chat/${externalThread}/`)).toBe(true);
  const content = "%PDF-1.4\n% portal upload\n%%EOF\n";
  expect((await request.put(uploadUrl, { data: Buffer.from(content), headers: { "content-type": "application/pdf" } })).status()).toBeLessThan(300);
  const posted = await send(request, "POST", ext(`/threads/${externalThread}/messages`), ip(), { kind: "file", body: "Le plan", attachments: [{ storageKey, originalName: "Photo chantier.pdf", mimeType: "application/pdf" }] });
  await expectStatus(posted, 201);
  const message = postedSchema.parse(await posted.json()).item;
  expect(message.attachments).toEqual([{ index: 0, originalName: "Photo chantier.pdf", mimeType: "application/pdf", sizeBytes: Buffer.byteLength(content), durationSec: null }]);
  const download = await send(request, "GET", ext(`/files/${message._id}/0`));
  expect(download.status()).toBe(302);
  const location = new URL(download.headers()["location"]);
  const ttl = Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(300);
  await expectStatus(await send(request, "GET", ext(`/files/${message._id}/1`)), 404);
  await expectStatus(await send(request, "GET", ext(`/files/${alpha.chat.internalMessage}/0`)), 404);
  expect((await send(request, "GET", `/api/projects/${projectId}/threads/${externalThread}/messages/${message._id}/attachments/0`, manager())).status()).toBe(302);
});

test("seeded participant (read only): the shared seeded photo → 302 display copy, a non-shared photo → 404", async ({ request }) => {
  const seeded = alpha.chat.participantToken;
  const summary = portalSchema.parse(await (await send(request, "GET", ext("", seeded))).json());
  expect(summary.item.threads.map((row) => row._id)).toEqual([alpha.chat.externalThread]);
  const page = pageSchema.parse(await (await send(request, "GET", ext(`/threads/${alpha.chat.externalThread}/messages`, seeded))).json());
  expect(page.items.flatMap((row) => row.media.map((media) => media._id))).toContain(alpha.media.shared);
  const shared = await send(request, "GET", ext(`/media/${alpha.media.shared}`, seeded));
  expect(shared.status()).toBe(302);
  expect(shared.headers()["location"]).toContain("/display.jpg");
  await expectStatus(await send(request, "GET", ext(`/media/${alpha.media.before}`, seeded)), 404, "__i18n__:external.linkInvalid");
});
