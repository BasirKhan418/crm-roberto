/**
 * M06/B6: voice-to-text of a chat voice note (paid option aiTranscription + transcriptionMinutesPerMonth > 0).
 *
 * - enqueueTranscription(data): MEDIA_PROCESSING_MODE=inline (tests, small installs) runs the job in this process
 *   after the response (setImmediate, like M04's inline tender mode); otherwise (queue, default) adds a BullMQ job
 *   "transcribe" to PROJECT_TRANSCRIPTION_QUEUE_NAME on VALKEY_URL (connection pattern of lib/expenses/ocr-queue.ts),
 *   with a 5 s timeout so an unreachable Valkey fails fast; then the message's transcript becomes "failed".
 * - processTranscriptionJob(data): the processor (registered in workers/project-media-worker.ts). Loads the message
 *   { _id, companyId, kind: "voice", transcript.status: "pending" } (anything else → "skipped", idempotent), checks the
 *   option and the monthly quota again, calls the VoiceProvider with the note's real MIME type (audio/webm Chrome,
 *   audio/mp4 iOS), stores { text, language, status: "ready" } and records the provider's duration as
 *   transcriptionSeconds. The provider's duration also verifies the client's: when it is longer, the difference is
 *   added to voiceSeconds (capped at 300 s). Any failure → status "failed" (the reason is only logged, never stored).
 */
import mongoose from "mongoose";
import { Queue } from "bullmq";
import type IORedis from "ioredis";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import ProjectMessage from "@/db/models/ProjectMessage";
import { PROJECT_TRANSCRIPTION_QUEUE_NAME, VOICE_MAX_DURATION_SEC } from "@/lib/chat/constants";
import { normalizeCompanyFeatureFlags, type CompanyFeatureFlags } from "@/lib/company-features";
import { createBullMqConnection } from "@/lib/expenses/ocr-queue";
import { getVoiceProvider, type VoiceProvider } from "@/lib/media/voice-provider";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { assertQuota, normalizeQuotas, QuotaExceededError, recordUsage } from "@/lib/usage/quotas";
import { recordAiCall } from "@/db/repository/trial";

export { PROJECT_TRANSCRIPTION_QUEUE_NAME };

export type TranscriptionJobData = { companyId: string; messageId: string };
export type TranscriptionOutcome = "ready" | "failed" | "skipped";

export const TRANSCRIPTION_JOB_NAME = "transcribe";
export const ENQUEUE_TIMEOUT_MS = 5_000;
/** Stored transcript length cap (a 5-minute note is far below it). */
export const TRANSCRIPT_TEXT_MAX = 20_000;

type ObjectIdT = mongoose.Types.ObjectId;

export function mediaProcessingMode(): "inline" | "queue" {
  return process.env.MEDIA_PROCESSING_MODE === "inline" ? "inline" : "queue";
}

let queueConnection: IORedis | null = null;
let transcriptionQueue: Queue<TranscriptionJobData> | null = null;

export function getTranscriptionQueue(): Queue<TranscriptionJobData> {
  if (!transcriptionQueue) {
    queueConnection ??= createBullMqConnection();
    transcriptionQueue = new Queue<TranscriptionJobData>(PROJECT_TRANSCRIPTION_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { age: 60 * 60 * 24, count: 1_000 },
        removeOnFail: { age: 60 * 60 * 24 * 7, count: 1_000 },
      },
    });
  }
  return transcriptionQueue;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("enqueue timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function markFailed(companyId: ObjectIdT, messageId: ObjectIdT): Promise<void> {
  await ProjectMessage.updateOne({ _id: messageId, companyId, "transcript.status": "pending" }, { $set: { "transcript.status": "failed", "transcript.text": null, "transcript.language": null } });
}

/** Starts the job; false when it could not be queued (the transcript is then "failed"). */
export async function enqueueTranscription(data: TranscriptionJobData): Promise<boolean> {
  if (mediaProcessingMode() === "inline") {
    setImmediate(() => {
      processTranscriptionJob(data).catch((error) => console.error("[transcription:inline]", data.messageId, error));
    });
    return true;
  }
  try {
    await withTimeout(getTranscriptionQueue().add(TRANSCRIPTION_JOB_NAME, data, { jobId: `transcribe-${data.messageId}` }), ENQUEUE_TIMEOUT_MS);
    return true;
  } catch (error) {
    console.error("[transcription:enqueue]", data.messageId, error);
    await markFailed(new mongoose.Types.ObjectId(data.companyId), new mongoose.Types.ObjectId(data.messageId)).catch(() => undefined);
    return false;
  }
}

type VoiceMessageRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  attachments?: Array<{ storageKey: string; mimeType?: string | null; durationSec?: number | null }>;
};

export async function processTranscriptionJob(data: TranscriptionJobData, deps: { provider?: VoiceProvider; now?: Date } = {}): Promise<TranscriptionOutcome> {
  if (!/^[a-f\d]{24}$/i.test(data.companyId) || !/^[a-f\d]{24}$/i.test(data.messageId)) return "skipped";
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(data.companyId);
  const messageId = new mongoose.Types.ObjectId(data.messageId);
  const message = await ProjectMessage.findOne({ _id: messageId, companyId, kind: "voice", deletedAt: null, "transcript.status": "pending" })
    .select("_id companyId attachments")
    .lean<VoiceMessageRow | null>();
  if (!message) return "skipped";
  const audio = message.attachments?.[0];
  try {
    if (!audio?.storageKey || !audio.mimeType) throw new Error("Voice message without audio");
    // M09-D12: aiTranscription from the entitlements (legacy flags when the company has no subscription).
    const company = await Company.findOne({ _id: companyId })
      .select("status deletedAt featureFlags quotas")
      .lean<{ _id: mongoose.Types.ObjectId; status?: string; deletedAt?: Date | null; featureFlags?: Partial<CompanyFeatureFlags>; quotas?: Record<string, unknown> } | null>();
    const resolved = company ? await resolvedFeatureFlagsOf(company) : null;
    const flags = resolved?.flagsIgnoringSuspension ?? normalizeCompanyFeatureFlags(company?.featureFlags);
    if (!flags.aiTranscription || normalizeQuotas(company?.quotas).transcriptionMinutesPerMonth <= 0) throw new Error("Transcription option switched off");
    const claimed = Math.ceil(audio.durationSec ?? 0);
    await assertQuota({ companyId, metric: "transcriptionSeconds", increment: Math.max(1, claimed), now: deps.now });

    const provider = deps.provider ?? getVoiceProvider();
    const result = await provider.transcribe({ storageKey: audio.storageKey, mimeType: audio.mimeType, durationHintSec: audio.durationSec ?? undefined });
    const actual = Math.ceil(Number.isFinite(result.durationSec) && result.durationSec > 0 ? result.durationSec : claimed);
    const verified = Math.min(actual, VOICE_MAX_DURATION_SEC);
    const set: Record<string, unknown> = { "transcript.status": "ready", "transcript.text": result.text.slice(0, TRANSCRIPT_TEXT_MAX), "transcript.language": result.language || null };
    if (verified > claimed) set["attachments.0.durationSec"] = verified;
    const updated = await ProjectMessage.updateOne({ _id: messageId, companyId, "transcript.status": "pending" }, { $set: set });
    if (updated.modifiedCount !== 1) return "skipped";

    if (actual > 0) await recordUsage({ companyId, metric: "transcriptionSeconds", increment: actual, now: deps.now });
    await recordAiCall(companyId);
    if (verified > claimed) await recordUsage({ companyId, metric: "voiceSeconds", increment: verified - claimed, now: deps.now });
    return "ready";
  } catch (error) {
    if (error instanceof QuotaExceededError) console.warn("[transcription] quota exceeded", { messageId: data.messageId, used: error.used, quota: error.quota });
    else console.error("[transcription] failed", { messageId: data.messageId, error });
    await markFailed(companyId, messageId);
    return "failed";
  }
}
