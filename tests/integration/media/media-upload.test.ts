/**
 * M06/B5 (T2): project media upload + processing through the real route handlers (session mocked, inline processing):
 * presign (allow-list, kind/type, maxUploadMb, large video only with videoMessages, storage quota 402, field staff
 * project access), finalisation (key of THIS company + project, HMAC draft token, object exists, size + sha256 from
 * the stored bytes, attached once → 409 incl. a concurrent double finalisation, consumeQuota 402, comments), the
 * processor (JPEG with orientation, GPS JPEG, HEIC, EXIF date wins, GPS kept only with keepGps, EXIF stripped from the
 * derivatives, display ≤ 2048, thumb ≤ 400, ORIGINAL untouched, videos / PDFs without derivatives, failures with
 * retries, queue unavailable) and the manager retry.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import CompanyUsage from "@/db/models/CompanyUsage";
import ProjectMedia from "@/db/models/ProjectMedia";
import { buildProjectMediaKeys } from "@/lib/media/keys";
import { processProjectMedia } from "@/lib/media/process";
import { scheduleMediaProcessing, settleInlineMediaJobs } from "@/lib/media/schedule";
import { getStorageDriver } from "@/lib/storage/driver";
import { usagePeriod } from "@/lib/usage/quotas";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser } from "../custom-fields/helpers";
import { allStrings, fixture, makeWorkItem, seedMediaWorld, type MediaWorld, type StoredMedia } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[id]/media/route";
import { POST as presignRoute } from "@/app/api/projects/[id]/media/presign/route";
import { GET as getRoute } from "@/app/api/projects/[id]/media/[mediaId]/route";
import { POST as reprocessRoute } from "@/app/api/projects/[id]/media/[mediaId]/reprocess/route";

let W: MediaWorld;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const MB = 1024 * 1024;
const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");
const mediaParams = (id: string, mediaId: string) => ({ params: Promise.resolve({ id, mediaId }) });

type Presigned = { uploadUrl: string; storageKey: string; mediaDraftToken: string; expiresIn: number };

async function presign(projectId: string, body: Record<string, unknown>) {
  return presignRoute(request(`http://localhost/api/projects/${projectId}/media/presign`, "POST", body), params(projectId));
}

async function presignOk(projectId: string, body: Record<string, unknown>): Promise<Presigned> {
  const response = await presign(projectId, body);
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  return (await response.json()).item as Presigned;
}

async function create(projectId: string, body: Record<string, unknown>) {
  return createRoute(request(`http://localhost/api/projects/${projectId}/media`, "POST", body), params(projectId));
}

/** presign → store the bytes (what the browser PUT does) → finalise. */
async function upload(projectId: string, file: { name: string; type: string; body: Buffer; kind?: string }, extra: Record<string, unknown> = {}) {
  const kind = file.kind ?? (file.type.startsWith("image/") ? "photo" : file.type.startsWith("video/") ? "video" : "document");
  const signed = await presignOk(projectId, { fileName: file.name, mimeType: file.type, sizeBytes: file.body.length, kind });
  await getStorageDriver().putObject({ key: signed.storageKey, body: file.body, contentType: file.type });
  const response = await create(projectId, { kind, storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken, ...extra });
  return { response, signed };
}

async function uploadOk(projectId: string, file: { name: string; type: string; body: Buffer; kind?: string }, extra: Record<string, unknown> = {}) {
  const { response, signed } = await upload(projectId, file, extra);
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  const item = (await response.json()).item as Record<string, unknown> & { _id: string };
  await settleInlineMediaJobs();
  return { item, signed };
}

async function readStored(key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await getStorageDriver().getObjectStream(key)) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

async function storageUsed(companyId: mongoose.Types.ObjectId): Promise<number> {
  const row = await CompanyUsage.findOne({ companyId, period: usagePeriod() }).lean<{ storageBytes?: number } | null>();
  return row?.storageBytes ?? 0;
}

async function exifOf(buffer: Buffer): Promise<Record<string, unknown> | undefined> {
  const exifr = (await import("exifr")).default;
  return exifr.parse(buffer, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false });
}

async function setKeepGps(keepGps: boolean) {
  await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "media.keepGps": keepGps, "media.maxUploadMb": 25 } }, { upsert: true });
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-media-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  W = await seedMediaWorld();
  session.user = W.manager;
});

afterEach(async () => {
  vi.useRealTimers();
  await settleInlineMediaJobs();
});

describe("POST /api/projects/[id]/media/presign", () => {
  it("returns a presigned PUT, the original key of THIS company + project (extension from the MIME type) and a draft token", async () => {
    const item = await presignOk(W.project, { fileName: "Façade nord.JPEG", mimeType: "image/jpeg", sizeBytes: 1200, kind: "photo" });
    expect(Object.keys(item).sort()).toEqual(["expiresIn", "mediaDraftToken", "storageKey", "uploadUrl"]);
    expect(item.storageKey).toMatch(new RegExp(`^companies/${String(W.A.companyId)}/media/${W.project}/[0-9a-f-]{36}/original\\.jpg$`));
    expect(item.uploadUrl).toContain("/api/__test__/storage/");
    expect(item.expiresIn).toBeGreaterThan(0);
    expect(item.expiresIn).toBeLessThanOrEqual(300);
    const disguised = await presignOk(W.project, { fileName: "invoice.exe", mimeType: "application/pdf", sizeBytes: 10, kind: "document" });
    expect(disguised.storageKey).toMatch(/\/original\.pdf$/);
    const office = await presignOk(W.project, { fileName: "métré.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: 10, kind: "document" });
    expect(office.storageKey).toMatch(/\/original\.xlsx$/);
    const heic = await presignOk(W.project, { fileName: "IMG_0001.HEIC", mimeType: "image/heic", sizeBytes: 10, kind: "photo" });
    expect(heic.storageKey).toMatch(/\/original\.heic$/);
  });

  it("400 with the field: type not allowed, photo that is not an image, video that is not a video, comment kind, bad size", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ fileName: "x.exe", mimeType: "application/x-msdownload", sizeBytes: 10, kind: "document" }, "mimeType"],
      [{ fileName: "x.svg", mimeType: "image/svg+xml", sizeBytes: 10, kind: "photo" }, "mimeType"],
      [{ fileName: "x.pdf", mimeType: "application/pdf", sizeBytes: 10, kind: "photo" }, "mimeType"],
      [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "video" }, "mimeType"],
      [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "comment" }, "kind"],
      [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 0, kind: "photo" }, "sizeBytes"],
      [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 1.5, kind: "photo" }, "sizeBytes"],
      [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: "10", kind: "photo" }, "sizeBytes"],
      [{ fileName: "", mimeType: "image/jpeg", sizeBytes: 10, kind: "photo" }, "fileName"],
      [{ fileName: "x.jpg", mimeType: { $gt: "" }, sizeBytes: 10, kind: "photo" }, "mimeType"],
      [{ fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 25 * MB + 1, kind: "photo" }, "sizeBytes"],
    ];
    for (const [body, field] of cases) {
      const response = await presign(W.project, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await response.json()).fieldErrors, JSON.stringify(body)).toHaveProperty(field);
    }
  });

  it("follows CompanySettings.media.maxUploadMb; a video above it needs videoMessages (then ≤ 200 MB)", async () => {
    await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "media.maxUploadMb": 2 } }, { upsert: true });
    expect((await presign(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 2 * MB, kind: "photo" })).status).toBe(200);
    expect((await (await presign(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 2 * MB + 1, kind: "photo" })).json()).fieldErrors).toHaveProperty("sizeBytes");
    expect((await presign(W.project, { fileName: "v.mp4", mimeType: "video/mp4", sizeBytes: 2 * MB, kind: "video" })).status).toBe(200);
    const bigVideo = { fileName: "v.mov", mimeType: "video/quicktime", sizeBytes: 150 * MB, kind: "video" };
    const off = await presign(W.project, bigVideo);
    expect(off.status).toBe(400);
    expect((await off.json()).fieldErrors).toHaveProperty("sizeBytes");

    await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.videoMessages": true, "quotas.videoGbPerMonth": 1 } });
    expect((await presign(W.project, bigVideo)).status).toBe(200);
    const tooBig = await presign(W.project, { ...bigVideo, sizeBytes: 200 * MB + 1 });
    expect((await tooBig.json()).fieldErrors).toHaveProperty("sizeBytes");
    // The large-video option counts against videoBytes: 0 = off → 402.
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "quotas.videoGbPerMonth": 0 } });
    expect((await presign(W.project, bigVideo)).status).toBe(402);
  });

  it("402 when the storage quota would be exceeded (nothing presigned)", async () => {
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "quotas.storageGb": 0.000001 } }); // 1073 bytes
    expect((await presign(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 1000, kind: "photo" })).status).toBe(200);
    const response = await presign(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 2000, kind: "photo" });
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({ success: false, message: "__i18n__:usage.quotaExceeded", metric: "storageBytes", quota: 1073, used: 0 });
  });

  it("field staff only on their projects (404 otherwise); secretary / read_only 403; other company or unknown project 404", async () => {
    const body = { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "photo" };
    session.user = W.technician;
    expect((await presign(W.project, body)).status).toBe(200);
    expect((await presign(W.otherProject, body)).status).toBe(404);
    session.user = W.standard;
    expect((await presign(W.project, body)).status).toBe(200);
    session.user = W.outsider;
    expect((await presign(W.project, body)).status).toBe(404);
    for (const user of [W.secretary, W.readOnly]) {
      session.user = user;
      const response = await presign(W.project, body);
      expect(response.status).toBe(403);
      expect((await response.json()).message).toBe("Forbidden");
    }
    session.user = W.manager;
    expect((await presign(W.betaProject, body)).status).toBe(404);
    expect((await presign("64b0000000000000000000ff", body)).status).toBe(404);
    expect((await presign("nope", body)).status).toBe(404);
    session.user = null;
    expect((await presign(W.project, body)).status).toBe(401);
  });
});

describe("POST /api/projects/[id]/media (finalisation)", () => {
  it("creates the item from the stored object: size + sha256 server-side, quota consumed, audited, no storage key in the response", async () => {
    const body = fixture("sample-gps.jpg");
    const before = await storageUsed(W.A.companyId);
    const { response, signed } = await upload(W.project, { name: "Façade.jpg", type: "image/jpeg", body }, { phase: "before", category: "progress", title: "North wall", comment: "Before works" });
    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.item).toMatchObject({
      projectId: W.project,
      kind: "photo",
      phase: "before",
      category: "progress",
      title: "North wall",
      comment: "Before works",
      processingStatus: "pending",
      hasThumbnail: false,
      hasDisplay: false,
      sharedExternally: false,
      file: { originalName: "Façade.jpg", mimeType: "image/jpeg", sizeBytes: body.length, checksum: sha(body) },
      uploadedBy: { _id: W.manager.id, name: "Mia Manager" },
    });
    expect(payload.item).not.toHaveProperty("location");
    expect(allStrings(payload).some((value) => value.includes("companies/"))).toBe(false);
    expect(await storageUsed(W.A.companyId)).toBe(before + body.length);
    const audit = await AuditLog.findOne({ entityType: "projectMedia", entityId: payload.item._id, action: "created" }).lean<{ companyId: unknown; newValue: Record<string, unknown> }>();
    expect(String(audit?.companyId)).toBe(String(W.A.companyId));
    expect(audit?.newValue).toMatchObject({ kind: "photo", sizeBytes: body.length, sha256: sha(body) });
    const stored = await ProjectMedia.findById(payload.item._id).lean<{ original: { storageKey: string }; companyId: unknown }>();
    expect(stored?.original.storageKey).toBe(signed.storageKey);
  });

  it("400 storageKey for another company's key, another project's key or a non-original key; 400 token for a forged / foreign / expired token", async () => {
    const body = fixture("sample.jpg");
    const signed = await presignOk(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" });
    await getStorageDriver().putObject({ key: signed.storageKey, body });

    const betaKey = buildProjectMediaKeys({ companyId: W.B.companyId, projectId: W.betaProject, extension: "jpg" }).original;
    const otherProjectKey = buildProjectMediaKeys({ companyId: W.A.companyId, projectId: W.otherProject, extension: "jpg" }).original;
    const display = signed.storageKey.replace(/original\.jpg$/, "display.jpg");
    for (const storageKey of [betaKey, otherProjectKey, display, `companies/${String(W.A.companyId)}/documents/2026/12/x.pdf`, "../../etc/passwd"]) {
      const response = await create(W.project, { kind: "photo", storageKey, mediaDraftToken: signed.mediaDraftToken });
      expect(response.status, storageKey).toBe(400);
      expect((await response.json()).fieldErrors, storageKey).toHaveProperty("storageKey");
    }

    // A token issued for another key of the same project, a tampered token, a token of another project.
    const second = await presignOk(W.project, { fileName: "b.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" });
    const otherProjectToken = (await presignOk(W.otherProject, { fileName: "c.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" })).mediaDraftToken;
    const [payload, signature] = signed.mediaDraftToken.split(".");
    const tampered = `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), kind: "video" })).toString("base64url")}.${signature}`;
    for (const mediaDraftToken of [second.mediaDraftToken, tampered, otherProjectToken, "abc.def", `${payload}.${"0".repeat(64)}`]) {
      const response = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken });
      expect(response.status).toBe(400);
      expect((await response.json()).fieldErrors).toHaveProperty("mediaDraftToken");
    }

    // Expired (the token lives as long as the presigned URL: 300 s).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 301_000));
    const expired = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    expect((await expired.json()).fieldErrors).toHaveProperty("mediaDraftToken");
    vi.useRealTimers();

    // A different kind than the presign declared.
    const wrongKind = await create(W.project, { kind: "document", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    expect((await wrongKind.json()).fieldErrors).toHaveProperty("kind");
    expect(await ProjectMedia.countDocuments({})).toBe(0);
  });

  it("400 when nothing was uploaded; 400 when the stored object is larger than allowed; 409 when the key is already attached", async () => {
    const signed = await presignOk(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 100, kind: "photo" });
    const missing = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    expect(missing.status).toBe(400);
    expect((await missing.json()).message).toBe("__i18n__:projectMedia.validation.objectMissing");

    await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "media.maxUploadMb": 1 } }, { upsert: true });
    await getStorageDriver().putObject({ key: signed.storageKey, body: Buffer.alloc(MB + 1, 1) });
    const tooLarge = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    expect(tooLarge.status).toBe(400);
    expect((await tooLarge.json()).fieldErrors).toHaveProperty("storageKey");
    expect(await storageUsed(W.A.companyId)).toBe(0);

    await getStorageDriver().putObject({ key: signed.storageKey, body: fixture("sample.jpg") });
    expect((await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken })).status).toBe(201);
    const reused = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    expect(reused.status).toBe(409);
    expect(await reused.json()).toMatchObject({ message: "__i18n__:projectMedia.storageKeyInUse", field: "storageKey" });
    expect(await ProjectMedia.countDocuments({})).toBe(1);
  });

  it("two concurrent finalisations of the same key: one 201, one 409, the quota is charged once", async () => {
    const body = fixture("sample.jpg");
    const signed = await presignOk(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" });
    await getStorageDriver().putObject({ key: signed.storageKey, body });
    const statuses = (await Promise.all([0, 1, 2].map(() => create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken })))).map((response) => response.status);
    expect(statuses.sort()).toEqual([201, 409, 409]);
    expect(await ProjectMedia.countDocuments({})).toBe(1);
    expect(await storageUsed(W.A.companyId)).toBe(body.length);
  });

  it("402 when the quota is exhausted between presign and finalisation (nothing created, usage unchanged)", async () => {
    const body = fixture("sample.jpg");
    const signed = await presignOk(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" });
    await getStorageDriver().putObject({ key: signed.storageKey, body });
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "quotas.storageGb": 0.000001 } });
    const response = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ success: false, message: "__i18n__:usage.quotaExceeded", metric: "storageBytes" });
    expect(await ProjectMedia.countDocuments({})).toBe(0);
    expect(await storageUsed(W.A.companyId)).toBe(0);
  });

  it("comment entries need no file (ready at once) and a comment; workItemId must belong to the project", async () => {
    const noComment = await create(W.project, { kind: "comment" });
    expect((await noComment.json()).fieldErrors).toHaveProperty("comment");
    const withFile = await create(W.project, { kind: "comment", comment: "x", storageKey: "companies/x" });
    expect((await withFile.json()).fieldErrors).toHaveProperty("storageKey");
    const noKey = await create(W.project, { kind: "photo" });
    expect((await noKey.json()).fieldErrors).toHaveProperty("storageKey");

    const workItem = await makeWorkItem(W.A.companyId, W.project);
    const otherWorkItem = await makeWorkItem(W.A.companyId, W.otherProject);
    session.user = W.technician;
    const response = await create(W.project, { kind: "comment", comment: "Water leak behind the boiler.", category: "unexpected", phase: "during", capturedAt: "2026-12-01T10:00:00.000Z" });
    expect(response.status).toBe(201);
    const item = (await response.json()).item;
    expect(item).toMatchObject({ kind: "comment", processingStatus: "ready", file: null, hasThumbnail: false, urls: { original: null, display: null, thumb: null }, capturedAt: "2026-12-01T10:00:00.000Z" });
    for (const workItemId of ["64b0000000000000000000ff", otherWorkItem]) {
      const foreign = await create(W.project, { kind: "comment", comment: "x", workItemId });
      expect((await foreign.json()).fieldErrors).toHaveProperty("workItemId");
    }
    const linked = await create(W.project, { kind: "comment", comment: "x", workItemId: workItem });
    expect(linked.status).toBe(201);
    expect((await linked.json()).item.workItemId).toBe(workItem);

    // No device date: capturedAt = the creation time (stored, so the capturedAt index serves the sort); a far-future
    // device clock is ignored.
    for (const capturedAt of [undefined, "2099-01-01T00:00:00.000Z"]) {
      const plain = await create(W.project, { kind: "comment", comment: "No date", ...(capturedAt ? { capturedAt } : {}) });
      const row = await ProjectMedia.findById((await plain.json()).item._id).lean<{ capturedAt: Date; createdAt: Date }>();
      expect(row?.capturedAt).toBeInstanceOf(Date);
      expect(Math.abs(row!.capturedAt.getTime() - row!.createdAt.getTime())).toBeLessThan(1_000);
    }
  });
});

describe("processing (inline worker)", () => {
  it("GPS JPEG: display ≤ 2048 + thumb ≤ 400 without EXIF, dimensions, EXIF date wins, GPS dropped (keepGps off), original untouched", async () => {
    await setKeepGps(false);
    const body = fixture("sample-gps.jpg");
    const { item, signed } = await uploadOk(W.project, { name: "gps.jpg", type: "image/jpeg", body }, { capturedAt: "2026-12-01T08:00:00.000Z", location: { lat: 50, lng: 6, accuracyM: 5 } });
    const stored = await ProjectMedia.findById(item._id).lean<StoredMedia>();
    expect(stored?.processingStatus).toBe("ready");
    expect(stored?.processingError).toBeNull();
    expect(stored?.original).toMatchObject({ width: 2600, height: 1400, checksum: sha(body), sizeBytes: body.length });
    expect(stored?.capturedAt?.toISOString()).toBe("2026-05-20T12:30:00.000Z"); // 14:30 Luxembourg summer time
    expect(stored?.location).toEqual({ lat: null, lng: null, accuracyM: null });

    // The original object is byte-identical after processing (never rewritten).
    expect(sha(await readStored(signed.storageKey))).toBe(sha(body));

    const sharp = (await import("sharp")).default;
    const display = await readStored(stored!.display.storageKey!);
    const thumb = await readStored(stored!.thumbnail.storageKey!);
    const displayMeta = await sharp(display).metadata();
    const thumbMeta = await sharp(thumb).metadata();
    expect([displayMeta.format, displayMeta.width, displayMeta.height]).toEqual(["jpeg", 2048, 1103]);
    expect([thumbMeta.format, thumbMeta.width, thumbMeta.height]).toEqual(["jpeg", 400, 215]);
    expect(Math.max(thumbMeta.width!, thumbMeta.height!)).toBeLessThanOrEqual(400);
    expect(stored?.thumbnail).toMatchObject({ width: 400, height: 215 });
    // EXIF (date, GPS, camera) stripped from both derivatives; the original still has it.
    expect(displayMeta.exif).toBeUndefined();
    expect(thumbMeta.exif).toBeUndefined();
    expect(await exifOf(display)).toBeUndefined();
    expect(await exifOf(thumb)).toBeUndefined();
    expect(await exifOf(await readStored(signed.storageKey))).toMatchObject({ latitude: expect.closeTo(49.6116, 3), Make: "ROBY Test" });

    session.user = W.manager;
    const detail = await (await getRoute(request(`http://localhost/api/projects/${W.project}/media/${item._id}`), mediaParams(W.project, item._id))).json();
    expect(detail.item).toMatchObject({ processingStatus: "ready", hasThumbnail: true, hasDisplay: true, thumbnail: { width: 400, height: 215 }, file: { width: 2600, height: 1400 } });
    expect(detail.item.urls).toEqual({
      original: `/api/projects/${W.project}/media/${item._id}/file?variant=original`,
      display: `/api/projects/${W.project}/media/${item._id}/file?variant=display`,
      thumb: `/api/projects/${W.project}/media/${item._id}/file?variant=thumb`,
    });
    expect(detail.item).not.toHaveProperty("location");
    expect(allStrings(detail).some((value) => value.includes("companies/"))).toBe(false);
  });

  it("keepGps on: the EXIF position is stored and returned (it wins over the device hint)", async () => {
    await setKeepGps(true);
    const { item } = await uploadOk(W.project, { name: "gps.jpg", type: "image/jpeg", body: fixture("sample-gps.jpg") }, { location: { lat: 50, lng: 6, accuracyM: 5 } });
    const detail = await (await getRoute(request(`http://localhost/api/projects/${W.project}/media/${item._id}`), mediaParams(W.project, item._id))).json();
    expect(detail.item.location).toEqual({ lat: 49.6116, lng: 6.1319, accuracyM: null });
    // A photo without GPS keeps the device hint when the company keeps GPS.
    const { item: noGps } = await uploadOk(W.project, { name: "plain.jpg", type: "image/jpeg", body: fixture("sample.jpg") }, { location: { lat: 49.5, lng: 6.2, accuracyM: 12 } });
    expect((await ProjectMedia.findById(noGps._id).lean<StoredMedia>())?.location).toEqual({ lat: 49.5, lng: 6.2, accuracyM: 12 });
    await setKeepGps(false);
    const hidden = await (await getRoute(request(`http://localhost/api/projects/${W.project}/media/${item._id}`), mediaParams(W.project, item._id))).json();
    expect(hidden.item).not.toHaveProperty("location");
  });

  it("EXIF orientation is applied (640 × 480 stored, orientation 6 → 480 × 640) and the EXIF date (winter time) wins", async () => {
    const { item } = await uploadOk(W.project, { name: "rotated.jpg", type: "image/jpeg", body: fixture("sample.jpg") }, { capturedAt: "2026-12-01T08:00:00.000Z" });
    const stored = await ProjectMedia.findById(item._id).lean<StoredMedia>();
    expect(stored?.original).toMatchObject({ width: 480, height: 640 });
    expect(stored?.capturedAt?.toISOString()).toBe("2026-03-14T08:26:53.000Z");
    const sharp = (await import("sharp")).default;
    const meta = await sharp(await readStored(stored!.display.storageKey!)).metadata();
    expect([meta.width, meta.height, meta.orientation ?? 1]).toEqual([480, 640, 1]);
    expect(stored?.thumbnail).toMatchObject({ width: 300, height: 400 });
  });

  it("HEIC (iPhone): converted then rendered; original HEIC untouched; date + GPS read from the HEIC; GPS only with keepGps", async () => {
    await setKeepGps(true);
    const body = fixture("sample.heic");
    const { item, signed } = await uploadOk(W.project, { name: "IMG_0042.HEIC", type: "image/heic", body });
    const stored = await ProjectMedia.findById(item._id).lean<StoredMedia>();
    expect(stored?.processingStatus).toBe("ready");
    expect(stored?.original).toMatchObject({ width: 2600, height: 1400, mimeType: "image/heic", checksum: sha(body) });
    expect(stored?.capturedAt?.toISOString()).toBe("2026-05-20T12:30:00.000Z");
    expect(stored?.location).toMatchObject({ lat: 49.6116, lng: 6.1319 });
    expect(stored?.original.storageKey).toMatch(/\/original\.heic$/);
    expect(sha(await readStored(signed.storageKey))).toBe(sha(body));
    const sharp = (await import("sharp")).default;
    const display = await readStored(stored!.display.storageKey!);
    expect((await sharp(display).metadata()).format).toBe("jpeg");
    expect(await exifOf(display)).toBeUndefined();

    await setKeepGps(false);
    const { item: second } = await uploadOk(W.project, { name: "IMG_0043.HEIC", type: "image/heic", body });
    expect((await ProjectMedia.findById(second._id).lean<StoredMedia>())?.location).toEqual({ lat: null, lng: null, accuracyM: null });
  });

  it("videos, PDFs and office files: no transcoding, no derivatives, ready", async () => {
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(64, 7)]);
    const { item: video } = await uploadOk(W.project, { name: "walkthrough.mp4", type: "video/mp4", body: mp4 });
    const { item: pdf } = await uploadOk(W.project, { name: "plan.pdf", type: "application/pdf", body: Buffer.from("%PDF-1.4\n%%EOF\n") });
    for (const id of [video._id, pdf._id]) {
      const stored = await ProjectMedia.findById(id).lean<StoredMedia>();
      expect(stored?.processingStatus).toBe("ready");
      expect(stored?.display.storageKey).toBeNull();
      expect(stored?.thumbnail.storageKey).toBeNull();
    }
  });

  it("a corrupt image fails after the last attempt with a generic error; earlier attempts rethrow and stay pending", async () => {
    const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("definitely not a jpeg")]);
    const signed = await presignOk(W.project, { fileName: "broken.jpg", mimeType: "image/jpeg", sizeBytes: corrupt.length, kind: "photo" });
    await getStorageDriver().putObject({ key: signed.storageKey, body: corrupt });
    // Create without letting the inline job run first: call the processor directly as the worker's attempts would.
    const response = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    const id = (await response.json()).item._id as string;
    await settleInlineMediaJobs(); // inline = final attempt → failed
    let stored = await ProjectMedia.findById(id).lean<StoredMedia>();
    expect(stored?.processingStatus).toBe("failed");
    expect(stored?.processingError).toBe("__i18n__:projectMedia.processingFailed");

    await ProjectMedia.updateOne({ _id: id }, { $set: { processingStatus: "pending", processingError: null } });
    await expect(processProjectMedia({ companyId: String(W.A.companyId), mediaId: id, finalAttempt: false })).rejects.toThrow();
    stored = await ProjectMedia.findById(id).lean<StoredMedia>();
    expect(stored?.processingStatus).toBe("pending");
    expect(await processProjectMedia({ companyId: String(W.A.companyId), mediaId: id, finalAttempt: true })).toEqual({ status: "failed", reason: "error", derivatives: false });
    expect((await ProjectMedia.findById(id).lean<StoredMedia>())?.processingStatus).toBe("failed");
    // Another company cannot process it (company-scoped lookup).
    expect(await processProjectMedia({ companyId: String(W.B.companyId), mediaId: id, finalAttempt: true })).toMatchObject({ status: "skipped", reason: "not_found" });
    expect(sha(await readStored(signed.storageKey))).toBe(sha(corrupt));
  });

  it("queue mode without a reachable queue marks the item failed (retryable) instead of hanging", async () => {
    const body = fixture("sample.jpg");
    const signed = await presignOk(W.project, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" });
    await getStorageDriver().putObject({ key: signed.storageKey, body });
    const created = await create(W.project, { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    const id = (await created.json()).item._id as string;
    await settleInlineMediaJobs();
    await ProjectMedia.updateOne({ _id: id }, { $set: { processingStatus: "pending" } });
    const original = { mode: process.env.MEDIA_PROCESSING_MODE, valkey: process.env.VALKEY_URL };
    process.env.MEDIA_PROCESSING_MODE = "queue";
    delete process.env.VALKEY_URL;
    try {
      expect(await scheduleMediaProcessing({ companyId: String(W.A.companyId), mediaId: id, attempt: 0 })).toBe(false);
    } finally {
      process.env.MEDIA_PROCESSING_MODE = original.mode;
      if (original.valkey === undefined) delete process.env.VALKEY_URL;
      else process.env.VALKEY_URL = original.valkey;
    }
    expect(await ProjectMedia.findById(id).lean<StoredMedia>()).toMatchObject({ processingStatus: "failed", processingError: "__i18n__:projectMedia.queueUnavailable" });
  });
});

describe("POST /api/projects/[id]/media/[mediaId]/reprocess", () => {
  it("manager retry: failed → pending → processed again; 409 when not failed; 403 without projectMedia:manage; 404 elsewhere", async () => {
    const body = fixture("sample.jpg");
    const { item } = await uploadOk(W.project, { name: "a.jpg", type: "image/jpeg", body });
    const call = (projectId: string, mediaId: string) => reprocessRoute(request(`http://localhost/api/projects/${projectId}/media/${mediaId}/reprocess`, "POST"), mediaParams(projectId, mediaId));
    const notFailed = await call(W.project, item._id);
    expect(notFailed.status).toBe(409);
    expect((await notFailed.json()).message).toBe("__i18n__:projectMedia.notFailed");

    await ProjectMedia.updateOne({ _id: item._id }, { $set: { processingStatus: "failed", processingError: "__i18n__:projectMedia.processingFailed", "display.storageKey": null, "thumbnail.storageKey": null } });
    session.user = W.technician;
    expect((await call(W.project, item._id)).status).toBe(403);
    session.user = W.manager;
    expect((await call(W.otherProject, item._id)).status).toBe(404);
    const retried = await call(W.project, item._id);
    expect(retried.status).toBe(202);
    expect((await retried.json()).item).toMatchObject({ processingStatus: "pending", processingError: null });
    await settleInlineMediaJobs();
    expect(await ProjectMedia.findById(item._id).lean<StoredMedia>()).toMatchObject({ processingStatus: "ready", processingError: null });
    expect(await AuditLog.countDocuments({ entityType: "projectMedia", entityId: item._id, action: "updated", fieldName: "processingStatus" })).toBe(1);
  });
});

describe("list sanity after uploads", () => {
  it("the list shows the processed items without storage keys", async () => {
    await uploadOk(W.project, { name: "a.jpg", type: "image/jpeg", body: fixture("sample.jpg") });
    const payload = await (await listRoute(request(`http://localhost/api/projects/${W.project}/media`), params(W.project))).json();
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]).toMatchObject({ processingStatus: "ready", hasThumbnail: true });
    expect(allStrings(payload).some((value) => value.includes("companies/"))).toBe(false);
  });
});
