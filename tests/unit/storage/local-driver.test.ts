import { promises as fs } from "fs";
import os from "os";
import path from "path";
import type { Readable } from "stream";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import {
  createLocalStorageDriver,
  getStorageDriver,
  verifyLocalStorageSignature,
} from "@/lib/storage/driver";
import * as storageRoute from "@/app/api/%5F%5Ftest__/storage/[...key]/route";

async function readStream(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

let tmpDir = "";

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "roby-storage-"));
  process.env.LOCAL_STORAGE_DIR = tmpDir;
  process.env.STORAGE_DRIVER = "local";
});

afterAll(async () => {
  delete process.env.LOCAL_STORAGE_DIR;
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("local storage driver", () => {
  const key = "companies/abc/expenses/123-reçu été.txt";

  it("is selected when STORAGE_DRIVER=local", () => {
    expect(getStorageDriver().name).toBe("local");
  });

  it("put → get → delete roundtrip", async () => {
    const driver = createLocalStorageDriver();
    await driver.putObject({ key, body: "contenu du fichier", contentType: "text/plain" });
    expect(await readStream(await driver.getObjectStream(key))).toBe("contenu du fichier");
    await driver.deleteObject(key);
    await expect(driver.getObjectStream(key)).rejects.toThrow();
  });

  it.each(["../escape.txt", "/abs/path.txt", "a/../../b", "a//b", ""])("rejects unsafe key %j", async (badKey) => {
    await expect(createLocalStorageDriver().putObject({ key: badKey, body: "x" })).rejects.toThrow("Invalid storage key");
  });

  it("presigned URLs expire and are bound to method and key", async () => {
    const url = new URL(await createLocalStorageDriver().presignGet({ key, expiresIn: 300 }));
    const expires = url.searchParams.get("expires");
    const sig = url.searchParams.get("sig");
    const now = Math.floor(Date.now() / 1000);
    expect(Number(expires) - now).toBeLessThanOrEqual(300);
    expect(verifyLocalStorageSignature({ method: "GET", key, expires, signature: sig })).toBe(true);
    expect(verifyLocalStorageSignature({ method: "PUT", key, expires, signature: sig })).toBe(false);
    expect(verifyLocalStorageSignature({ method: "GET", key: `${key}x`, expires, signature: sig })).toBe(false);
    expect(verifyLocalStorageSignature({ method: "GET", key, expires, signature: sig, nowSeconds: now + 301 })).toBe(false);
  });

  it("test storage route serves a presigned PUT then GET", async () => {
    const env = process.env as Record<string, string | undefined>;
    env.NODE_ENV = "test";
    const driver = createLocalStorageDriver();
    const segments = key.split("/").map(encodeURIComponent);
    const context = { params: Promise.resolve({ key: segments }) };

    const putUrl = await driver.presignPut({ key, contentType: "text/plain" });
    const putResponse = await storageRoute.PUT(new NextRequest(putUrl, { method: "PUT", body: "via route" }), context);
    expect(putResponse.status).toBe(200);

    const getUrl = await driver.presignGet({ key });
    const getResponse = await storageRoute.GET(new NextRequest(getUrl), context);
    expect(getResponse.status).toBe(200);
    expect(await getResponse.text()).toBe("via route");

    const tampered = new URL(getUrl);
    tampered.searchParams.set("sig", "00".repeat(32));
    expect((await storageRoute.GET(new NextRequest(tampered), context)).status).toBe(403);
  });
});
