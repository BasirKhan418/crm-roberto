/**
 * M04/T1: how a tender extraction starts (M04-D7). Queue mode enqueues one BullMQ job per tender (job id = tender id,
 * "<id>-retry-<n>" for retries) with a 5 s timeout; an unreachable queue marks the tender failed with the retryable
 * user-safe key "queue_unavailable". Inline mode (tests, local runs) runs the job in-process after the response.
 * BullMQ, the repository and the processor are mocked: no Valkey and no database.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  queueCtor: vi.fn(),
  connection: vi.fn(() => ({ connection: true })),
  setTenderStatus: vi.fn(async () => null),
  processTenderExtraction: vi.fn(async () => undefined),
}));

vi.mock("bullmq", () => ({
  Queue: class {
    constructor(name: string, options: unknown) {
      mocks.queueCtor(name, options);
    }
    add(...args: unknown[]) {
      return mocks.add(...args);
    }
  },
}));
vi.mock("@/lib/expenses/ocr-queue", () => ({ createBullMqConnection: mocks.connection }));
vi.mock("@/db/repository/tender", () => ({ setTenderStatus: mocks.setTenderStatus }));
vi.mock("@/lib/tenders/process", () => ({ processTenderExtraction: mocks.processTenderExtraction }));

import { createI18nKey } from "@/lib/i18n/messages";
import { enqueueTenderExtractionJob, getTenderExtractionQueue, TENDER_EXTRACTION_QUEUE_NAME, tenderJobId } from "@/lib/tenders/queue";
import { ENQUEUE_TIMEOUT_MS, scheduleTenderExtraction, tenderExtractionMode } from "@/lib/tenders/schedule";

const job = { companyId: "c1", tenderId: "t1", attempt: 0 };
const originalMode = process.env.TENDER_EXTRACTION_MODE;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalMode === undefined) delete process.env.TENDER_EXTRACTION_MODE;
  else process.env.TENDER_EXTRACTION_MODE = originalMode;
});

describe("tender extraction queue", () => {
  it("creates one queue with 2 attempts and exponential backoff, reused by later calls", () => {
    const first = getTenderExtractionQueue();
    expect(getTenderExtractionQueue()).toBe(first);
    expect(mocks.queueCtor).toHaveBeenCalledTimes(1);
    expect(mocks.queueCtor).toHaveBeenCalledWith(
      TENDER_EXTRACTION_QUEUE_NAME,
      expect.objectContaining({
        defaultJobOptions: expect.objectContaining({ attempts: 2, backoff: { type: "exponential", delay: 10_000 } }),
      })
    );
  });

  it.each([
    [0, "t1"],
    [2, "t1-retry-2"],
  ])("attempt %d uses job id %s (dedupe per tender, new id per retry)", async (attempt, jobId) => {
    mocks.add.mockResolvedValueOnce({ id: jobId });
    expect(tenderJobId({ ...job, attempt })).toBe(jobId);
    await enqueueTenderExtractionJob({ ...job, attempt });
    expect(mocks.add).toHaveBeenCalledWith("extract-tender", { ...job, attempt }, { jobId });
  });
});

describe("scheduleTenderExtraction", () => {
  it("defaults to queue mode; only TENDER_EXTRACTION_MODE=inline switches", () => {
    delete process.env.TENDER_EXTRACTION_MODE;
    expect(tenderExtractionMode()).toBe("queue");
    process.env.TENDER_EXTRACTION_MODE = "INLINE";
    expect(tenderExtractionMode()).toBe("queue");
    process.env.TENDER_EXTRACTION_MODE = "inline";
    expect(tenderExtractionMode()).toBe("inline");
  });

  it("queue mode: returns true once the job is queued and leaves the tender status alone", async () => {
    process.env.TENDER_EXTRACTION_MODE = "queue";
    mocks.add.mockResolvedValueOnce({ id: "t1" });
    await expect(scheduleTenderExtraction(job)).resolves.toBe(true);
    expect(mocks.setTenderStatus).not.toHaveBeenCalled();
    expect(mocks.processTenderExtraction).not.toHaveBeenCalled();
  });

  it("queue mode: an enqueue error marks the queued tender failed with queue_unavailable", async () => {
    process.env.TENDER_EXTRACTION_MODE = "queue";
    mocks.add.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    await expect(scheduleTenderExtraction(job)).resolves.toBe(false);
    expect(mocks.setTenderStatus).toHaveBeenCalledWith({
      companyId: "c1",
      id: "t1",
      status: "failed",
      fromStatuses: ["queued"],
      set: { "extraction.error": createI18nKey("tenders.errors.queue_unavailable") },
    });
  });

  it("queue mode: an enqueue that hangs fails after 5 s instead of blocking the request", async () => {
    process.env.TENDER_EXTRACTION_MODE = "queue";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mocks.add.mockReturnValueOnce(new Promise(() => undefined));
    const result = scheduleTenderExtraction(job);
    await vi.advanceTimersByTimeAsync(ENQUEUE_TIMEOUT_MS - 1);
    expect(mocks.setTenderStatus).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(false);
    expect(ENQUEUE_TIMEOUT_MS).toBe(5_000);
    expect(mocks.setTenderStatus).toHaveBeenCalledTimes(1);
  });

  it("inline mode: answers at once and runs the job after the response, logging (not throwing) a failure", async () => {
    process.env.TENDER_EXTRACTION_MODE = "inline";
    mocks.processTenderExtraction.mockRejectedValueOnce(new Error("boom"));
    await expect(scheduleTenderExtraction(job)).resolves.toBe(true);
    expect(mocks.processTenderExtraction).not.toHaveBeenCalled();
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocks.processTenderExtraction).toHaveBeenCalledWith({ companyId: "c1", tenderId: "t1" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(console.error).toHaveBeenCalledWith("[tender-extraction:inline]", "t1", expect.any(Error));
    expect(mocks.add).not.toHaveBeenCalled();
  });
});
