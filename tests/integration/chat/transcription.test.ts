/**
 * M06/B6 (T2 "transcription with AI_MOCK"): voice note → transcript pending only when aiTranscription is on AND its
 * quota > 0 → inline job (MEDIA_PROCESSING_MODE=inline) → VoiceProvider (AI_MOCK fixture) → transcript ready, usage
 * transcriptionSeconds = provider duration, client duration verified (voiceSeconds corrected upward). The real MIME
 * type (iOS audio/mp4) reaches the provider. Failures → "failed" with nothing but the status stored; quota exhausted /
 * option switched off → failed without calling the provider; idempotent ("skipped"); queue mode without Valkey →
 * failed fast.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as postRoute } from "@/app/api/projects/[id]/threads/[threadId]/messages/route";
import ProjectMessage from "@/db/models/ProjectMessage";
import { enqueueTranscription, processTranscriptionJob, PROJECT_TRANSCRIPTION_QUEUE_NAME } from "@/lib/chat/transcription-job";
import type { VoiceProvider } from "@/lib/media/voice-provider";
import { getUsage, recordUsage } from "@/lib/usage/quotas";
import { makeProjectMessage } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { ctxOf, json, request, seedChatTenant, session, setFlags, setQuotas, thread, uploadChat, type ChatTenant } from "./helpers";

vi.mock("@/utils/middlewares/useMe", async () => {
  const { session: current } = await import("./helpers");
  const getMe = async () => (current.user ? { success: true, message: "ok", user: current.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: ChatTenant;
let threadId = "";
let storageDir = "";
const saved = { LOCAL_STORAGE_DIR: process.env.LOCAL_STORAGE_DIR, MEDIA_PROCESSING_MODE: process.env.MEDIA_PROCESSING_MODE, VALKEY_URL: process.env.VALKEY_URL };
const voice = Buffer.alloc(2048, 5);

const post = (body: unknown) => postRoute(request(`http://localhost/api/projects/${A.projectId}/threads/${threadId}/messages`, "POST", body), ctxOf({ id: A.projectId, threadId }));
const voiceBody = (storageKey: string, mimeType: string, durationSec: number) => ({ kind: "voice", body: "", attachments: [{ storageKey, originalName: "voice", mimeType, durationSec }] });

async function pendingVoice(mimeType = "audio/mp4", durationSec = 5) {
  const key = await uploadChat(A, threadId, mimeType === "audio/mp4" ? "voice.m4a" : "voice.webm", voice, mimeType);
  const row = await makeProjectMessage({
    companyId: A.companyId,
    projectId: A.projectId,
    threadId,
    kind: "voice",
    body: "",
    author: { type: "user", userId: A.users.technician.id, displayName: "Tech" },
    attachments: [{ storageKey: key, originalName: "voice", mimeType, sizeBytes: voice.length, durationSec }],
  });
  await ProjectMessage.updateOne({ _id: row._id }, { $set: { "transcript.status": "pending" } });
  return { id: String(row._id), key };
}

function fakeProvider(result: { text: string; language: string; durationSec: number } | Error): VoiceProvider & { calls: Array<{ storageKey: string; mimeType: string }> } {
  const calls: Array<{ storageKey: string; mimeType: string }> = [];
  return {
    name: "openai",
    calls,
    async transcribe(input) {
      calls.push({ storageKey: input.storageKey, mimeType: input.mimeType });
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-chat-transcription-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  process.env.MEDIA_PROCESSING_MODE = "inline";
  A = await seedChatTenant("Alpha", { featureFlags: { voiceMessages: true, aiTranscription: true } });
  await setQuotas(A.companyId, { voiceMinutesPerMonth: 10, transcriptionMinutesPerMonth: 10 });
  threadId = String((await thread(A, "internal"))._id);
  session.user = A.users.technician;
});

describe("voice note → inline transcription (AI_MOCK)", () => {
  it("201 with transcript pending, then ready from the fixture; usage and duration verified", async () => {
    const key = await uploadChat(A, threadId, "voice.webm", voice, "audio/webm");
    const response = await post(voiceBody(key, "audio/webm", 5));
    expect(response.status).toBe(201);
    const item = (await json(response)).item!;
    expect(item.transcript).toEqual({ status: "pending", text: null, language: null });
    // The job runs after the response (setImmediate): wait until its last write (the usage) is visible.
    await vi.waitFor(async () => {
      expect((await getUsage(A.companyId)).voiceSeconds).toBe(8);
    }, { timeout: 15_000, interval: 50 });
    const row = await ProjectMessage.findOne({ _id: item._id }).lean<{ transcript: { status: string; text: string; language: string }; attachments: Array<{ durationSec: number }> }>();
    expect(row?.transcript).toMatchObject({ status: "ready", text: "Bonjour, la livraison du ciment est prévue demain matin à huit heures.", language: "fr" });
    // The provider measured 7.4 s: 8 s transcribed; the client claimed 5 s → 3 s added to voiceSeconds (5 + 3).
    expect(row?.attachments[0].durationSec).toBe(8);
    expect((await getUsage(A.companyId)).transcriptionSeconds).toBe(8);
  });

  it("no transcription when aiTranscription is off or its quota is 0", async () => {
    await setFlags(A.companyId, { aiTranscription: false });
    const first = await uploadChat(A, threadId, "a.webm", voice, "audio/webm");
    expect((await json(await post(voiceBody(first, "audio/webm", 3)))).item!.transcript).toMatchObject({ status: "none" });
    await setFlags(A.companyId, { aiTranscription: true });
    await setQuotas(A.companyId, { transcriptionMinutesPerMonth: 0 });
    const second = await uploadChat(A, threadId, "b.webm", voice, "audio/webm");
    expect((await json(await post(voiceBody(second, "audio/webm", 3)))).item!.transcript).toMatchObject({ status: "none" });
  });
});

describe("processTranscriptionJob", () => {
  it("passes the iOS audio/mp4 MIME type and the stored key to the provider", async () => {
    const pending = await pendingVoice("audio/mp4", 4);
    const provider = fakeProvider({ text: "Hello", language: "en", durationSec: 3.2 });
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId: pending.id }, { provider })).toBe("ready");
    expect(provider.calls).toEqual([{ storageKey: pending.key, mimeType: "audio/mp4" }]);
    const row = await ProjectMessage.findOne({ _id: pending.id }).lean<{ transcript: Record<string, unknown>; attachments: Array<{ durationSec: number }> }>();
    expect(row?.transcript).toMatchObject({ status: "ready", text: "Hello", language: "en" });
    // Shorter than claimed: never reduced (no refund), transcription counts the provider's 4 s (ceil 3.2).
    expect(row?.attachments[0].durationSec).toBe(4);
    expect((await getUsage(A.companyId)).transcriptionSeconds).toBe(4);
  });

  it("a provider failure marks the transcript failed (no error text stored) and records no usage", async () => {
    const pending = await pendingVoice();
    const provider = fakeProvider(new Error("OpenAI transcription failed with status 500: secret details"));
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId: pending.id }, { provider })).toBe("failed");
    const row = await ProjectMessage.findOne({ _id: pending.id }).lean();
    expect((row as { transcript: unknown }).transcript).toEqual({ status: "failed", text: null, language: null });
    expect(JSON.stringify(row)).not.toContain("secret details");
    expect((await getUsage(A.companyId)).transcriptionSeconds).toBe(0);
  });

  it("an exhausted transcription quota or a switched-off option fails without calling the provider", async () => {
    await recordUsage({ companyId: A.companyId, metric: "transcriptionSeconds", increment: 598 });
    const pending = await pendingVoice("audio/webm", 5);
    const provider = fakeProvider({ text: "x", language: "en", durationSec: 5 });
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId: pending.id }, { provider })).toBe("failed");
    expect(provider.calls).toHaveLength(0);

    await setFlags(A.companyId, { aiTranscription: false });
    const second = await pendingVoice("audio/webm", 1);
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId: second.id }, { provider })).toBe("failed");
    expect(provider.calls).toHaveLength(0);
  });

  it("is idempotent: a ready / non-voice / other company's / unknown message is skipped", async () => {
    const pending = await pendingVoice();
    const provider = fakeProvider({ text: "Once", language: "en", durationSec: 5 });
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId: pending.id }, { provider })).toBe("ready");
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId: pending.id }, { provider })).toBe("skipped");
    expect(provider.calls).toHaveLength(1);
    expect(await processTranscriptionJob({ companyId: "64b0000000000000000000ff", messageId: pending.id }, { provider })).toBe("skipped");
    expect(await processTranscriptionJob({ companyId: String(A.companyId), messageId: "nope" }, { provider })).toBe("skipped");
    expect((await getUsage(A.companyId)).transcriptionSeconds).toBe(5);
  });
});

describe("enqueueTranscription", () => {
  it("queue mode without Valkey fails fast and marks the transcript failed", async () => {
    process.env.MEDIA_PROCESSING_MODE = "queue";
    delete process.env.VALKEY_URL;
    const pending = await pendingVoice();
    expect(await enqueueTranscription({ companyId: String(A.companyId), messageId: pending.id })).toBe(false);
    const row = await ProjectMessage.findOne({ _id: pending.id }).lean<{ transcript: { status: string } }>();
    expect(row?.transcript.status).toBe("failed");
    expect(PROJECT_TRANSCRIPTION_QUEUE_NAME).toBe("project-transcription");
  });
});
