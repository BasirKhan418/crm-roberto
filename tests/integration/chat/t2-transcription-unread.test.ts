/**
 * M06/T2: chat gaps of transcription.test.ts / threads.test.ts (B6).
 * - Transcription with AI_MOCK (the real voice provider reading tests/fixtures/ai/voice_transcription.json): the same
 *   job delivered 5 times at once (BullMQ redelivery, a manual retry) stores ONE transcript and records the usage ONCE
 *   (transcriptionSeconds 8, voiceSeconds +3 for the verified duration); a deleted voice note is never transcribed.
 * - Unread counts through GET /threads: external authors and system messages count, the caller's own and deleted
 *   messages never do, archived threads keep their count (includeArchived), read marks are per user AND per company,
 *   and a POST read racing 6 new posts (barrier) leaves exactly the posts it did not mark unread.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as readRoute } from "@/app/api/projects/[id]/threads/[threadId]/read/route";
import { GET as listRoute } from "@/app/api/projects/[id]/threads/route";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import { processTranscriptionJob } from "@/lib/chat/transcription-job";
import { getUsage } from "@/lib/usage/quotas";
import { makeProjectMessage } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { ctxOf, json, participant, request, seedChatTenant, session, setQuotas, thread, uploadChat, type ChatTenant } from "./helpers";

vi.mock("@/utils/middlewares/useMe", async () => {
  const { session: current } = await import("./helpers");
  const getMe = async () => (current.user ? { success: true, message: "ok", user: current.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: ChatTenant;
let B: ChatTenant;
let storageDir = "";
const savedDir = process.env.LOCAL_STORAGE_DIR;

function barrier() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate, open };
}

const list = async (tenant: ChatTenant, query = "") => (await json(await listRoute(request(`http://localhost/api/projects/${tenant.projectId}/threads${query}`), ctxOf({ id: tenant.projectId })))).items!;
const unreadByTitle = async (tenant: ChatTenant, query = "") => Object.fromEntries((await list(tenant, query)).map((row) => [row.title, row.unreadCount]));
const read = (tenant: ChatTenant, threadId: string) => readRoute(request(`http://localhost/api/projects/${tenant.projectId}/threads/${threadId}/read`, "POST"), ctxOf({ id: tenant.projectId, threadId }));
const post = (tenant: ChatTenant, threadId: unknown, author: { type: "user" | "external" | "system"; userId?: string; externalParticipantId?: unknown }, body: string) =>
  makeProjectMessage({ companyId: tenant.companyId, projectId: tenant.projectId, threadId: threadId as string, body, author: { ...author, externalParticipantId: author.externalParticipantId as string | undefined, displayName: "x" } });

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-t2-chat-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (savedDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = savedDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  A = await seedChatTenant("Alpha", { featureFlags: { voiceMessages: true, aiTranscription: true } });
  B = await seedChatTenant("Beta", { featureFlags: { voiceMessages: true, aiTranscription: true } });
  await setQuotas(A.companyId, { voiceMinutesPerMonth: 10, transcriptionMinutesPerMonth: 10 });
  await Promise.all([ProjectMessage.init(), ProjectThread.init()]);
});

describe("transcription with AI_MOCK: duplicated deliveries", () => {
  async function pendingVoice(threadId: unknown, durationSec = 5) {
    const key = await uploadChat(A, threadId, "voice.m4a", Buffer.alloc(4096, 3), "audio/mp4");
    const row = await makeProjectMessage({
      companyId: A.companyId,
      projectId: A.projectId,
      threadId: threadId as string,
      kind: "voice",
      body: "",
      author: { type: "user", userId: A.users.technician.id, displayName: "Tech" },
      attachments: [{ storageKey: key, originalName: "voice", mimeType: "audio/mp4", sizeBytes: 4096, durationSec }],
    });
    await ProjectMessage.updateOne({ _id: row._id }, { $set: { "transcript.status": "pending" } });
    return String(row._id);
  }

  it("5 concurrent runs of the same job: one ready, four skipped, usage recorded once", async () => {
    const internal = await thread(A, "internal");
    const messageId = await pendingVoice(internal._id);
    const { gate, open } = barrier();
    const runs = Array.from({ length: 5 }, async () => {
      await gate;
      return processTranscriptionJob({ companyId: String(A.companyId), messageId });
    });
    open();
    const outcomes = await Promise.all(runs);
    expect(outcomes.filter((outcome) => outcome === "ready")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === "skipped")).toHaveLength(4);
    const row = await ProjectMessage.findOne({ _id: messageId }).lean<{ transcript: { status: string; text: string; language: string }; attachments: Array<{ durationSec: number }> }>();
    expect(row!.transcript).toMatchObject({ status: "ready", text: "Bonjour, la livraison du ciment est prévue demain matin à huit heures.", language: "fr" });
    expect(row!.attachments[0].durationSec).toBe(8);
    expect(await getUsage(A.companyId)).toMatchObject({ transcriptionSeconds: 8, voiceSeconds: 3 });
    // A later redelivery changes nothing.
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId })).toBe("skipped");
    expect(await getUsage(A.companyId)).toMatchObject({ transcriptionSeconds: 8, voiceSeconds: 3 });
  });

  it("a voice note deleted before the job runs is never transcribed (nothing charged)", async () => {
    const internal = await thread(A, "internal");
    const messageId = await pendingVoice(internal._id);
    await ProjectMessage.updateOne({ _id: messageId }, { $set: { deletedAt: new Date() } });
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId })).toBe("skipped");
    expect(await getUsage(A.companyId)).toMatchObject({ transcriptionSeconds: 0, voiceSeconds: 0 });
  });

  it("company B's job id with A's message id (or the reverse) is skipped", async () => {
    const internal = await thread(A, "internal");
    const messageId = await pendingVoice(internal._id);
    expect(await processTranscriptionJob({ companyId: String(B.companyId), messageId })).toBe("skipped");
    expect((await ProjectMessage.findOne({ _id: messageId }).lean<{ transcript: { status: string } }>())!.transcript.status).toBe("pending");
  });
});

describe("unread counts", () => {
  it("external authors and system messages count; own and deleted messages never; archived threads keep their count", async () => {
    const guest = await participant(A);
    const open = await thread(A, "external", { title: "Open", externalParticipantIds: [guest.row._id] });
    const archived = await thread(A, "internal", { title: "Archived" });
    await post(A, open._id, { type: "external", externalParticipantId: guest.row._id }, "from the client");
    await post(A, open._id, { type: "system" }, "status changed");
    await post(A, open._id, { type: "user", userId: A.users.technician.id }, "mine");
    const gone = await post(A, open._id, { type: "user", userId: A.users.manager.id }, "deleted");
    await ProjectMessage.updateOne({ _id: gone._id }, { $set: { deletedAt: new Date() } });
    await post(A, archived._id, { type: "user", userId: A.users.manager.id }, "old news");
    await ProjectThread.updateOne({ _id: archived._id }, { $set: { archivedAt: new Date() } });

    session.user = A.users.technician;
    expect(await unreadByTitle(A)).toEqual({ Open: 2 });
    expect(await unreadByTitle(A, "?includeArchived=1")).toEqual({ Open: 2, Archived: 1 });
    session.user = A.users.manager;
    expect(await unreadByTitle(A, "?includeArchived=true")).toEqual({ Open: 3, Archived: 0 });
  });

  it("read marks are per user and per company: B reading its own thread changes nothing for A", async () => {
    const alpha = await thread(A, "internal", { title: "Alpha news" });
    const beta = await thread(B, "internal", { title: "Beta news" });
    for (let index = 0; index < 3; index += 1) {
      await post(A, alpha._id, { type: "user", userId: A.users.manager.id }, `a${index}`);
      await post(B, beta._id, { type: "user", userId: B.users.manager.id }, `b${index}`);
    }
    session.user = B.users.technician;
    expect((await json(await read(B, String(beta._id)))).item).toMatchObject({ marked: 3, unreadCount: 0 });
    // B's user cannot mark A's thread through B's project (404) …
    expect((await read(B, String(alpha._id))).status).toBe(404);
    session.user = A.users.technician;
    expect(await unreadByTitle(A)).toEqual({ "Alpha news": 3 });
    session.user = A.users.standard_user;
    expect(await unreadByTitle(A)).toEqual({ "Alpha news": 3 });
    session.user = A.users.technician;
    expect((await json(await read(A, String(alpha._id)))).item).toMatchObject({ marked: 3, unreadCount: 0 });
    session.user = A.users.standard_user;
    expect(await unreadByTitle(A)).toEqual({ "Alpha news": 3 });
    session.user = B.users.technician;
    expect(await unreadByTitle(B)).toEqual({ "Beta news": 0 });
  });

  it("POST read racing 6 new posts (barrier): marked + still unread == every post, nothing counted twice", async () => {
    const busy = await thread(A, "internal", { title: "Busy" });
    for (let index = 0; index < 4; index += 1) await post(A, busy._id, { type: "user", userId: A.users.manager.id }, `before ${index}`);
    session.user = A.users.technician;
    const { gate, open } = barrier();
    const posts = Array.from({ length: 6 }, async (_, index) => {
      await gate;
      return post(A, busy._id, { type: "user", userId: A.users.manager.id }, `during ${index}`);
    });
    const reading = (async () => {
      await gate;
      return (await json(await read(A, String(busy._id)))).item as { marked: number; unreadCount: number };
    })();
    open();
    const [marked] = await Promise.all([reading, ...posts]);
    const unread = (await unreadByTitle(A)).Busy as number;
    expect(marked.marked).toBeGreaterThanOrEqual(4);
    expect(marked.marked + unread).toBe(10);
    const rows = await ProjectMessage.find({ threadId: busy._id }).lean<Array<{ readBy: Array<{ userId: unknown }> }>>();
    for (const row of rows) expect(row.readBy.filter((mark) => String(mark.userId) === A.users.technician.id).length).toBeLessThanOrEqual(1);
    expect(rows.filter((row) => row.readBy.some((mark) => String(mark.userId) === A.users.technician.id))).toHaveLength(marked.marked);
  });
});
