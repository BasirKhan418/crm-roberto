/**
 * M04/B4: tender extraction worker (pattern of workers/expense-draft-ocr-worker.ts). Consumes the
 * "tender-extraction" queue (lib/tenders/queue.ts); each job runs lib/tenders/process.ts, which loads the tender by
 * {_id, companyId}, never modifies the original file, and stores rows / status / a user-safe error.
 * Run: npm run worker:tenders (needs VALKEY_URL, MONGO_URI, storage and, for the AI step, OPENAI_API_KEY).
 */
import { config as loadEnv } from "dotenv";

import { Worker } from "bullmq";

import { createBullMqConnection } from "../lib/expenses/ocr-queue";
import { processTenderExtraction } from "../lib/tenders/process";
import { TENDER_EXTRACTION_QUEUE_NAME, type TenderExtractionJobData } from "../lib/tenders/queue";
import { logBuildStamp } from "../lib/build-stamp";

loadEnv({ path: ".env.local" });
loadEnv();

const CONCURRENCY = 2;

async function main() {
  const worker = new Worker<TenderExtractionJobData>(
    TENDER_EXTRACTION_QUEUE_NAME,
    async (job) => {
      const result = await processTenderExtraction({
        companyId: job.data.companyId,
        tenderId: job.data.tenderId,
        onProgress: (percent) => job.updateProgress(percent),
      });
      console.log(`[tender-extraction] ${job.id} → ${result.status} in ${result.durationMs} ms (${result.rowCount} rows)`);
      return result;
    },
    { connection: createBullMqConnection(), concurrency: CONCURRENCY }
  );

  worker.on("failed", (job, error) => {
    console.error(`[tender-extraction] failed ${job?.id || "unknown"}: ${error.message}`);
  });

  const shutdown = async () => {
    await worker.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  console.log(`[tender-extraction] worker started on queue ${TENDER_EXTRACTION_QUEUE_NAME} (concurrency ${CONCURRENCY})`);
  logBuildStamp("tender-extraction"); // Client report 18 Dec 2026: which commit this worker runs
}

void main().catch((error) => {
  console.error("[tender-extraction] worker boot failed", error);
  process.exit(1);
});
