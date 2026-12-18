/**
 * M10/B4: company-export worker (pattern of workers/project-media-worker.ts).
 * Consumes the "company-export" BullMQ queue (lib/exports/company-export-queue.ts): each job builds one Super Admin
 * per-company export ZIP (lib/exports/company-export.ts runCompanyExport: queued → running → ready | failed).
 * Run: npm run worker:company-export (needs VALKEY_URL, MONGO_URI and the storage settings). Without VALKEY_URL it logs
 * "boot failed … VALKEY_URL is not configured" and exits with code 1; the API then runs exports in-process (M10-D5).
 * SIGTERM / SIGINT close the worker cleanly. Concurrency 1: an export reads every collection of a company.
 */
import { config as loadEnv } from "dotenv";

import { Worker } from "bullmq";

import { createBullMqConnection } from "../lib/expenses/ocr-queue";
import { runCompanyExport } from "../lib/exports/company-export";
import { COMPANY_EXPORT_QUEUE_NAME, type CompanyExportJobData } from "../lib/exports/company-export-queue";
import { logBuildStamp } from "../lib/build-stamp";

loadEnv({ path: ".env.local" });
loadEnv();

const CONCURRENCY = 1;

export async function startCompanyExportWorker(): Promise<Worker<CompanyExportJobData>> {
  const worker = new Worker<CompanyExportJobData>(
    COMPANY_EXPORT_QUEUE_NAME,
    async (job) => {
      const outcome = await runCompanyExport({ exportId: job.data.exportId, companyId: job.data.companyId });
      // runCompanyExport already stored "failed"; failing the job keeps BullMQ's own record accurate.
      if (outcome === "failed") throw new Error(`company export ${job.data.exportId} failed`);
      return outcome;
    },
    { connection: createBullMqConnection(), concurrency: CONCURRENCY }
  );

  worker.on("completed", (job, outcome) => console.log(`[company-export] ${job.id} ${String(outcome)}`));
  worker.on("failed", (job, error) => console.error(`[company-export] failed ${job?.id || "unknown"}: ${error.message}`));
  worker.on("error", (error) => console.error("[company-export] worker error", error.message));

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`[company-export] ${signal} received, closing the worker`);
    await worker.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  console.log(`[company-export] worker started on queue ${COMPANY_EXPORT_QUEUE_NAME} (concurrency ${CONCURRENCY})`);

  logBuildStamp("company-export"); // Client report 18 Dec 2026: which commit this worker runs
  return worker;
}

// Started only when run as a script (npm run worker:company-export), never when imported by a test.
if (typeof require !== "undefined" && require.main === module) {
  void startCompanyExportWorker().catch((error) => {
    console.error("[company-export] worker boot failed", error);
    process.exit(1);
  });
}
