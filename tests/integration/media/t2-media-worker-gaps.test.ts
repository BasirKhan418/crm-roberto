/**
 * M06/T2 "media worker", gaps of media-upload.test.ts (B5), through the real presign + finalise routes and the inline
 * worker (MEDIA_PROCESSING_MODE=inline):
 * - keepGps ON: the position is stored, yet display.jpg AND thumb.jpg of a GPS JPEG and of an iPhone HEIC carry no
 *   EXIF / GPS at all; the HEIC thumb is ≤ 400 px;
 * - PNG and WebP inputs become JPEG derivatives; a portrait 1000 × 3000 PNG → display 683 × 2048, thumb 133 × 400;
 *   a 300 × 200 WebP is never enlarged (display and thumb 300 × 200);
 * - the original is byte-identical after processing AND after a manager reprocess; the derivatives stay in the
 *   original's folder.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CompanySettings from "@/db/models/CompanySettings";
import ProjectMedia from "@/db/models/ProjectMedia";
import { settleInlineMediaJobs } from "@/lib/media/schedule";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser } from "../custom-fields/helpers";
import { fixture, seedMediaWorld, type MediaWorld, type StoredMedia } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createRoute } from "@/app/api/projects/[id]/media/route";
import { POST as presignRoute } from "@/app/api/projects/[id]/media/presign/route";
import { POST as reprocessRoute } from "@/app/api/projects/[id]/media/[mediaId]/reprocess/route";

let W: MediaWorld;
let storageDir = "";
const savedDir = process.env.LOCAL_STORAGE_DIR;
const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");

async function readStored(key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await getStorageDriver().getObjectStream(key)) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

async function upload(file: { name: string; type: string; body: Buffer }) {
  const presigned = await presignRoute(request(`http://localhost/api/projects/${W.project}/media/presign`, "POST", { fileName: file.name, mimeType: file.type, sizeBytes: file.body.length, kind: "photo" }), params(W.project));
  expect(presigned.status, JSON.stringify(await presigned.clone().json())).toBe(200);
  const signed = (await presigned.json()).item as { storageKey: string; mediaDraftToken: string };
  await getStorageDriver().putObject({ key: signed.storageKey, body: file.body, contentType: file.type });
  const created = await createRoute(request(`http://localhost/api/projects/${W.project}/media`, "POST", { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken }), params(W.project));
  expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
  const id = (await created.json()).item._id as string;
  await settleInlineMediaJobs();
  const stored = (await ProjectMedia.findById(id).lean<StoredMedia>())!;
  expect(stored.processingStatus, stored.processingError ?? "").toBe("ready");
  return { id, key: signed.storageKey, stored };
}

async function metaOf(key: string) {
  const sharp = (await import("sharp")).default;
  const body = await readStored(key);
  const meta = await sharp(body).metadata();
  const exifr = (await import("exifr")).default;
  const exif = await exifr.parse(body, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false });
  return { format: meta.format, width: meta.width, height: meta.height, exif: meta.exif, parsed: exif };
}

async function image(width: number, height: number, format: "png" | "webp"): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  const base = sharp({ create: { width, height, channels: 3, background: { r: 180, g: 90, b: 40 } } });
  return format === "png" ? base.png().toBuffer() : base.webp().toBuffer();
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-t2-worker-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (savedDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = savedDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  W = await seedMediaWorld("Worker");
  session.user = W.manager;
});

afterEach(async () => {
  await settleInlineMediaJobs();
});

describe("derivatives never carry EXIF / GPS, even when the company keeps GPS", () => {
  it.each([
    ["GPS JPEG", "gps.jpg", "image/jpeg", "sample-gps.jpg" as const, { display: [2048, 1103], thumb: [400, 215] }],
    ["iPhone HEIC", "IMG_0042.HEIC", "image/heic", "sample.heic" as const, { display: [2048, 1103], thumb: [400, 215] }],
  ])("%s with keepGps ON: position stored, display + thumb without metadata", async (_label, name, type, file, sizes) => {
    await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "media.keepGps": true, "media.maxUploadMb": 25 } }, { upsert: true });
    const body = fixture(file);
    const { key, stored } = await upload({ name, type, body });
    expect(stored.location).toMatchObject({ lat: 49.6116, lng: 6.1319 });
    for (const [variant, storageKey, size] of [
      ["display", stored.display.storageKey!, sizes.display],
      ["thumb", stored.thumbnail.storageKey!, sizes.thumb],
    ] as const) {
      const meta = await metaOf(storageKey);
      expect([meta.format, meta.width, meta.height], variant).toEqual(["jpeg", ...size]);
      expect(Math.max(meta.width!, meta.height!), variant).toBeLessThanOrEqual(variant === "thumb" ? 400 : 2048);
      expect(meta.exif, variant).toBeUndefined();
      expect(meta.parsed, variant).toBeUndefined();
    }
    expect(sha(await readStored(key))).toBe(sha(body));
  });
});

describe("other input formats and sizes", () => {
  it("a portrait 1000 × 3000 PNG → JPEG display 683 × 2048 and thumb 133 × 400; the PNG original is untouched", async () => {
    const body = await image(1000, 3000, "png");
    const { key, stored } = await upload({ name: "plan.png", type: "image/png", body });
    expect(stored.original).toMatchObject({ width: 1000, height: 3000, mimeType: "image/png" });
    expect(key).toMatch(/\/original\.png$/);
    expect(await metaOf(stored.display.storageKey!)).toMatchObject({ format: "jpeg", width: 683, height: 2048 });
    expect(await metaOf(stored.thumbnail.storageKey!)).toMatchObject({ format: "jpeg", width: 133, height: 400 });
    expect(stored.thumbnail).toMatchObject({ width: 133, height: 400 });
    expect(sha(await readStored(key))).toBe(sha(body));
  });

  it("a small 300 × 200 WebP is never enlarged (display and thumb 300 × 200, JPEG)", async () => {
    const body = await image(300, 200, "webp");
    const { stored } = await upload({ name: "detail.webp", type: "image/webp", body });
    expect(await metaOf(stored.display.storageKey!)).toMatchObject({ format: "jpeg", width: 300, height: 200 });
    expect(await metaOf(stored.thumbnail.storageKey!)).toMatchObject({ format: "jpeg", width: 300, height: 200 });
  });
});

describe("reprocess", () => {
  it("a manager reprocess of a failed item renders again; the original stays byte-identical; derivatives stay in its folder", async () => {
    const body = fixture("sample-gps.jpg");
    const { id, key, stored } = await upload({ name: "gps.jpg", type: "image/jpeg", body });
    const folder = key.slice(0, key.lastIndexOf("/") + 1);
    expect(stored.display.storageKey!.startsWith(folder)).toBe(true);
    expect(stored.thumbnail.storageKey!.startsWith(folder)).toBe(true);
    await ProjectMedia.updateOne({ _id: id }, { $set: { processingStatus: "failed", processingError: "__i18n__:projectMedia.processingFailed" } });

    const response = await reprocessRoute(request(`http://localhost/api/projects/${W.project}/media/${id}/reprocess`, "POST"), { params: Promise.resolve({ id: W.project, mediaId: id }) });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(202);
    await settleInlineMediaJobs();
    const after = (await ProjectMedia.findById(id).lean<StoredMedia>())!;
    expect(after).toMatchObject({ processingStatus: "ready", processingError: null });
    expect(after.original.storageKey).toBe(key);
    expect(after.display.storageKey).toBe(stored.display.storageKey);
    expect(sha(await readStored(key))).toBe(sha(body));
    expect(await metaOf(after.thumbnail.storageKey!)).toMatchObject({ format: "jpeg", width: 400, height: 215, exif: undefined });
  });
});
