/**
 * M06/B5 (T1): queue contract of the project-media worker: queue / job names, retry policy (3 attempts, exponential
 * backoff), job ids without ":" (manual retries get their own id), last-attempt detection, processing mode switch,
 * and that nothing connects to Valkey at import time.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  isFinalAttempt,
  MEDIA_PROCESS_ATTEMPTS,
  MEDIA_PROCESS_BACKOFF_MS,
  MEDIA_PROCESS_JOB,
  mediaProcessJobId,
  PROJECT_MEDIA_QUEUE_NAME,
} from "@/lib/media/queue";
import { mediaProcessingMode } from "@/lib/media/schedule";

const originalMode = process.env.MEDIA_PROCESSING_MODE;
afterEach(() => {
  if (originalMode === undefined) delete process.env.MEDIA_PROCESSING_MODE;
  else process.env.MEDIA_PROCESSING_MODE = originalMode;
});

describe("project-media queue", () => {
  it("names and retry policy", () => {
    expect([PROJECT_MEDIA_QUEUE_NAME, MEDIA_PROCESS_JOB]).toEqual(["project-media", "media-process"]);
    expect([MEDIA_PROCESS_ATTEMPTS, MEDIA_PROCESS_BACKOFF_MS]).toEqual([3, 5_000]);
  });

  it("job ids: one per media, a distinct id per manual retry, never a colon", () => {
    expect(mediaProcessJobId({ companyId: "c", mediaId: "64b000000000000000000001", attempt: 0 })).toBe("media-process-64b000000000000000000001");
    expect(mediaProcessJobId({ companyId: "c", mediaId: "64b000000000000000000001", attempt: 1733130000000 })).toBe("media-process-64b000000000000000000001-retry-1733130000000");
    expect(mediaProcessJobId({ companyId: "c", mediaId: "x", attempt: 2 })).not.toContain(":");
  });

  it.each([
    [0, 3, false],
    [1, 3, false],
    [2, 3, true],
    [0, 1, true],
    [0, undefined, true],
  ])("attemptsMade %d of %s → final %s", (attemptsMade, attempts, final) => {
    expect(isFinalAttempt({ attemptsMade, opts: { attempts } })).toBe(final);
  });

  it("MEDIA_PROCESSING_MODE: queue by default, inline only when set to inline", () => {
    delete process.env.MEDIA_PROCESSING_MODE;
    expect(mediaProcessingMode()).toBe("queue");
    process.env.MEDIA_PROCESSING_MODE = "INLINE";
    expect(mediaProcessingMode()).toBe("queue");
    process.env.MEDIA_PROCESSING_MODE = "inline";
    expect(mediaProcessingMode()).toBe("inline");
  });
});
