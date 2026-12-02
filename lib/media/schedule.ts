/**
 * M06/B5: how a "media-process" job is started (pattern of lib/tenders/schedule.ts, M04-D7).
 * MEDIA_PROCESSING_MODE=queue (default, production) enqueues a BullMQ job for workers/project-media-worker.ts with a
 * 5 s timeout, so an unreachable Valkey fails fast: the media then becomes "failed" (queueUnavailable) and a manager
 * can retry it (POST …/media/[mediaId]/reprocess). MEDIA_PROCESSING_MODE=inline (tests, local runs without Valkey)
 * runs the same processor in this process right after the response (setImmediate), as the final attempt.
 */
import mongoose from "mongoose";

import ProjectMedia from "@/db/models/ProjectMedia";
import { createI18nKey } from "@/lib/i18n/messages";
import { processProjectMedia } from "@/lib/media/process";
import { enqueueMediaProcessJob, type MediaProcessJobData } from "@/lib/media/queue";

export const MEDIA_ENQUEUE_TIMEOUT_MS = 5_000;
export const MEDIA_QUEUE_UNAVAILABLE = "projectMedia.queueUnavailable";

export function mediaProcessingMode(): "inline" | "queue" {
  return process.env.MEDIA_PROCESSING_MODE === "inline" ? "inline" : "queue";
}

const inlineJobs = new Set<Promise<unknown>>();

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

/** Starts the processing; false when the job could not be queued (the item is then "failed", retryable). */
export async function scheduleMediaProcessing(data: MediaProcessJobData): Promise<boolean> {
  if (mediaProcessingMode() === "inline") {
    const job: Promise<unknown> = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => processProjectMedia({ companyId: data.companyId, mediaId: data.mediaId, finalAttempt: true }))
      .catch((error) => console.error("[project-media:inline]", data.mediaId, error))
      .finally(() => inlineJobs.delete(job));
    inlineJobs.add(job);
    return true;
  }

  try {
    await withTimeout(enqueueMediaProcessJob(data), MEDIA_ENQUEUE_TIMEOUT_MS);
    return true;
  } catch (error) {
    console.error("[project-media:enqueue]", data.mediaId, error);
    await ProjectMedia.updateOne(
      { _id: new mongoose.Types.ObjectId(data.mediaId), companyId: new mongoose.Types.ObjectId(data.companyId), processingStatus: "pending" },
      { $set: { processingStatus: "failed", processingError: createI18nKey(MEDIA_QUEUE_UNAVAILABLE) } }
    );
    return false;
  }
}

/** Tests: resolves once every inline job started so far (and any it started) has settled. */
export async function settleInlineMediaJobs(): Promise<void> {
  while (inlineJobs.size > 0) await Promise.allSettled([...inlineJobs]);
}
