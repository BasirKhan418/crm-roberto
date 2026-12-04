/**
 * M10/B4 + M10-D5: the "company-export" BullMQ queue (pattern of lib/expenses/ocr-queue.ts and lib/media/queue.ts),
 * consumed by workers/company-export-worker.ts (npm run worker:company-export).
 *
 * scheduleCompanyExport() enqueues the job when the queue is reachable (VALKEY_URL set AND a PING answers within
 * 2 s; the probe result is cached 60 s). Otherwise — no VALKEY_URL (integration tests), nothing listening (the
 * Playwright test server), an enqueue error/timeout, or COMPANY_EXPORT_MODE=inline — the SAME job body
 * (runCompanyExport) runs in this process right after the response (setImmediate), so the export still reaches
 * "ready". Nothing connects at import time.
 */
import { Queue } from "bullmq";
import IORedis from "ioredis";

import { createBullMqConnection } from "@/lib/expenses/ocr-queue";
import { runCompanyExport } from "@/lib/exports/company-export";

export const COMPANY_EXPORT_QUEUE_NAME = "company-export";
export const COMPANY_EXPORT_JOB = "build-company-export";
const ENQUEUE_TIMEOUT_MS = 5_000;
const PROBE_TIMEOUT_MS = 2_000;
const PROBE_CACHE_MS = 60_000;

export type CompanyExportJobData = { exportId: string; companyId: string };

let queueConnection: IORedis | null = null;
let companyExportQueue: Queue<CompanyExportJobData> | null = null;
let probeCache: { ok: boolean; until: number } | null = null;
const inlineJobs = new Set<Promise<unknown>>();

export function getCompanyExportQueue(): Queue<CompanyExportJobData> {
  if (!companyExportQueue) {
    queueConnection = queueConnection ?? createBullMqConnection();
    companyExportQueue = new Queue<CompanyExportJobData>(COMPANY_EXPORT_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        // The job body marks the export failed itself; a new export is one click away (no automatic retry of a heavy job).
        attempts: 1,
        removeOnComplete: { age: 60 * 60 * 24, count: 1_000 },
        removeOnFail: { age: 60 * 60 * 24 * 7, count: 1_000 },
      },
    });
  }
  return companyExportQueue;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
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

/** True when VALKEY_URL is set and answers a PING (cached 60 s). */
export async function isCompanyExportQueueReachable(): Promise<boolean> {
  const url = process.env.VALKEY_URL?.trim();
  if (!url || process.env.COMPANY_EXPORT_MODE === "inline") return false;
  if (probeCache && probeCache.until > Date.now()) return probeCache.ok;
  const client = new IORedis(url, {
    lazyConnect: true,
    connectTimeout: PROBE_TIMEOUT_MS,
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  client.on("error", () => undefined);
  let ok = false;
  try {
    await withTimeout(client.connect().then(() => client.ping()), PROBE_TIMEOUT_MS);
    ok = true;
  } catch {
    ok = false;
  } finally {
    client.disconnect();
  }
  probeCache = { ok, until: Date.now() + PROBE_CACHE_MS };
  return ok;
}

function runInline(data: CompanyExportJobData): "inline" {
  const job: Promise<unknown> = new Promise<void>((resolve) => setImmediate(resolve))
    .then(() => runCompanyExport(data))
    .catch((error) => console.error("[company-export:inline]", data.exportId, error))
    .finally(() => inlineJobs.delete(job));
  inlineJobs.add(job);
  return "inline";
}

/** Starts the export job: "queue" when enqueued for the worker, "inline" when it runs in this process (M10-D5). */
export async function scheduleCompanyExport(data: CompanyExportJobData): Promise<"queue" | "inline"> {
  if (!(await isCompanyExportQueueReachable())) return runInline(data);
  try {
    await withTimeout(getCompanyExportQueue().add(COMPANY_EXPORT_JOB, data, { jobId: `company-export-${data.exportId}` }), ENQUEUE_TIMEOUT_MS);
    return "queue";
  } catch (error) {
    console.error("[company-export:enqueue] falling back to in-process", data.exportId, error);
    return runInline(data);
  }
}

/** Tests: resolves once every in-process export started so far has settled. */
export async function settleInlineCompanyExports(): Promise<void> {
  while (inlineJobs.size > 0) await Promise.allSettled([...inlineJobs]);
}
