/**
 * M06/B5: how a "media-process" job is started (pattern of lib/tenders/schedule.ts, M04-D7).
 * MEDIA_PROCESSING_MODE=queue (default, production) enqueues a BullMQ job for workers/project-media-worker.ts with a
 * 5 s timeout, so an unreachable Valkey fails fast: the media then becomes "failed" (queueUnavailable) and a manager
 * can retry it (POST …/media/[mediaId]/reprocess). MEDIA_PROCESSING_MODE=inline (tests, local runs without Valkey)
 * runs the same processor in this process right after the response, as the final attempt.
 *
 * Client report 18 Dec 2026 I13: work done in the web process goes through runMediaJobInProcess, which uses Next.js
 * after() inside a request (a serverless platform keeps the function alive until it ends; a bare setImmediate could be
 * frozen with the response) and setImmediate outside one (tests, scripts). A "failed / queueUnavailable" item is taken
 * over by the web process (lib/media/recover.ts): the photo is processed even when the queue or the worker is down.
 */
import mongoose from "mongoose";
import { after } from "next/server";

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

/**
 * Client report 18 Dec 2026 I13: runs `task` in this process after the response. Never throws; the job is tracked so
 * tests can wait for it (settleInlineMediaJobs).
 */
export function runMediaJobInProcess(mediaId: string, task: () => Promise<unknown>): void {
  let release: () => void = () => undefined;
  const job: Promise<unknown> = new Promise<void>((resolve) => {
    release = resolve;
  });
  const guarded = async () => {
    try {
      await task();
    } catch (error) {
      console.error("[project-media:inline]", mediaId, error);
    } finally {
      inlineJobs.delete(job);
      release();
    }
  };
  inlineJobs.add(job);
  try {
    after(guarded);
  } catch {
    // Outside a request scope (tests, scripts): right after the current tick.
    setImmediate(() => void guarded());
  }
}

/** Starts the processing; false when the job could not be queued (the item is then "failed", retryable). */
export async function scheduleMediaProcessing(data: MediaProcessJobData): Promise<boolean> {
  if (mediaProcessingMode() === "inline") {
    runMediaJobInProcess(data.mediaId, () => processProjectMedia({ companyId: data.companyId, mediaId: data.mediaId, finalAttempt: true }));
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
