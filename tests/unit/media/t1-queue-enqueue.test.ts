/**
 * M06/T1: queue mode of the project-media and transcription jobs without Valkey (BullMQ and the models mocked):
 * the queue is created lazily ONCE (one connection, retry policy of the processor: 3 attempts / exponential 5 s for
 * media, 1 attempt for transcription), jobs are added under their deduplicating ids, and an enqueue failure marks the
 * item failed (media: only while still pending, company-scoped, i18n error key; transcript: only while pending) and
 * answers false instead of throwing. The inline mode and the real failure without Valkey are covered by
 * tests/integration/media/media-upload.test.ts and tests/integration/chat/transcription.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queues: [] as Array<{ name: string; options: Record<string, unknown>; add: ReturnType<typeof vi.fn> }>,
  addImpl: { current: (async () => ({ id: "job" })) as (...args: unknown[]) => Promise<unknown> },
  connections: 0,
  mediaUpdate: vi.fn(async () => ({ modifiedCount: 1 })),
  messageUpdate: vi.fn(async () => ({ modifiedCount: 1 })),
}));

vi.mock("bullmq", () => ({
  Queue: class {
    add: ReturnType<typeof vi.fn>;
    constructor(name: string, options: Record<string, unknown>) {
      this.add = vi.fn((...args: unknown[]) => mocks.addImpl.current(...args));
      mocks.queues.push({ name, options, add: this.add });
    }
  },
}));
vi.mock("@/lib/expenses/ocr-queue", () => ({
  createBullMqConnection: () => {
    mocks.connections += 1;
    return { fake: true };
  },
}));
vi.mock("@/db/models/ProjectMedia", () => ({ default: { updateOne: mocks.mediaUpdate } }));
vi.mock("@/db/models/ProjectMessage", () => ({ default: { updateOne: mocks.messageUpdate } }));

import { enqueueTranscription, getTranscriptionQueue, TRANSCRIPTION_JOB_NAME } from "@/lib/chat/transcription-job";
import { enqueueMediaProcessJob, getProjectMediaQueue, MEDIA_PROCESS_JOB } from "@/lib/media/queue";
import { scheduleMediaProcessing } from "@/lib/media/schedule";

const COMPANY = "65a00000000000000000000a";
const MEDIA = "65d00000000000000000000d";
const MESSAGE = "65e00000000000000000000e";
const savedMode = process.env.MEDIA_PROCESSING_MODE;

beforeEach(() => {
  process.env.MEDIA_PROCESSING_MODE = "queue";
  mocks.addImpl.current = async () => ({ id: "job" });
  mocks.mediaUpdate.mockClear();
  mocks.messageUpdate.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedMode === undefined) delete process.env.MEDIA_PROCESSING_MODE;
  else process.env.MEDIA_PROCESSING_MODE = savedMode;
});

describe("project-media queue", () => {
  it("is created once, lazily, with the retry policy; jobs carry their dedup id", async () => {
    const queue = getProjectMediaQueue();
    expect(getProjectMediaQueue()).toBe(queue);
    const created = mocks.queues.filter((entry) => entry.name === "project-media");
    expect(created).toHaveLength(1);
    expect(created[0].options).toMatchObject({ connection: { fake: true }, defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 5000 } } });
    await enqueueMediaProcessJob({ companyId: COMPANY, mediaId: MEDIA, attempt: 0 });
    await enqueueMediaProcessJob({ companyId: COMPANY, mediaId: MEDIA, attempt: 2 });
    expect(created[0].add.mock.calls).toEqual([
      [MEDIA_PROCESS_JOB, { companyId: COMPANY, mediaId: MEDIA, attempt: 0 }, { jobId: `media-process-${MEDIA}` }],
      [MEDIA_PROCESS_JOB, { companyId: COMPANY, mediaId: MEDIA, attempt: 2 }, { jobId: `media-process-${MEDIA}-retry-2` }],
    ]);
  });

  it("scheduleMediaProcessing (queue mode): true when queued, nothing written", async () => {
    expect(await scheduleMediaProcessing({ companyId: COMPANY, mediaId: MEDIA, attempt: 0 })).toBe(true);
    expect(mocks.mediaUpdate).not.toHaveBeenCalled();
  });

  it("an enqueue failure marks the PENDING item of THIS company failed with the queueUnavailable key, answers false", async () => {
    mocks.addImpl.current = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(await scheduleMediaProcessing({ companyId: COMPANY, mediaId: MEDIA, attempt: 1 })).toBe(false);
    expect(mocks.mediaUpdate).toHaveBeenCalledTimes(1);
    const [filter, update] = mocks.mediaUpdate.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(String(filter._id)).toBe(MEDIA);
    expect(String(filter.companyId)).toBe(COMPANY);
    expect(filter.processingStatus).toBe("pending");
    expect(update).toEqual({ $set: { processingStatus: "failed", processingError: "__i18n__:projectMedia.queueUnavailable" } });
  });
});

describe("transcription queue", () => {
  it("is created once with a single attempt; the job id is per message", async () => {
    const queue = getTranscriptionQueue();
    expect(getTranscriptionQueue()).toBe(queue);
    const created = mocks.queues.filter((entry) => entry.name !== "project-media");
    expect(created).toHaveLength(1);
    expect(created[0].options).toMatchObject({ defaultJobOptions: { attempts: 1 } });
    expect(await enqueueTranscription({ companyId: COMPANY, messageId: MESSAGE })).toBe(true);
    expect(created[0].add).toHaveBeenLastCalledWith(TRANSCRIPTION_JOB_NAME, { companyId: COMPANY, messageId: MESSAGE }, { jobId: `transcribe-${MESSAGE}` });
    expect(mocks.messageUpdate).not.toHaveBeenCalled();
  });

  it("an enqueue failure marks the pending transcript failed (text and language cleared) and answers false", async () => {
    mocks.addImpl.current = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(await enqueueTranscription({ companyId: COMPANY, messageId: MESSAGE })).toBe(false);
    const [filter, update] = mocks.messageUpdate.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect([String(filter._id), String(filter.companyId), filter["transcript.status"]]).toEqual([MESSAGE, COMPANY, "pending"]);
    expect(update).toEqual({ $set: { "transcript.status": "failed", "transcript.text": null, "transcript.language": null } });
  });

  it("a failing status write after an enqueue failure is swallowed (still false, never throws)", async () => {
    mocks.addImpl.current = async () => {
      throw new Error("ECONNREFUSED");
    };
    mocks.messageUpdate.mockRejectedValueOnce(new Error("db down"));
    expect(await enqueueTranscription({ companyId: COMPANY, messageId: MESSAGE })).toBe(false);
  });
});

it("only one Valkey connection per queue module, created on first use", () => {
  expect(mocks.connections).toBe(2);
});
