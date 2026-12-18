/**
 * KI-004 / M07-D15: document-delivery worker (pattern of workers/project-media-worker.ts). Consumes the
 * "document-delivery" BullMQ queue (lib/pdf/delivery.ts): renders a quote / invoice PDF from the props the send request
 * prepared, sends the email with the PDF attached and records the send (lib/pdf/delivery-job.ts). Only used with
 * PDF_RENDER_MODE=queue (default in production). 3 attempts, exponential backoff; failed jobs are kept 7 days.
 * Run: npm run worker:document-delivery (needs VALKEY_URL, MONGO_URI and the EMAIL_* settings). Without VALKEY_URL it
 * logs "boot failed … VALKEY_URL is not configured" and exits with code 1. SIGTERM / SIGINT close the worker cleanly.
 */
import { config as loadEnv } from "dotenv";

import { Worker } from "bullmq";

import { createBullMqConnection } from "../lib/expenses/ocr-queue";
import { DOCUMENT_DELIVERY_QUEUE_NAME, type DocumentDeliveryJobData } from "../lib/pdf/delivery";
import { processDocumentDelivery } from "../lib/pdf/delivery-job";
import { logBuildStamp } from "../lib/build-stamp";

loadEnv({ path: ".env.local" });
loadEnv();

const CONCURRENCY = 2;

export async function startDocumentDeliveryWorker(): Promise<Worker<DocumentDeliveryJobData>> {
  const worker = new Worker<DocumentDeliveryJobData>(
    DOCUMENT_DELIVERY_QUEUE_NAME,
    (job) => processDocumentDelivery(job.data, { finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts || 1) }),
    { connection: createBullMqConnection(), concurrency: CONCURRENCY }
  );

  worker.on("completed", (job) => console.log(`[document-delivery] completed ${job.data.record.type} ${job.data.record.number} (${job.id})`));
  worker.on("failed", (job, error) =>
    console.error(`[document-delivery] failed ${job?.data.record.type || "unknown"} ${job?.data.record.number || "unknown"} (${job?.id || "unknown"}, attempt ${job?.attemptsMade ?? "?"}): ${error.message}`)
  );
  worker.on("error", (error) => console.error("[document-delivery] worker error", error.message));

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`[document-delivery] ${signal} received, closing the worker`);
    await worker.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  console.log(`[document-delivery] worker started on queue ${DOCUMENT_DELIVERY_QUEUE_NAME} (concurrency ${CONCURRENCY})`);

  logBuildStamp("document-delivery"); // Client report 18 Dec 2026: which commit this worker runs
  return worker;
}

// Started only when run as a script (npm run worker:document-delivery), never when imported by a test.
if (typeof require !== "undefined" && require.main === module) {
  void startDocumentDeliveryWorker().catch((error) => {
    console.error("[document-delivery] worker boot failed", error);
    process.exit(1);
  });
}
