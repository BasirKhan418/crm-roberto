/**
 * M06/T3 (B6): project threads + messages API contract on Alpha (role matrix + 401: chat-role-matrix.spec.ts; Beta
 * feature off: m02-feature-flags.spec.ts). Uses its own draft project (technician + standard user on the team),
 * deleted afterwards; never mutates the seeded threads.
 * - strict Zod shapes of thread / message / page / presign responses; no storage key in any read response;
 * - 400 field paths; 404 unknown / malformed / Beta ids (project, thread, message);
 * - visibility (restricted thread hidden from non-members, 404) and archive;
 * - pagination (threads: cap 100, page past the end → []; messages: ?before cursor, cap 100);
 * - unread counts + POST read; edit / delete rules;
 * - attachment flow: presign (≤ 300 s, key of this thread) → PUT → message → 302 download; another company's key
 *   refused; voice with voiceMessages off → 403 usage.featureDisabled (the 402 quota matrix is in
 *   tests/integration/chat/messages.test.ts: toggling Super Admin flags here would be shared state).
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const iso = z.string().datetime();
const threadSchema = z
  .object({
    _id: z.string(),
    projectId: z.string(),
    title: z.string(),
    visibility: z.enum(["internal", "external"]),
    members: z.array(z.object({ _id: z.string(), name: z.string() }).strict()),
    externalParticipants: z.array(z.object({ _id: z.string(), name: z.string(), role: z.string() }).strict()),
    lastMessageAt: iso.nullable(),
    archivedAt: iso.nullable(),
    createdBy: z.string(),
    createdAt: iso.nullable(),
    updatedAt: iso.nullable(),
    unreadCount: z.number().int().min(0),
  })
  .strict();
const threadItem = z.object({ success: z.literal(true), item: threadSchema }).strict();
const threadList = z.object({ success: z.literal(true), items: z.array(threadSchema), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict() }).strict();

const messageSchema = z
  .object({
    _id: z.string(),
    threadId: z.string(),
    author: z.object({ type: z.enum(["user", "external", "system"]), userId: z.string().nullable(), externalParticipantId: z.string().nullable(), displayName: z.string() }).strict(),
    kind: z.enum(["text", "file", "voice", "video", "system"]),
    body: z.string(),
    attachments: z.array(z.object({ index: z.number().int(), originalName: z.string(), mimeType: z.string(), sizeBytes: z.number().int(), durationSec: z.number().nullable(), url: z.string() }).strict()),
    mediaIds: z.array(z.string()),
    transcript: z.object({ status: z.enum(["none", "pending", "ready", "failed"]), text: z.string().nullable(), language: z.string().nullable() }).strict(),
    isOwn: z.boolean(),
    editedAt: iso.nullable(),
    createdAt: iso,
  })
  .strict();
const messageItem = z.object({ success: z.literal(true), item: messageSchema }).strict();
const messagePage = z.object({ success: z.literal(true), items: z.array(messageSchema), pagination: z.object({ limit: z.number(), hasMore: z.boolean(), nextBefore: z.string().nullable() }).strict() }).strict();
const presignSchema = z.object({ success: z.literal(true), item: z.object({ uploadUrl: z.string().url(), storageKey: z.string(), expiresIn: z.number().int().positive().max(300) }).strict() }).strict();

const manager = () => as(alpha, "manager");
const technician = () => as(alpha, "technician");
let projectId = "";
const base = () => `/api/projects/${projectId}/threads`;

async function newThread(request: APIRequestContext, body: Record<string, unknown> = {}, headers = manager()) {
  const response = await send(request, "POST", base(), headers, { title: `T3 ${randomUUID()}`, visibility: "internal", ...body });
  expect(response.status(), await response.text()).toBe(201);
  return threadItem.parse(await response.json()).item;
}

async function postMessage(request: APIRequestContext, threadId: string, body: Record<string, unknown>, headers = technician()) {
  const response = await send(request, "POST", `${base()}/${threadId}/messages`, headers, body);
  expect(response.status(), await response.text()).toBe(201);
  return messageItem.parse(await response.json()).item;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 chat ${randomUUID()}`, clientId: alpha.clients[0], teamUserIds: [alpha.users.technician!.id, alpha.users.standard_user!.id] });
  expect(response.status(), await response.text()).toBe(201);
  projectId = (await response.json()).item._id;
});

test.afterAll(async ({ request }) => {
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
});

test("threads: create (strict shape), GET one, list with pagination cap and page past the end", async ({ request }) => {
  const created = await newThread(request, { title: "  Site team  ", companyId: beta.id, createdBy: alpha.users.technician!.id });
  expect(created).toMatchObject({ projectId, title: "Site team", visibility: "internal", members: [], externalParticipants: [], archivedAt: null, createdBy: alpha.users.manager!.id, unreadCount: 0 });
  const one = await send(request, "GET", `${base()}/${created._id}`, as(alpha, "read_only"));
  await expectStatus(one, 200);
  expect(threadItem.parse(await one.json()).item._id).toBe(created._id);
  const listed = threadList.parse(await (await send(request, "GET", `${base()}?limit=100`, as(alpha, "read_only"))).json());
  expect(listed.items.map((row) => row._id)).toContain(created._id);
  expect(listed.pagination.limit).toBe(100);
  await expectValidationError(await send(request, "GET", `${base()}?limit=101`, manager()), "limit");
  const past = threadList.parse(await (await send(request, "GET", `${base()}?page=999`, manager())).json());
  expect(past.items).toEqual([]);
});

test("threads: 400 field paths (title, visibility, members, external participants on an internal thread)", async ({ request }) => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ visibility: "internal" }, "title"],
    [{ title: " ", visibility: "internal" }, "title"],
    [{ title: "x".repeat(161), visibility: "internal" }, "title"],
    [{ title: "x", visibility: "public" }, "visibility"],
    [{ title: "x", visibility: "internal", memberUserIds: ["nope"] }, "memberUserIds.0"],
    [{ title: "x", visibility: "internal", memberUserIds: [beta.users.manager!.id] }, "memberUserIds"],
    [{ title: "x", visibility: "internal", externalParticipantIds: [alpha.chat.participant] }, "externalParticipantIds"],
    [{ title: "x", visibility: "external", externalParticipantIds: [alpha.chat.participant] }, "externalParticipantIds"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", base(), manager(), body), field);
  const created = await newThread(request);
  await expectValidationError(await send(request, "PATCH", `${base()}/${created._id}`, manager(), {}), "title");
  await expectValidationError(await send(request, "PATCH", `${base()}/${created._id}`, manager(), { title: "" }), "title");
});

test("threads: 404 for unknown, malformed and Beta ids (project and thread)", async ({ request }) => {
  const created = await newThread(request);
  for (const project of [UNKNOWN_ID, "nope", beta.projects.inProgress]) {
    await expectStatus(await send(request, "GET", `/api/projects/${project}/threads`, manager()), 404);
    await expectStatus(await send(request, "POST", `/api/projects/${project}/threads`, manager(), { title: "x", visibility: "internal" }), 404);
  }
  for (const thread of [UNKNOWN_ID, "nope", beta.chat.internalThread, alpha.chat.internalThread]) {
    // alpha.chat.internalThread belongs to another project of the company: 404 under this project.
    await expectStatus(await send(request, "GET", `${base()}/${thread}`, manager()), 404, "__i18n__:projectChat.threadNotFound");
    await expectStatus(await send(request, "PATCH", `${base()}/${thread}`, manager(), { title: "x" }), 404);
    await expectStatus(await send(request, "GET", `${base()}/${thread}/messages`, manager()), 404);
    await expectStatus(await send(request, "POST", `${base()}/${thread}/messages`, manager(), { body: "x" }), 404);
    await expectStatus(await send(request, "POST", `${base()}/${thread}/read`, manager()), 404);
  }
  for (const message of [UNKNOWN_ID, "nope", beta.chat.internalMessage, alpha.chat.internalMessage]) {
    await expectStatus(await send(request, "PATCH", `${base()}/${created._id}/messages/${message}`, manager(), { body: "x" }), 404);
    await expectStatus(await send(request, "DELETE", `${base()}/${created._id}/messages/${message}`, manager()), 404);
    await expectStatus(await send(request, "GET", `${base()}/${created._id}/messages/${message}/attachments/0`, manager()), 404);
  }
});

test("visibility: a restricted thread is hidden from non-members (404), visible to members and managers; archive", async ({ request }) => {
  const restricted = await newThread(request, { memberUserIds: [alpha.users.standard_user!.id] });
  expect(restricted.members.map((member) => member._id).sort()).toEqual([alpha.users.manager!.id, alpha.users.standard_user!.id].sort());
  await expectStatus(await send(request, "GET", `${base()}/${restricted._id}`, technician()), 404);
  const techList = threadList.parse(await (await send(request, "GET", base(), technician())).json());
  expect(techList.items.map((row) => row._id)).not.toContain(restricted._id);
  await expectStatus(await send(request, "GET", `${base()}/${restricted._id}`, as(alpha, "standard_user")), 200);
  await expectStatus(await send(request, "GET", `${base()}/${restricted._id}`, as(alpha, "administrator")), 200);

  await expectStatus(await send(request, "PATCH", `${base()}/${restricted._id}`, as(alpha, "standard_user"), { title: "x" }), 403, "__i18n__:projectChat.errors.notThreadOwner");
  const archived = threadItem.parse(await (await send(request, "PATCH", `${base()}/${restricted._id}`, manager(), { archived: true })).json()).item;
  expect(archived.archivedAt).not.toBeNull();
  const active = threadList.parse(await (await send(request, "GET", base(), manager())).json());
  expect(active.items.map((row) => row._id)).not.toContain(restricted._id);
  const withArchived = threadList.parse(await (await send(request, "GET", `${base()}?includeArchived=1&limit=100`, manager())).json());
  expect(withArchived.items.map((row) => row._id)).toContain(restricted._id);
});

test("messages: text shape, unread count for others, POST read, edit and delete rules", async ({ request }) => {
  const thread = await newThread(request);
  const message = await postMessage(request, thread._id, { body: "Scaffolding is up.", author: { type: "system" }, readBy: [] });
  expect(message).toMatchObject({ threadId: thread._id, kind: "text", body: "Scaffolding is up.", isOwn: true, author: { type: "user", userId: alpha.users.technician!.id, externalParticipantId: null }, transcript: { status: "none" } });

  const unread = threadList.parse(await (await send(request, "GET", `${base()}?limit=100`, manager())).json()).items.find((row) => row._id === thread._id)!;
  expect(unread.unreadCount).toBe(1);
  const marked = await send(request, "POST", `${base()}/${thread._id}/read`, manager());
  await expectStatus(marked, 200);
  expect(await marked.json()).toEqual({ success: true, item: { threadId: thread._id, unreadCount: 0, marked: 1 } });
  const after = threadList.parse(await (await send(request, "GET", `${base()}?limit=100`, manager())).json()).items.find((row) => row._id === thread._id)!;
  expect(after.unreadCount).toBe(0);

  const edited = await send(request, "PATCH", `${base()}/${thread._id}/messages/${message._id}`, technician(), { body: "Scaffolding is up and checked." });
  await expectStatus(edited, 200);
  expect(messageItem.parse(await edited.json()).item).toMatchObject({ body: "Scaffolding is up and checked." });
  await expectStatus(await send(request, "PATCH", `${base()}/${thread._id}/messages/${message._id}`, manager(), { body: "Not mine" }), 403, "__i18n__:projectChat.errors.notAuthor");
  await expectValidationError(await send(request, "PATCH", `${base()}/${thread._id}/messages/${message._id}`, technician(), { body: " " }), "body");
  await expectStatus(await send(request, "DELETE", `${base()}/${thread._id}/messages/${message._id}`, as(alpha, "standard_user")), 403);
  const deleted = await send(request, "DELETE", `${base()}/${thread._id}/messages/${message._id}`, technician());
  await expectStatus(deleted, 200);
  expect(await deleted.json()).toEqual({ success: true, item: { _id: message._id } });
  await expectStatus(await send(request, "DELETE", `${base()}/${thread._id}/messages/${message._id}`, technician()), 404);
  const page = messagePage.parse(await (await send(request, "GET", `${base()}/${thread._id}/messages`, manager())).json());
  expect(page.items.map((row) => row._id)).not.toContain(message._id);
});

test("messages: 400 field paths, foreign media ids, voice with voiceMessages off → 403", async ({ request }) => {
  const thread = await newThread(request);
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ body: "  " }, "body"],
    [{ body: "x".repeat(8001) }, "body"],
    [{ kind: "system", body: "x" }, "kind"],
    [{ body: "x", mediaIds: ["nope"] }, "mediaIds.0"],
    // The seeded media belong to another project of the company (and to Beta): 400 on mediaIds.
    [{ body: "x", mediaIds: [alpha.media.shared] }, "mediaIds"],
    [{ body: "x", mediaIds: [beta.media.shared] }, "mediaIds"],
    [{ kind: "file", body: "", attachments: [] }, "attachments"],
    [{ kind: "file", body: "", attachments: [{ storageKey: `companies/${beta.id}/chat/${thread._id}/0f8fad5b-d9cb-469f-a165-70867728950e-x.pdf`, originalName: "x.pdf", mimeType: "application/pdf" }] }, "attachments.0.storageKey"],
    [{ kind: "voice", body: "", attachments: [{ storageKey: "k", originalName: "v.webm", mimeType: "audio/webm", durationSec: 301 }] }, "attachments.0.durationSec"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", `${base()}/${thread._id}/messages`, technician(), body), field);

  const voice = { kind: "voice", body: "", attachments: [{ storageKey: `companies/${alpha.id}/chat/${thread._id}/0f8fad5b-d9cb-469f-a165-70867728950e-v.webm`, originalName: "v.webm", mimeType: "audio/webm", durationSec: 5 }] };
  await expectStatus(await send(request, "POST", `${base()}/${thread._id}/messages`, technician(), voice), 403, "__i18n__:usage.featureDisabled");
  await expectStatus(await send(request, "POST", `${base()}/${thread._id}/upload-presign`, technician(), { fileName: "v.webm", mimeType: "audio/webm", size: 100 }), 403, "__i18n__:usage.featureDisabled");
  await expectStatus(await send(request, "POST", `${base()}/${thread._id}/upload-presign`, technician(), { fileName: "c.mp4", mimeType: "video/mp4", size: 100 }), 403, "__i18n__:usage.featureDisabled");
  await expectValidationError(await send(request, "POST", `${base()}/${thread._id}/upload-presign`, technician(), { fileName: "a.exe", mimeType: "application/x-msdownload", size: 10 }), "mimeType");
  await expectValidationError(await send(request, "POST", `${base()}/${thread._id}/upload-presign`, technician(), { fileName: "a.pdf", mimeType: "application/pdf" }), "size");
});

test("attachments: presign → PUT → message → 302 download (≤ 300 s); no storage key in reads; a key is attached once", async ({ request }) => {
  const thread = await newThread(request);
  const signed = await send(request, "POST", `${base()}/${thread._id}/upload-presign`, technician(), { fileName: "Plan étage.pdf", mimeType: "application/pdf", size: 32 });
  await expectStatus(signed, 200);
  const { uploadUrl, storageKey } = presignSchema.parse(await signed.json()).item;
  expect(storageKey).toMatch(new RegExp(`^companies/${alpha.id}/chat/${thread._id}/[0-9a-f-]{36}-plan-etage\\.pdf$`));
  const content = "%PDF-1.4\n% T3 chat\n%%EOF\n";
  expect((await request.put(uploadUrl, { data: Buffer.from(content), headers: { "content-type": "application/pdf" } })).status()).toBeLessThan(300);

  const message = await postMessage(request, thread._id, { kind: "file", body: "Plan", attachments: [{ storageKey, originalName: "Plan étage.pdf", mimeType: "application/pdf" }] });
  expect(message.attachments).toEqual([{ index: 0, originalName: "Plan étage.pdf", mimeType: "application/pdf", sizeBytes: Buffer.byteLength(content), durationSec: null, url: `${base()}/${thread._id}/messages/${message._id}/attachments/0` }]);
  const pageResponse = await send(request, "GET", `${base()}/${thread._id}/messages`, as(alpha, "read_only"));
  const pageText = await pageResponse.text();
  expect(pageText).not.toContain(storageKey);
  expect(pageText).not.toContain("storageKey");
  messagePage.parse(JSON.parse(pageText));

  const download = await send(request, "GET", message.attachments[0].url, as(alpha, "read_only"));
  expect(download.status()).toBe(302);
  const location = new URL(download.headers()["location"]);
  const ttl = Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(300);
  expect((await request.get(location.toString())).status()).toBe(200);

  await expectStatus(await send(request, "POST", `${base()}/${thread._id}/messages`, technician(), { kind: "file", body: "", attachments: [{ storageKey, originalName: "a.pdf", mimeType: "application/pdf" }] }), 409);
  const other = await newThread(request);
  await expectValidationError(await send(request, "POST", `${base()}/${other._id}/messages`, technician(), { kind: "file", body: "", attachments: [{ storageKey, originalName: "a.pdf", mimeType: "application/pdf" }] }), "attachments.0.storageKey");
});

test("messages: newest page in chronological order, ?before continues, limit cap 100, unknown cursor 400", async ({ request }) => {
  const thread = await newThread(request);
  for (let index = 0; index < 5; index += 1) await postMessage(request, thread._id, { body: `m${index}` });
  const first = messagePage.parse(await (await send(request, "GET", `${base()}/${thread._id}/messages?limit=2`, manager())).json());
  expect(first.items.map((row) => row.body)).toEqual(["m3", "m4"]);
  expect(first.pagination.hasMore).toBe(true);
  const second = messagePage.parse(await (await send(request, "GET", `${base()}/${thread._id}/messages?limit=2&before=${first.pagination.nextBefore}`, manager())).json());
  expect(second.items.map((row) => row.body)).toEqual(["m1", "m2"]);
  const third = messagePage.parse(await (await send(request, "GET", `${base()}/${thread._id}/messages?limit=2&before=${second.pagination.nextBefore}`, manager())).json());
  expect(third.items.map((row) => row.body)).toEqual(["m0"]);
  expect(third.pagination).toEqual({ limit: 2, hasMore: false, nextBefore: null });
  await expectValidationError(await send(request, "GET", `${base()}/${thread._id}/messages?limit=101`, manager()), "limit");
  await expectValidationError(await send(request, "GET", `${base()}/${thread._id}/messages?before=${UNKNOWN_ID}`, manager()), "before");
  await expectValidationError(await send(request, "GET", `${base()}/${thread._id}/messages?before=${beta.chat.internalMessage}`, manager()), "before");
});
