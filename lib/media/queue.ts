/**
 * M06/B5: the "project-media" BullMQ queue (pattern of lib/expenses/ocr-queue.ts), consumed by
 * workers/project-media-worker.ts. One queue for every project-media job; the job NAME selects the processor:
 *   "media-process"  display.jpg + thumb.jpg + EXIF (lib/media/process.ts)
 *   (M06/B6 adds its transcription job name here at integration.)
 * Jobs retry 3 times with exponential backoff (5 s, 10 s, 20 s); the processor marks the media "failed" only on the
 * last attempt. Nothing connects at import time: the connection is created on the first enqueue.
 */
import { Queue } from "bullmq";
import type IORedis from "ioredis";

import { createBullMqConnection } from "@/lib/expenses/ocr-queue";

export const PROJECT_MEDIA_QUEUE_NAME = "project-media";
export const MEDIA_PROCESS_JOB = "media-process";
export const MEDIA_PROCESS_ATTEMPTS = 3;
export const MEDIA_PROCESS_BACKOFF_MS = 5_000;

export type MediaProcessJobData = { companyId: string; mediaId: string; attempt: number };

let queueConnection: IORedis | null = null;
let projectMediaQueue: Queue | null = null;

export function getProjectMediaQueue(): Queue {
  if (!projectMediaQueue) {
    queueConnection = queueConnection ?? createBullMqConnection();
    projectMediaQueue = new Queue(PROJECT_MEDIA_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: MEDIA_PROCESS_ATTEMPTS,
        backoff: { type: "exponential", delay: MEDIA_PROCESS_BACKOFF_MS },
        removeOnComplete: { age: 60 * 60 * 24, count: 1_000 },
        removeOnFail: { age: 60 * 60 * 24 * 7, count: 1_000 },
      },
    });
  }
  return projectMediaQueue;
}

/** True when this run is the job's last attempt (BullMQ counts attemptsMade before the run). */
export function isFinalAttempt(job: { attemptsMade: number; opts: { attempts?: number } }): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts || 1);
}

/** BullMQ job ids may not contain ":"; a manual retry gets its own id because failed jobs are kept (removeOnFail). */
export function mediaProcessJobId(data: MediaProcessJobData): string {
  return data.attempt > 0 ? `media-process-${data.mediaId}-retry-${data.attempt}` : `media-process-${data.mediaId}`;
}

export async function enqueueMediaProcessJob(data: MediaProcessJobData) {
  return getProjectMediaQueue().add(MEDIA_PROCESS_JOB, data, { jobId: mediaProcessJobId(data) });
}
