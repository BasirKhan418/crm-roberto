/**
 * M04/B2: BullMQ queue of tender extractions (mirrors lib/expenses/ocr-queue.ts). Job id = tender id (dedupe);
 * a retry of a failed tender uses "<tenderId>-retry-<attempt>" because BullMQ keeps failed jobs (removeOnFail).
 */
import { Queue } from "bullmq";
import type IORedis from "ioredis";

import { createBullMqConnection } from "@/lib/expenses/ocr-queue";

export const TENDER_EXTRACTION_QUEUE_NAME = "tender-extraction";

export type TenderExtractionJobData = {
  companyId: string;
  tenderId: string;
  attempt: number;
};

let queueConnection: IORedis | null = null;
let tenderQueue: Queue<TenderExtractionJobData> | null = null;

export function getTenderExtractionQueue(): Queue<TenderExtractionJobData> {
  if (!tenderQueue) {
    queueConnection = queueConnection ?? createBullMqConnection();
    tenderQueue = new Queue<TenderExtractionJobData>(TENDER_EXTRACTION_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 10_000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    });
  }
  return tenderQueue;
}

export function tenderJobId(data: TenderExtractionJobData): string {
  return data.attempt > 0 ? `${data.tenderId}-retry-${data.attempt}` : data.tenderId;
}

export async function enqueueTenderExtractionJob(data: TenderExtractionJobData) {
  return getTenderExtractionQueue().add("extract-tender", data, { jobId: tenderJobId(data) });
}
