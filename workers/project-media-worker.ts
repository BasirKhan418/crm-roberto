/**
 * M06/B5: project-media worker (pattern of workers/expense-draft-ocr-worker.ts and workers/tender-extraction-worker.ts).
 * Consumes the "project-media" BullMQ queue (lib/media/queue.ts). The job NAME selects the processor:
 *   "media-process"  display.jpg + thumb.jpg + EXIF date / GPS (lib/media/process.ts; HEIC via lib/media/heic.ts)
 * M06/B6 (lead integration): the same process also consumes the "project-transcription" queue (job "transcribe",
 * lib/chat/transcription-job.ts). That processor never throws (it marks the message ready / failed / skipped itself),
 * so its jobs are not retried.
 * Each job has 3 attempts with exponential backoff; the processor marks the media "failed" only on the last attempt.
 * Run: npm run worker:project-media (needs VALKEY_URL, MONGO_URI and the storage settings). Without VALKEY_URL it logs
 * "boot failed … VALKEY_URL is not configured" and exits with code 1. SIGTERM / SIGINT close the worker cleanly.
 */
import { config as loadEnv } from "dotenv";

import { Worker, type Job } from "bullmq";

import { PROJECT_TRANSCRIPTION_QUEUE_NAME, processTranscriptionJob, type TranscriptionJobData } from "../lib/chat/transcription-job";
import { createBullMqConnection } from "../lib/expenses/ocr-queue";
import { processProjectMedia } from "../lib/media/process";
import { isFinalAttempt, MEDIA_PROCESS_JOB, PROJECT_MEDIA_QUEUE_NAME, type MediaProcessJobData } from "../lib/media/queue";
import { logBuildStamp } from "../lib/build-stamp";

loadEnv({ path: ".env.local" });
loadEnv();

const CONCURRENCY = 2;

export type ProjectMediaJobProcessor = (job: Job) => Promise<unknown>;

/** Processors of the "project-media" queue by job name. */
export const PROJECT_MEDIA_PROCESSORS: Record<string, ProjectMediaJobProcessor> = {
  [MEDIA_PROCESS_JOB]: async (job) => {
    const data = job.data as MediaProcessJobData;
    const result = await processProjectMedia({ companyId: data.companyId, mediaId: data.mediaId, finalAttempt: isFinalAttempt(job) });
    // The processor already stored "failed" on the last attempt; failing the job keeps BullMQ's own record accurate.
    if (result.status === "failed") throw new Error(`media ${data.mediaId} processing failed`);
    return result;
  },
};

export async function startProjectMediaWorkers(): Promise<Worker> {
  const transcriptionWorker = new Worker<TranscriptionJobData>(PROJECT_TRANSCRIPTION_QUEUE_NAME, (job) => processTranscriptionJob(job.data), {
    connection: createBullMqConnection(),
    concurrency: CONCURRENCY,
  });
  transcriptionWorker.on("completed", (job, outcome) => console.log(`[project-media] transcription ${job.id} ${String(outcome)}`));
  transcriptionWorker.on("error", (error) => console.error("[project-media] transcription worker error", error.message));

  const worker = new Worker(
    PROJECT_MEDIA_QUEUE_NAME,
    async (job) => {
      const processor = PROJECT_MEDIA_PROCESSORS[job.name];
      if (!processor) throw new Error(`Unknown project-media job "${job.name}"`);
      return processor(job);
    },
    { connection: createBullMqConnection(), concurrency: CONCURRENCY }
  );

  worker.on("completed", (job) => console.log(`[project-media] completed ${job.name} ${job.id}`));
  worker.on("failed", (job, error) => console.error(`[project-media] failed ${job?.name || "unknown"} ${job?.id || "unknown"}: ${error.message}`));
  worker.on("error", (error) => console.error("[project-media] worker error", error.message));

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`[project-media] ${signal} received, closing the worker`);
    await Promise.all([worker.close(), transcriptionWorker.close()]);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  console.log(`[project-media] worker started on queue ${PROJECT_MEDIA_QUEUE_NAME} (jobs: ${Object.keys(PROJECT_MEDIA_PROCESSORS).join(", ")}; concurrency ${CONCURRENCY}) and ${PROJECT_TRANSCRIPTION_QUEUE_NAME}`);

  logBuildStamp("project-media"); // Client report 18 Dec 2026: which commit this worker runs
  return worker;
}

// Started only when run as a script (npm run worker:project-media), never when imported by a test.
if (typeof require !== "undefined" && require.main === module) {
  void startProjectMediaWorkers().catch((error) => {
    console.error("[project-media] worker boot failed", error);
    process.exit(1);
  });
}
