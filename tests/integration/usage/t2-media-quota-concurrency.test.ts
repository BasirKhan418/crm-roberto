/**
 * M06/T2 "usage concurrency": concurrent media finalisations through the REAL POST /api/projects/[id]/media handler
 * (session mocked, local storage, inline processing) against a nearly full quota. quotas.test.ts proves consumeQuota
 * alone (20 × 1 GB); here the whole route runs: presign first (while there is room), then the quota is filled up to a
 * few files' worth and every finalisation is released at once behind a barrier.
 * - same-size photos: exactly the number that fits succeeds (201), every other one is 402 with the usage body and
 *   creates nothing; storageBytes == before + Σ sizes of the created items;
 * - mixed sizes: never above the limit, storageBytes == before + Σ sizes of the created items;
 * - paid video option: videoBytes and storageBytes both charged for the winners only (the storage charge of a video
 *   refused on videoBytes is rolled back).
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import CompanyUsage from "@/db/models/CompanyUsage";
import ProjectMedia from "@/db/models/ProjectMedia";
import { settleInlineMediaJobs } from "@/lib/media/schedule";
import { getStorageDriver } from "@/lib/storage/driver";
import { metricLimit, normalizeQuotas, usagePeriod } from "@/lib/usage/quotas";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser } from "../custom-fields/helpers";
import { fixture, seedMediaWorld, type MediaWorld } from "../media/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createRoute } from "@/app/api/projects/[id]/media/route";
import { POST as presignRoute } from "@/app/api/projects/[id]/media/presign/route";

let W: MediaWorld;
let storageDir = "";
const savedDir = process.env.LOCAL_STORAGE_DIR;
const GB = 1024 ** 3;

type Prepared = { storageKey: string; mediaDraftToken: string; kind: string; size: number };

function barrier() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate, open };
}

/** presign + PUT (what the browser does), not finalised yet. */
async function prepare(file: { name: string; type: string; body: Buffer; kind: string }): Promise<Prepared> {
  const response = await presignRoute(request(`http://localhost/api/projects/${W.project}/media/presign`, "POST", { fileName: file.name, mimeType: file.type, sizeBytes: file.body.length, kind: file.kind }), params(W.project));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  const item = (await response.json()).item as { storageKey: string; mediaDraftToken: string };
  await getStorageDriver().putObject({ key: item.storageKey, body: file.body, contentType: file.type });
  return { storageKey: item.storageKey, mediaDraftToken: item.mediaDraftToken, kind: file.kind, size: file.body.length };
}

async function finaliseAll(prepared: Prepared[]) {
  const { gate, open } = barrier();
  const attempts = prepared.map(async (entry) => {
    await gate;
    const response = await createRoute(request(`http://localhost/api/projects/${W.project}/media`, "POST", { kind: entry.kind, storageKey: entry.storageKey, mediaDraftToken: entry.mediaDraftToken }), params(W.project));
    return { entry, status: response.status, body: await response.json() };
  });
  open();
  return Promise.all(attempts);
}

async function usage() {
  return (await CompanyUsage.findOne({ companyId: W.A.companyId, period: usagePeriod() }).lean<{ storageBytes: number; videoBytes: number }>())!;
}

async function setStorageQuota(storageGb: number, usedBytes: number) {
  await Company.updateOne({ _id: W.A.companyId }, { $set: { "quotas.storageGb": storageGb } });
  await CompanyUsage.updateOne({ companyId: W.A.companyId, period: usagePeriod() }, { $set: { storageBytes: usedBytes, videoBytes: 0 } }, { upsert: true });
  return metricLimit(normalizeQuotas({ storageGb }), "storageBytes");
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-t2-quota-"));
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
  W = await seedMediaWorld("Quota");
  await Promise.all([ProjectMedia.init(), CompanyUsage.init()]);
  session.user = W.manager;
});

afterEach(async () => {
  await settleInlineMediaJobs();
});

describe("concurrent media finalisations against a nearly full storage quota", () => {
  it("10 photos of the same size, room for exactly 3: three 201, seven 402, usage == before + 3 × size", async () => {
    const body = fixture("sample-gps.jpg");
    const prepared: Prepared[] = [];
    for (let index = 0; index < 10; index += 1) prepared.push(await prepare({ name: `p${index}.jpg`, type: "image/jpeg", body, kind: "photo" }));
    const limit = await setStorageQuota(0.01, 0);
    const before = limit - 3 * body.length - Math.floor(body.length / 2);
    await setStorageQuota(0.01, before);

    const results = await finaliseAll(prepared);
    const created = results.filter((result) => result.status === 201);
    const refused = results.filter((result) => result.status === 402);
    expect(created).toHaveLength(3);
    expect(refused).toHaveLength(7);
    for (const result of refused) expect(result.body).toMatchObject({ success: false, message: "__i18n__:usage.quotaExceeded", metric: "storageBytes", quota: limit });
    expect(await ProjectMedia.countDocuments({ companyId: W.A.companyId })).toBe(3);
    expect((await usage()).storageBytes).toBe(before + 3 * body.length);
    // The refused keys stay free: nothing references them.
    for (const result of refused) expect(await ProjectMedia.exists({ companyId: W.A.companyId, "original.storageKey": { $eq: result.entry.storageKey, $type: "string" } })).toBeNull();
    // Company B's counters never move.
    expect(await CompanyUsage.findOne({ companyId: W.B.companyId })).toBeNull();
  });

  it("mixed sizes: never above the limit, usage == before + Σ sizes of the created items", async () => {
    const big = fixture("sample-gps.jpg");
    const small = fixture("sample.jpg");
    const prepared: Prepared[] = [];
    for (let index = 0; index < 12; index += 1) {
      const body = index % 3 === 0 ? big : small;
      prepared.push(await prepare({ name: `m${index}.jpg`, type: "image/jpeg", body, kind: "photo" }));
    }
    const limit = await setStorageQuota(0.01, 0);
    const before = limit - 2 * big.length;
    await setStorageQuota(0.01, before);

    const results = await finaliseAll(prepared);
    expect(results.every((result) => result.status === 201 || result.status === 402), JSON.stringify(results.map((result) => result.status))).toBe(true);
    const createdSizes = results.filter((result) => result.status === 201).map((result) => result.entry.size);
    expect(createdSizes.length).toBeGreaterThanOrEqual(2);
    const used = (await usage()).storageBytes;
    expect(used).toBe(before + createdSizes.reduce((sum, size) => sum + size, 0));
    expect(used).toBeLessThanOrEqual(limit);
    // What is left is smaller than every refused file (a refused file would not have fitted at the end either).
    for (const result of results.filter((entry) => entry.status === 402)) expect(used + result.entry.size).toBeGreaterThan(limit);
    const stored = await ProjectMedia.find({ companyId: W.A.companyId }).lean<Array<{ original: { sizeBytes: number } }>>();
    expect(stored.reduce((sum, row) => sum + row.original.sizeBytes, 0)).toBe(used - before);
  });

  it("paid video option: 6 large videos, videoBytes room for 2 → two 201; storage charged for the winners only", async () => {
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.videoMessages": true, "quotas.videoGbPerMonth": 1, "quotas.storageGb": 10 } });
    await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "media.maxUploadMb": 1 } }, { upsert: true });
    const video = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(1024 * 1024 + 100, 7)]);
    const prepared: Prepared[] = [];
    for (let index = 0; index < 6; index += 1) prepared.push(await prepare({ name: `v${index}.mp4`, type: "video/mp4", body: video, kind: "video" }));
    // Room for exactly two videos (and a bit) this month.
    const videoGb = (2 * video.length + 1000) / GB;
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "quotas.videoGbPerMonth": videoGb } });
    await CompanyUsage.updateOne({ companyId: W.A.companyId, period: usagePeriod() }, { $set: { storageBytes: 0, videoBytes: 0 } }, { upsert: true });

    const results = await finaliseAll(prepared);
    expect(results.filter((result) => result.status === 201)).toHaveLength(2);
    const refused = results.filter((result) => result.status === 402);
    expect(refused).toHaveLength(4);
    for (const result of refused) expect(result.body.metric).toBe("videoBytes");
    expect(await usage()).toMatchObject({ storageBytes: 2 * video.length, videoBytes: 2 * video.length });
    expect(await ProjectMedia.countDocuments({ companyId: W.A.companyId, kind: "video" })).toBe(2);
  });
});
