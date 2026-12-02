/**
 * M04-D7: how an extraction is started. TENDER_EXTRACTION_MODE=queue (default, production) enqueues a BullMQ job
 * for workers/tender-extraction-worker.ts, with a 5 s timeout so an unreachable Valkey fails fast instead of
 * hanging the request. TENDER_EXTRACTION_MODE=inline (tests and local runs without Valkey) runs the same job in
 * this process after the response, so the API still answers 202 immediately.
 */
import { setTenderStatus } from "@/db/repository/tender";
import { tenderErrorKey } from "@/lib/tenders/errors";
import { processTenderExtraction } from "@/lib/tenders/process";
import { enqueueTenderExtractionJob, type TenderExtractionJobData } from "@/lib/tenders/queue";

export const ENQUEUE_TIMEOUT_MS = 5_000;

export function tenderExtractionMode(): "inline" | "queue" {
  return process.env.TENDER_EXTRACTION_MODE === "inline" ? "inline" : "queue";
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

/** Starts the extraction; returns false when the job could not be queued (the tender is then "failed", retryable). */
export async function scheduleTenderExtraction(data: TenderExtractionJobData): Promise<boolean> {
  if (tenderExtractionMode() === "inline") {
    setImmediate(() => {
      processTenderExtraction({ companyId: data.companyId, tenderId: data.tenderId }).catch((error) => {
        console.error("[tender-extraction:inline]", data.tenderId, error);
      });
    });
    return true;
  }

  try {
    await withTimeout(enqueueTenderExtractionJob(data), ENQUEUE_TIMEOUT_MS);
    return true;
  } catch (error) {
    console.error("[tender-extraction:enqueue]", data.tenderId, error);
    await setTenderStatus({
      companyId: data.companyId,
      id: data.tenderId,
      status: "failed",
      fromStatuses: ["queued"],
      set: { "extraction.error": tenderErrorKey("queue_unavailable") },
    });
    return false;
  }
}
