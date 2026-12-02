/**
 * M06/T1: lib/chat/storage.ts I/O helpers on the local storage driver (temporary folder): measureStoredObject reads
 * the real size (missing → "missing", 0 bytes → "empty", one byte over the limit → "too_large", exactly the limit →
 * ok) and readStoredObject returns the bytes or refuses an object above its cap. The client's declared size is never
 * used. Also lib/media/http.ts quotaResponseOrThrow: a QuotaExceededError becomes the 402 body, anything else is
 * rethrown (never swallowed into a 402).
 */
import { promises as fs } from "fs";
import os from "os";
import path from "path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildChatAttachmentKey, measureStoredObject, readStoredObject } from "@/lib/chat/storage";
import { quotaResponseOrThrow } from "@/lib/media/http";
import { getStorageDriver } from "@/lib/storage/driver";
import { QuotaExceededError } from "@/lib/usage/quotas";

const COMPANY = "65a00000000000000000000a";
const THREAD = "65c00000000000000000000c";
const saved = process.env.LOCAL_STORAGE_DIR;
let dir = "";

const key = (name: string) => buildChatAttachmentKey({ companyId: COMPANY, threadId: THREAD, fileName: name });

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "roby-t1-chat-"));
  process.env.LOCAL_STORAGE_DIR = dir;
});

afterAll(async () => {
  if (saved === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = saved;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("measureStoredObject", () => {
  it("missing object → missing", async () => {
    expect(await measureStoredObject(key("nothing.pdf"), 100)).toEqual({ ok: false, reason: "missing" });
  });

  it("an empty object → empty", async () => {
    const empty = key("empty.pdf");
    await getStorageDriver().putObject({ key: empty, body: Buffer.alloc(0) });
    expect(await measureStoredObject(empty, 100)).toEqual({ ok: false, reason: "empty" });
  });

  it("exactly the limit passes with the real size; one byte more is too_large", async () => {
    const exact = key("exact.bin");
    await getStorageDriver().putObject({ key: exact, body: Buffer.alloc(70_000, 1) });
    expect(await measureStoredObject(exact, 70_000)).toEqual({ ok: true, sizeBytes: 70_000 });
    expect(await measureStoredObject(exact, 69_999)).toEqual({ ok: false, reason: "too_large" });
  });

  it("an invalid key is reported as missing (the driver refuses it)", async () => {
    expect(await measureStoredObject("../../etc/passwd", 100)).toEqual({ ok: false, reason: "missing" });
  });
});

describe("readStoredObject", () => {
  it("returns the stored bytes", async () => {
    const voice = key("voice.webm");
    const body = Buffer.from(Array.from({ length: 5000 }, (_, index) => index % 251));
    await getStorageDriver().putObject({ key: voice, body });
    expect((await readStoredObject(voice, 5000)).equals(body)).toBe(true);
  });

  it("refuses an object above the cap and a missing object", async () => {
    const big = key("big.webm");
    await getStorageDriver().putObject({ key: big, body: Buffer.alloc(100_000, 2) });
    await expect(readStoredObject(big, 99_999)).rejects.toThrow("Stored object too large");
    await expect(readStoredObject(key("missing.webm"), 10)).rejects.toThrow();
  });
});

describe("quotaResponseOrThrow", () => {
  it("QuotaExceededError → 402 with metric / quota / used", async () => {
    const response = quotaResponseOrThrow(new QuotaExceededError({ metric: "storageBytes", quota: 100, used: 90 }));
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({ success: false, message: "__i18n__:usage.quotaExceeded", metric: "storageBytes", quota: 100, used: 90 });
  });

  it("any other error is rethrown unchanged", () => {
    const error = new Error("database down");
    expect(() => quotaResponseOrThrow(error)).toThrow(error);
    expect(() => quotaResponseOrThrow("text")).toThrow();
  });
});
