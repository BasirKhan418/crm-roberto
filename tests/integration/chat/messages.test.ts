/**
 * M06/B6 (T2/T3): messages through the real route handlers — text / shared media (same company AND project), file
 * attachments only from THIS thread's presign (attached once, object must exist, real size measured, storageBytes
 * consumed), voice/video paid options (403 feature off, 402 quota 0 / exhausted, rolled back), iOS audio/mp4 accepted,
 * no storage key in any response, newest-first pages with ?before (index-served, no blocking sort), edit within 15
 * minutes (fake Date), soft delete (own or manage), attachment download 302 ≤ 300 s, "project_message" notifications
 * to the visible members except the author.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as attachmentRoute } from "@/app/api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index]/route";
import { DELETE as deleteRoute, PATCH as editRoute } from "@/app/api/projects/[id]/threads/[threadId]/messages/[messageId]/route";
import { GET as listRoute, POST as postRoute } from "@/app/api/projects/[id]/threads/[threadId]/messages/route";
import { POST as presignRoute } from "@/app/api/projects/[id]/threads/[threadId]/upload-presign/route";
import AuditLog from "@/db/models/AuditLog";
import Notification from "@/db/models/Notification";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import { MESSAGE_PAGE_SORT, messagePageFilter } from "@/db/repository/project-message";
import { getUsage } from "@/lib/usage/quotas";
import { makeProjectMedia, makeProjectMessage } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { ctxOf, json, request, seedChatTenant, session, setFlags, setQuotas, thread, uploadChat, type ChatTenant } from "./helpers";

vi.mock("@/utils/middlewares/useMe", async () => {
  const { session: current } = await import("./helpers");
  const getMe = async () => (current.user ? { success: true, message: "ok", user: current.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: ChatTenant;
let B: ChatTenant;
let threadId = "";
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

const url = (tenant: ChatTenant, id = threadId) => `http://localhost/api/projects/${tenant.projectId}/threads/${id}`;
const post = (body: unknown, tenant = A, id = threadId) => postRoute(request(`${url(tenant, id)}/messages`, "POST", body), ctxOf({ id: tenant.projectId, threadId: id }));
const list = (query = "", tenant = A, id = threadId) => listRoute(request(`${url(tenant, id)}/messages${query}`), ctxOf({ id: tenant.projectId, threadId: id }));
const edit = (messageId: string, body: unknown) => editRoute(request(`${url(A)}/messages/${messageId}`, "PATCH", body), ctxOf({ id: A.projectId, threadId, messageId }));
const remove = (messageId: string) => deleteRoute(request(`${url(A)}/messages/${messageId}`, "DELETE"), ctxOf({ id: A.projectId, threadId, messageId }));
const presign = (body: unknown) => presignRoute(request(`${url(A)}/upload-presign`, "POST", body), ctxOf({ id: A.projectId, threadId }));
const download = (messageId: string, index: string) => attachmentRoute(request(`${url(A)}/messages/${messageId}/attachments/${index}`), ctxOf({ id: A.projectId, threadId, messageId, index }));

const pdf = Buffer.from("%PDF-1.4\n% chat attachment\n%%EOF\n");
const voice = Buffer.alloc(4096, 7);

function deepKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => deepKeys(item, out));
  else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) out.push(key, ...deepKeys(child));
  return out;
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-chat-messages-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  A = await seedChatTenant("Alpha");
  B = await seedChatTenant("Beta");
  threadId = String((await thread(A, "internal", { title: "Site team" }))._id);
  session.user = A.users.technician;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST messages: text + shared media", () => {
  it("creates a text message (201), moves lastMessageAt, ignores server-owned fields", async () => {
    const before = await ProjectThread.findOne({ _id: threadId }).lean<{ lastMessageAt: Date }>();
    const response = await post({ body: "Scaffolding is up.", author: { type: "system" }, companyId: String(B.companyId), readBy: [], transcript: { status: "ready", text: "x" } });
    expect(response.status).toBe(201);
    const item = (await json(response)).item!;
    expect(item).toMatchObject({ kind: "text", body: "Scaffolding is up.", attachments: [], mediaIds: [], isOwn: true, editedAt: null, transcript: { status: "none", text: null, language: null } });
    expect(item.author).toEqual({ type: "user", userId: A.users.technician.id, externalParticipantId: null, displayName: A.users.technician.name });
    const stored = await ProjectMessage.findOne({ _id: item._id }).lean<{ companyId: unknown; projectId: unknown; createdAt: Date }>();
    expect(String(stored?.companyId)).toBe(String(A.companyId));
    expect(String(stored?.projectId)).toBe(A.projectId);
    const after = await ProjectThread.findOne({ _id: threadId }).lean<{ lastMessageAt: Date }>();
    expect(after!.lastMessageAt.getTime()).toBeGreaterThanOrEqual(before!.lastMessageAt.getTime());
    expect(after!.lastMessageAt.getTime()).toBe(stored!.createdAt.getTime());
  });

  it("400: empty body, body > 8000, unknown kind, text with attachments", async () => {
    const cases: Array<[unknown, string]> = [
      [{ body: "   " }, "body"],
      [{ body: "x".repeat(8001) }, "body"],
      [{ kind: "system", body: "x" }, "kind"],
      [{ kind: "text", body: "x", attachments: [{ storageKey: "k", originalName: "a.pdf", mimeType: "application/pdf" }] }, "attachments"],
      [{ kind: "file", body: "x", attachments: [{ storageKey: "k", originalName: "a.exe", mimeType: "application/x-msdownload" }] }, "attachments.0.mimeType"],
    ];
    for (const [body, field] of cases) {
      const response = await post(body);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect((await json(response)).fieldErrors).toHaveProperty([field]);
    }
  });

  it("shares project media of the same company AND project only (400 mediaIds otherwise)", async () => {
    const own = await makeProjectMedia({ companyId: A.companyId, projectId: A.projectId, uploadedBy: A.users.manager.id });
    const otherProject = await makeProjectMedia({ companyId: A.companyId, projectId: A.otherProjectId, uploadedBy: A.users.manager.id });
    const beta = await makeProjectMedia({ companyId: B.companyId, projectId: B.projectId, uploadedBy: B.users.manager.id });
    const ok = await post({ body: "", mediaIds: [String(own._id)] });
    expect(ok.status).toBe(201);
    expect((await json(ok)).item!.mediaIds).toEqual([String(own._id)]);
    for (const id of [String(otherProject._id), String(beta._id), "64b0000000000000000000ff"]) {
      const refused = await post({ body: "x", mediaIds: [id] });
      expect(refused.status).toBe(400);
      expect((await json(refused)).fieldErrors).toHaveProperty("mediaIds");
    }
  });

  it("read_only gets 403; a thread of another project / company or a hidden one is 404", async () => {
    session.user = A.users.read_only;
    expect((await post({ body: "x" })).status).toBe(403);
    session.user = A.users.manager;
    const betaThread = await thread(B, "internal");
    expect((await post({ body: "x" }, A, String(betaThread._id))).status).toBe(404);
    const otherProjectThread = await thread(A, "internal", { projectId: A.otherProjectId });
    expect((await post({ body: "x" }, A, String(otherProjectThread._id))).status).toBe(404);
    const hidden = await thread(A, "internal", { memberUserIds: [A.users.manager.id] });
    session.user = A.users.technician;
    expect((await post({ body: "x" }, A, String(hidden._id))).status).toBe(404);
  });
});

describe("attachments (presign → upload → message)", () => {
  it("presign returns a key of THIS thread, ≤ 300 s; 400 for bad type / size", async () => {
    const response = await presign({ fileName: "Plan étage.pdf", mimeType: "application/pdf", size: pdf.length });
    expect(response.status).toBe(200);
    const item = (await json(response)).item as { uploadUrl: string; storageKey: string; expiresIn: number };
    expect(item.storageKey).toMatch(new RegExp(`^companies/${String(A.companyId)}/chat/${threadId}/[0-9a-f-]{36}-plan-etage\\.pdf$`));
    expect(item.expiresIn).toBeLessThanOrEqual(300);
    expect(item.uploadUrl).toContain("/api/__test__/storage/");
    const exe = await presign({ fileName: "a.exe", mimeType: "application/x-msdownload", size: 10 });
    expect((await json(exe)).fieldErrors).toHaveProperty("mimeType");
    const big = await presign({ fileName: "a.pdf", mimeType: "application/pdf", size: 201 * 1024 * 1024 });
    expect((await json(big)).fieldErrors).toHaveProperty("size");
  });

  it("a file message stores the real size, consumes storage, exposes no storage key; the key cannot be attached twice", async () => {
    const key = await uploadChat(A, threadId, "plan.pdf", pdf, "application/pdf");
    const before = await getUsage(A.companyId);
    const response = await post({ kind: "file", body: "Plan", attachments: [{ storageKey: key, originalName: "plan.pdf", mimeType: "application/pdf" }] });
    expect(response.status).toBe(201);
    const payload = await json(response);
    expect(JSON.stringify(payload)).not.toContain(key);
    expect(deepKeys(payload)).not.toContain("storageKey");
    const item = payload.item!;
    expect(item.attachments).toEqual([{ index: 0, originalName: "plan.pdf", mimeType: "application/pdf", sizeBytes: pdf.length, durationSec: null, url: `/api/projects/${A.projectId}/threads/${threadId}/messages/${String(item._id)}/attachments/0` }]);
    expect((await getUsage(A.companyId)).storageBytes).toBe(before.storageBytes + pdf.length);

    const again = await post({ kind: "file", body: "Again", attachments: [{ storageKey: key, originalName: "plan.pdf", mimeType: "application/pdf" }] });
    expect(again.status).toBe(409);
    expect((await getUsage(A.companyId)).storageBytes).toBe(before.storageBytes + pdf.length);
  });

  it("refuses another company's key, another thread's key and a missing object (400 field path)", async () => {
    const other = await thread(A, "internal");
    const otherThreadKey = await uploadChat(A, other._id, "a.pdf", pdf, "application/pdf");
    const betaKey = await uploadChat(B, threadId, "a.pdf", pdf, "application/pdf");
    const missing = `companies/${String(A.companyId)}/chat/${threadId}/0f8fad5b-d9cb-469f-a165-70867728950e-missing.pdf`;
    for (const storageKey of [otherThreadKey, betaKey, missing, "../../etc/passwd"]) {
      const response = await post({ kind: "file", body: "", attachments: [{ storageKey, originalName: "a.pdf", mimeType: "application/pdf" }] });
      expect(response.status, storageKey).toBe(400);
      expect((await json(response)).fieldErrors).toHaveProperty(["attachments.0.storageKey"]);
    }
  });

  it("downloads an attachment with a 302 to a ≤ 300 s URL; a bad index / message is 404", async () => {
    const key = await uploadChat(A, threadId, "plan.pdf", pdf, "application/pdf");
    const item = (await json(await post({ kind: "file", body: "", attachments: [{ storageKey: key, originalName: "plan.pdf", mimeType: "application/pdf" }] }))).item!;
    session.user = A.users.read_only;
    const response = await download(String(item._id), "0");
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!, "http://localhost");
    const ttl = Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300);
    expect(location.pathname).toContain(`/chat/${threadId}/`);
    expect((await download(String(item._id), "1")).status).toBe(404);
    expect((await download(String(item._id), "x")).status).toBe(404);
    expect((await download("64b0000000000000000000ff", "0")).status).toBe(404);
  });

  it("storage quota exceeded → 402 with the usage body, nothing stored", async () => {
    await setQuotas(A.companyId, { storageGb: 0 });
    const key = await uploadChat(A, threadId, "plan.pdf", pdf, "application/pdf");
    const response = await post({ kind: "file", body: "", attachments: [{ storageKey: key, originalName: "plan.pdf", mimeType: "application/pdf" }] });
    expect(response.status).toBe(402);
    expect(await json(response)).toMatchObject({ success: false, message: "__i18n__:usage.quotaExceeded", metric: "storageBytes", quota: 0 });
    expect(await ProjectMessage.countDocuments({ threadId })).toBe(0);
    expect((await presign({ fileName: "a.pdf", mimeType: "application/pdf", size: 10 })).status).toBe(402);
  });
});

describe("voice / video paid options", () => {
  const voiceBody = (storageKey: string, mimeType = "audio/webm", durationSec = 12) => ({ kind: "voice", body: "", attachments: [{ storageKey, originalName: "voice.webm", mimeType, durationSec }] });

  it("voice with voiceMessages OFF → 403 usage.featureDisabled (message and presign), nothing consumed", async () => {
    const key = await uploadChat(A, threadId, "voice.webm", voice, "audio/webm");
    const response = await post(voiceBody(key));
    expect(response.status).toBe(403);
    expect((await json(response)).message).toBe("__i18n__:usage.featureDisabled");
    expect((await presign({ fileName: "v.webm", mimeType: "audio/webm", size: 100 })).status).toBe(403);
    expect((await getUsage(A.companyId)).voiceSeconds).toBe(0);
  });

  it("voice with the option ON but quota 0 → 402 (message and presign)", async () => {
    await setFlags(A.companyId, { voiceMessages: true });
    const key = await uploadChat(A, threadId, "voice.webm", voice, "audio/webm");
    const response = await post(voiceBody(key));
    expect(response.status).toBe(402);
    expect(await json(response)).toMatchObject({ metric: "voiceSeconds", quota: 0 });
    expect((await presign({ fileName: "v.webm", mimeType: "audio/webm", size: 100 })).status).toBe(402);
  });

  it("voice ON + quota: Chrome audio/webm and iOS audio/mp4 accepted; seconds + storage consumed; transcript off by default", async () => {
    await setFlags(A.companyId, { voiceMessages: true });
    await setQuotas(A.companyId, { voiceMinutesPerMonth: 1 });
    const webm = await uploadChat(A, threadId, "voice.webm", voice, "audio/webm");
    const first = await post(voiceBody(webm, "audio/webm", 12.3));
    expect(first.status).toBe(201);
    expect((await json(first)).item).toMatchObject({ kind: "voice", attachments: [{ index: 0, mimeType: "audio/webm", durationSec: 13, sizeBytes: voice.length }], transcript: { status: "none" } });
    const mp4 = await uploadChat(A, threadId, "voice.m4a", voice, "audio/mp4");
    expect((await post(voiceBody(mp4, "audio/mp4", 40))).status).toBe(201);
    const usage = await getUsage(A.companyId);
    expect(usage.voiceSeconds).toBe(53);
    expect(usage.storageBytes).toBe(2 * voice.length);
  });

  it("the monthly voice budget is enforced atomically and rolled back on refusal (no storage charged)", async () => {
    await setFlags(A.companyId, { voiceMessages: true });
    await setQuotas(A.companyId, { voiceMinutesPerMonth: 1 });
    const first = await uploadChat(A, threadId, "a.webm", voice, "audio/webm");
    expect((await post(voiceBody(first, "audio/webm", 50))).status).toBe(201);
    const second = await uploadChat(A, threadId, "b.webm", voice, "audio/webm");
    const refused = await post(voiceBody(second, "audio/webm", 11));
    expect(refused.status).toBe(402);
    expect(await json(refused)).toMatchObject({ metric: "voiceSeconds", quota: 60, used: 50 });
    const usage = await getUsage(A.companyId);
    expect(usage.voiceSeconds).toBe(50);
    expect(usage.storageBytes).toBe(voice.length);
  });

  it("voice duration must be > 0 and ≤ 300 s; a voice note cannot be sent as a file", async () => {
    await setFlags(A.companyId, { voiceMessages: true });
    await setQuotas(A.companyId, { voiceMinutesPerMonth: 10 });
    const key = await uploadChat(A, threadId, "voice.webm", voice, "audio/webm");
    for (const durationSec of [0, -3, 301]) {
      const response = await post(voiceBody(key, "audio/webm", durationSec));
      expect(response.status).toBe(400);
      expect((await json(response)).fieldErrors).toHaveProperty(["attachments.0.durationSec"]);
    }
    const asFile = await post({ kind: "file", body: "", attachments: [{ storageKey: key, originalName: "voice.webm", mimeType: "audio/webm" }] });
    expect(asFile.status).toBe(400);
    expect((await json(asFile)).fieldErrors).toHaveProperty(["attachments.0.mimeType"]);
  });

  it("video: 403 when videoMessages is off, 402 with quota 0, 201 with quota (videoBytes + storageBytes)", async () => {
    const video = Buffer.alloc(10_000, 3);
    const key = await uploadChat(A, threadId, "clip.mp4", video, "video/mp4");
    const body = { kind: "video", body: "Clip", attachments: [{ storageKey: key, originalName: "clip.mp4", mimeType: "video/mp4" }] };
    expect((await post(body)).status).toBe(403);
    expect((await presign({ fileName: "clip.mp4", mimeType: "video/mp4", size: 100 })).status).toBe(403);
    await setFlags(A.companyId, { videoMessages: true });
    expect((await post(body)).status).toBe(402);
    expect((await getUsage(A.companyId)).storageBytes).toBe(0);
    await setQuotas(A.companyId, { videoGbPerMonth: 1 });
    expect((await post(body)).status).toBe(201);
    const usage = await getUsage(A.companyId);
    expect(usage.videoBytes).toBe(video.length);
    expect(usage.storageBytes).toBe(video.length);
  });
});

describe("GET messages (pages)", () => {
  async function seedMessages(count: number, at = Date.UTC(2026, 11, 1, 8)) {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      // Every pair shares the same createdAt: the _id tiebreak must keep pages stable.
      const row = await makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId, body: `m${index}`, author: { type: "user", userId: A.users.manager.id, displayName: "M" }, createdAt: new Date(at + Math.floor(index / 2) * 1000) });
      ids.push(String(row._id));
    }
    return ids;
  }

  it("returns the newest page in chronological order, then older pages with ?before, without gaps or repeats", async () => {
    await seedMessages(7);
    const first = await json(await list("?limit=3"));
    expect(first.items!.map((row) => row.body)).toEqual(["m4", "m5", "m6"]);
    expect(first.pagination).toMatchObject({ limit: 3, hasMore: true });
    const second = await json(await list(`?limit=3&before=${first.pagination!.nextBefore}`));
    expect(second.items!.map((row) => row.body)).toEqual(["m1", "m2", "m3"]);
    const third = await json(await list(`?limit=3&before=${second.pagination!.nextBefore}`));
    expect(third.items!.map((row) => row.body)).toEqual(["m0"]);
    expect(third.pagination).toEqual({ limit: 3, hasMore: false, nextBefore: null });
  });

  it("default 30, max 100 (400 limit), unknown cursor → 400 before; deleted messages are hidden", async () => {
    const ids = await seedMessages(32);
    await ProjectMessage.updateOne({ _id: ids[31] }, { $set: { deletedAt: new Date() } });
    const page = await json(await list());
    expect(page.items).toHaveLength(30);
    expect(page.items!.at(-1)!.body).toBe("m30");
    expect((await list("?limit=101")).status).toBe(400);
    const badCursor = await list("?before=64b0000000000000000000ff");
    expect(badCursor.status).toBe(400);
    expect((await json(badCursor)).fieldErrors).toHaveProperty("before");
    const foreign = await list("?before=nope");
    expect(foreign.status).toBe(400);
  });

  it("first page and cursor pages are served by the { companyId, threadId, createdAt, _id } index without a blocking sort", async () => {
    const ids = await seedMessages(4);
    const companyId = A.companyId;
    const thread = new mongoose.Types.ObjectId(threadId);
    const cursor = await ProjectMessage.findOne({ _id: ids[2] }).lean<{ _id: mongoose.Types.ObjectId; createdAt: Date }>();
    for (const filter of [messagePageFilter({ companyId, threadId: thread }), messagePageFilter({ companyId, threadId: thread, before: cursor })]) {
      const { indexes, stages } = await expectIndexUsed(ProjectMessage, filter, { ...MESSAGE_PAGE_SORT }, 31);
      expect(indexes.some((name) => name.startsWith("companyId_1_threadId_1_createdAt_-1__id_-1"))).toBe(true);
      expect(stages).not.toContain("SORT");
    }
  });
});

describe("PATCH / DELETE a message", () => {
  it("the author edits within 15 minutes (editedAt, audited), 403 after; others 403", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T09:00:00.000Z"));
    const item = (await json(await post({ body: "Typo" }))).item!;
    vi.setSystemTime(new Date("2026-12-02T09:14:59.000Z"));
    const edited = await edit(String(item._id), { body: "Fixed" });
    expect(edited.status).toBe(200);
    expect((await json(edited)).item).toMatchObject({ body: "Fixed", editedAt: "2026-12-02T09:14:59.000Z" });
    expect(await AuditLog.countDocuments({ companyId: A.companyId, fieldName: `message:${String(item._id)}`, action: "updated" })).toBe(1);
    vi.setSystemTime(new Date("2026-12-02T09:15:00.001Z"));
    const late = await edit(String(item._id), { body: "Too late" });
    expect(late.status).toBe(403);
    expect((await json(late)).message).toBe("__i18n__:projectChat.errors.editWindowExpired");
    vi.setSystemTime(new Date("2026-12-02T09:01:00.000Z"));
    session.user = A.users.manager;
    expect((await edit(String(item._id), { body: "Not mine" })).status).toBe(403);
    expect((await edit(String(item._id), { body: " " })).status).toBe(400);
  });

  it("the author deletes (soft); a non-author 403; a manager moderates; deleted → 404", async () => {
    const mine = (await json(await post({ body: "mine" }))).item!;
    const other = (await json(await post({ body: "other" }))).item!;
    session.user = A.users.standard_user;
    expect((await remove(String(mine._id))).status).toBe(403);
    session.user = A.users.technician;
    expect((await remove(String(mine._id))).status).toBe(200);
    const stored = await ProjectMessage.findOne({ _id: mine._id }).lean<{ deletedAt: Date | null }>();
    expect(stored?.deletedAt).not.toBeNull();
    expect((await remove(String(mine._id))).status).toBe(404);
    session.user = A.users.manager;
    expect((await remove(String(other._id))).status).toBe(200);
    expect(await AuditLog.countDocuments({ companyId: A.companyId, action: "deleted", fieldName: { $in: [`message:${String(mine._id)}`, `message:${String(other._id)}`] } })).toBe(2);
    session.user = A.users.read_only;
    expect((await remove(String(other._id))).status).toBe(403);
  });
});

describe("notifications", () => {
  it("one project_message notification per visible member except the author (push requested)", async () => {
    const response = await post({ body: "Delivery at 8." });
    expect(response.status).toBe(201);
    const rows = await Notification.find({ companyId: A.companyId, type: "project_message" }).lean<Array<{ userId: unknown; link: string; title: string; message: string }>>();
    const recipients = rows.map((row) => String(row.userId)).sort();
    // Open thread: every projectChat viewer with access — not the author, not technicianOff (not on the project),
    // not the external accountant (no projectChat).
    expect(recipients).toEqual([A.users.administrator.id, A.users.manager.id, A.users.read_only.id, A.users.secretary.id, A.users.standard_user.id].sort());
    expect(rows[0].link).toBe(`/projects/${A.projectId}?tab=messages`);
    const fr = rows.find((row) => String(row.userId) === A.users.standard_user.id)!;
    expect(fr.title).toBe("Nouveau message dans Site team (Alpha Site)");
    expect(fr.message).toBe(`${A.users.technician.name} : Delivery at 8.`);
  });

  it("a restricted thread notifies its members only", async () => {
    const restricted = await thread(A, "internal", { memberUserIds: [A.users.technician.id, A.users.secretary.id] });
    session.user = A.users.technician;
    expect((await post({ body: "Private" }, A, String(restricted._id))).status).toBe(201);
    const rows = await Notification.find({ companyId: A.companyId, type: "project_message" }).lean<Array<{ userId: unknown }>>();
    expect(rows.map((row) => String(row.userId))).toEqual([A.users.secretary.id]);
  });
});
