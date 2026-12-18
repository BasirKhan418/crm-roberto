/**
 * Client report 18 Dec 2026 I13 (site journal photos can never look lost), against a real database, the real storage
 * driver and the real route handlers (session mocked):
 *  - a report saved with a photo the worker never processed ("pending") still shows it: the report read / edit payload
 *    and the project's photo list point to a usable "preview" file (the original, inline), and the PDF embeds it;
 *  - a photo created while the queue is unreachable is processed by the web process;
 *  - a photo left "pending" for more than 2 minutes is taken over on the next read, once;
 *  - a HEIC / WebP original is converted for the PDF;
 *  - a photo of the day removed from a report stays removed (report, counts, PDF);
 *  - R31: "1 (1 salarié, 0 sous-traitant)".
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ProjectMedia from "@/db/models/ProjectMedia";
import {
  getDailyReport,
  listDailyReports,
  loadDailyReportsForPdf,
  upsertDailyReport,
  type DailyReportActor,
} from "@/db/repository/daily-report";
import { listProjectMedia } from "@/db/repository/project-media";
import { addDays, businessToday, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { dailyReportHeadcountText } from "@/lib/i18n/plural";
import { buildProjectMediaKeys } from "@/lib/media/keys";
import { MEDIA_STALE_PENDING_MS, recoverStuckMedia } from "@/lib/media/recover";
import { settleInlineMediaJobs } from "@/lib/media/schedule";
import { convertOriginalForPdf, renderDailyReportPdf } from "@/lib/pdf/render-daily-report";
import { getStorageDriver } from "@/lib/storage/driver";
import { makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { upsertDailyReportSchema } from "@/validators/daily-report.schema";
import { projectMediaListQuerySchema } from "@/validators/project-media.schema";

import { buildConstructionWorld, type ConstructionWorld } from "../construction/b34-helpers";
import { params, request, type SessionUser } from "../custom-fields/helpers";
import { fixture } from "../media/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as reportRoute, PUT as saveReportRoute } from "@/app/api/projects/[id]/daily-reports/[date]/route";
import { GET as fileRoute } from "@/app/api/projects/[id]/media/[mediaId]/file/route";
import { POST as presignRoute } from "@/app/api/projects/[id]/media/presign/route";
import { POST as createRoute } from "@/app/api/projects/[id]/media/route";

let W: ConstructionWorld;
let actor: DailyReportActor;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const today = businessToday();
const day = addDays(today, -2);
const at = (d: string, time: string) => zonedWallTimeToUtc(d, time);
const JPEG = fixture("sample.jpg");

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "i13-journal-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});
afterAll(async () => {
  await settleInlineMediaJobs();
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await settleInlineMediaJobs();
  await clearDb();
  W = await buildConstructionWorld();
  actor = { userId: W.manager.id, canManage: true };
  session.user = W.manager;
});

type Stored = {
  processingStatus: string;
  processingError: string | null;
  recoveryAt: Date | null;
  display?: { storageKey?: string | null };
  thumbnail?: { storageKey?: string | null };
};
const stored = (id: string) => ProjectMedia.findById(id).lean<Stored>();

/** A photo whose original is really in the storage, as the browser upload leaves it (no rendition yet). */
async function storedPhoto(options: {
  title: string;
  body?: Buffer;
  mimeType?: string;
  extension?: string;
  capturedAt?: Date | null;
  status?: "pending" | "failed";
  error?: string | null;
  ageMs?: number;
}) {
  const body = options.body ?? JPEG;
  const mimeType = options.mimeType ?? "image/jpeg";
  const keys = buildProjectMediaKeys({ companyId: W.A.companyId, projectId: W.projectA, extension: options.extension ?? "jpg" });
  await getStorageDriver().putObject({ key: keys.original, body, contentType: mimeType });
  const doc = await makeProjectMedia({
    companyId: W.A.companyId,
    projectId: W.projectA,
    uploadedBy: W.manager.id,
    title: options.title,
    capturedAt: options.capturedAt === undefined ? at(day, "09:00") : options.capturedAt,
    processingStatus: options.status ?? "pending",
    original: { storageKey: keys.original, originalName: `${options.title}.${options.extension ?? "jpg"}`, mimeType, sizeBytes: body.length },
  });
  const set: Record<string, unknown> = {};
  if (options.error) set.processingError = options.error;
  if (options.ageMs) {
    const then = new Date(Date.now() - options.ageMs);
    set.createdAt = then;
    set.updatedAt = then;
  }
  // The driver, not Mongoose: timestamps must not be refreshed.
  if (Object.keys(set).length > 0) await ProjectMedia.collection.updateOne({ _id: doc._id }, { $set: set });
  return String(doc._id);
}

async function saveReport(input: { mediaIds?: string[]; excludedMediaIds?: string[] } = {}, reportDay = day) {
  const saved = await upsertDailyReport({
    companyId: W.A.companyId,
    projectId: W.projectA,
    day: reportDay,
    input: upsertDailyReportSchema.parse({ workDone: "Couverture", ...input }),
    actor,
  });
  expect(saved.success).toBe(true);
}

const detail = () => getDailyReport({ companyId: W.A.companyId, projectId: W.projectA, day, actor });
const pdfSource = async () => {
  const pdf = await loadDailyReportsForPdf({ companyId: W.A.companyId, projectId: W.projectA, from: day, to: day, actor, limit: 10 });
  if (!pdf.success) throw new Error("PDF source failed");
  return pdf.data;
};
const pdfImages = async (source: Awaited<ReturnType<typeof pdfSource>>) => {
  const text = (await renderDailyReportPdf({ locale: "fr", companyId: W.A.companyId, source, period: null })).toString("latin1");
  expect(text.startsWith("%PDF")).toBe(true);
  return text.match(/\/Subtype \/Image/g)?.length ?? 0;
};
const withoutPhotos = (source: Awaited<ReturnType<typeof pdfSource>>) => ({ ...source, reports: source.reports.map((row) => ({ ...row, photos: [] })) });
const file = (mediaId: string, variant: string) =>
  fileRoute(request(`http://localhost/api/projects/${W.projectA}/media/${mediaId}/file?variant=${variant}`), {
    params: Promise.resolve({ id: W.projectA, mediaId }),
  });
const dayParams = { params: Promise.resolve({ id: "", date: day }) };
const reportParams = () => ({ ...dayParams, params: Promise.resolve({ id: W.projectA, date: day }) });

describe("I13: a photo the worker never processed is still shown everywhere", () => {
  it("report read / edit payload, file route, photo list and PDF all show the original of a pending photo", async () => {
    const photo = await storedPhoto({ title: "toiture" });
    // Saved through the real route, linked to the report.
    const put = await saveReportRoute(
      request(`http://localhost/api/projects/${W.projectA}/daily-reports/${day}`, "PUT", { workDone: "Couverture", mediaIds: [photo] }),
      reportParams(),
    );
    expect(put.status, JSON.stringify(await put.clone().json())).toBeLessThan(300);

    // Report read API (also the payload the edit form starts from).
    const read = await reportRoute(request(`http://localhost/api/projects/${W.projectA}/daily-reports/${day}`), reportParams());
    expect(read.status).toBe(200);
    const item = (await read.json()).item;
    expect(item.mediaIds).toEqual([photo]);
    expect(item.photoCount).toBe(1);
    expect(item.photos).toHaveLength(1);
    const previewUrl = `/api/projects/${W.projectA}/media/${photo}/file?variant=preview`;
    expect(item.photos[0]).toMatchObject({
      _id: photo,
      processingStatus: "pending",
      hasThumbnail: false,
      hasDisplay: false,
      preview: true,
      urls: { thumb: previewUrl, display: previewUrl },
    });

    // The URL is usable: the original, inline. The renditions themselves do not exist yet.
    const preview = await file(photo, "preview");
    expect(preview.status).toBeLessThan(400);
    expect((await file(photo, "thumb")).status).toBe(404);
    expect((await file(photo, "display")).status).toBe(404);
    // Another company's session cannot read it.
    session.user = W.B.admin;
    expect((await file(photo, "preview")).status).toBeGreaterThanOrEqual(400);
    session.user = W.manager;

    // Documents › Photos of the project.
    const list = await listProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, query: projectMediaListQuerySchema.parse({}) });
    expect(list.items.map((row) => ({ id: row._id, preview: row.preview, thumb: row.urls.thumb }))).toEqual([{ id: photo, preview: true, thumb: previewUrl }]);

    // PDF: the original is embedded.
    const source = await pdfSource();
    expect(source.reports[0].photos).toHaveLength(1);
    expect(source.reports[0].photos[0]).toMatchObject({ name: "toiture", displayKey: null });
    expect(await pdfImages(source)).toBeGreaterThan(await pdfImages(withoutPhotos(source)));

    // Still pending and recent: nobody took it over (the worker has its 2 minutes).
    expect((await stored(photo))?.processingStatus).toBe("pending");
  });

  it("a PDF or a video never gets a preview URL (only JPEG / PNG / WebP photos are shown inline)", async () => {
    const heic = await storedPhoto({ title: "iphone", body: fixture("sample.heic"), mimeType: "image/heic", extension: "heic" });
    await saveReport({ mediaIds: [heic] });
    const report = await detail();
    expect(report?.photos[0]).toMatchObject({ _id: heic, preview: false, urls: { thumb: null, display: null } });
    expect((await file(heic, "preview")).status).toBe(404);
  });

  it("the PDF embeds a HEIC and a WebP original (converted), and convertOriginalForPdf never throws", async () => {
    const sharp = (await import("sharp")).default;
    const webp = await sharp(JPEG).webp().toBuffer();
    await storedPhoto({ title: "iphone", body: fixture("sample.heic"), mimeType: "image/heic", extension: "heic", capturedAt: at(day, "09:00") });
    await storedPhoto({ title: "android", body: webp, mimeType: "image/webp", extension: "webp", capturedAt: at(day, "10:00") });
    await saveReport();
    const source = await pdfSource();
    expect(source.reports[0].photos.map((photo) => [photo.name, photo.fallback, photo.original?.mimeType])).toEqual([
      ["iphone", null, "image/heic"],
      ["android", null, "image/webp"],
    ]);
    for (const photo of source.reports[0].photos) {
      const converted = await convertOriginalForPdf(photo.original!);
      expect(converted?.subarray(0, 3).toString("hex")).toBe("ffd8ff");
    }
    expect(await pdfImages(source)).toBeGreaterThanOrEqual((await pdfImages(withoutPhotos(source))) + 2);
    expect(await convertOriginalForPdf({ key: "companies/none/missing.jpg", mimeType: "image/jpeg", sizeBytes: 10 })).toBeNull();
  });
});

describe("I13: processing without the worker", () => {
  it("queue unreachable when the photo is created: the web process renders it", async () => {
    const original = { mode: process.env.MEDIA_PROCESSING_MODE, valkey: process.env.VALKEY_URL };
    process.env.MEDIA_PROCESSING_MODE = "queue";
    delete process.env.VALKEY_URL;
    let id = "";
    try {
      const presign = await presignRoute(
        request(`http://localhost/api/projects/${W.projectA}/media/presign`, "POST", { fileName: "toit.jpg", mimeType: "image/jpeg", sizeBytes: JPEG.length, kind: "photo" }),
        params(W.projectA),
      );
      expect(presign.status, JSON.stringify(await presign.clone().json())).toBe(200);
      const signed = (await presign.json()).item as { storageKey: string; mediaDraftToken: string };
      await getStorageDriver().putObject({ key: signed.storageKey, body: JPEG });
      const created = await createRoute(
        request(`http://localhost/api/projects/${W.projectA}/media`, "POST", { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken }),
        params(W.projectA),
      );
      expect(created.status, JSON.stringify(await created.clone().json())).toBeLessThan(300);
      id = (await created.json()).item._id as string;
      await settleInlineMediaJobs();
    } finally {
      process.env.MEDIA_PROCESSING_MODE = original.mode;
      if (original.valkey === undefined) delete process.env.VALKEY_URL;
      else process.env.VALKEY_URL = original.valkey;
    }
    const media = await stored(id);
    expect(media).toMatchObject({ processingStatus: "ready", processingError: null });
    expect(media?.thumbnail?.storageKey).toBeTruthy();
    expect(media?.display?.storageKey).toBeTruthy();
    expect((await file(id, "thumb")).status).toBeLessThan(400);
  });

  it("a photo pending for more than 2 minutes is taken over by the next read of the report, only once", async () => {
    const stale = await storedPhoto({ title: "stale", ageMs: MEDIA_STALE_PENDING_MS + 30_000, capturedAt: at(day, "09:00") });
    const fresh = await storedPhoto({ title: "fresh", capturedAt: at(day, "10:00") });
    await saveReport({ mediaIds: [stale, fresh] });

    const first = await detail();
    expect(first?.photos.map((photo) => photo._id)).toEqual([stale, fresh]);
    // Claimed at once: a second read at the same moment starts nothing.
    expect((await stored(stale))?.recoveryAt).toBeInstanceOf(Date);
    const rows = await ProjectMedia.find({ _id: { $in: [stale, fresh] } }).lean();
    expect(await recoverStuckMedia({ companyId: W.A.companyId, rows: rows as never })).toEqual([]);

    await settleInlineMediaJobs();
    expect(await stored(stale)).toMatchObject({ processingStatus: "ready" });
    expect((await stored(stale))?.thumbnail?.storageKey).toBeTruthy();
    expect(await stored(fresh)).toMatchObject({ processingStatus: "pending", recoveryAt: null });

    const after = await detail();
    expect(after?.photos[0]).toMatchObject({ _id: stale, hasThumbnail: true, preview: false, urls: { thumb: `/api/projects/${W.projectA}/media/${stale}/file?variant=thumb` } });
  });

  it("the photo list takes over a 'queue unavailable' failure, never a real processing failure", async () => {
    const unqueued = await storedPhoto({ title: "unqueued", status: "failed", error: "__i18n__:projectMedia.queueUnavailable" });
    const corrupt = await storedPhoto({ title: "corrupt", body: Buffer.from("not an image"), status: "failed", error: "__i18n__:projectMedia.processingFailed" });
    await listProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, query: projectMediaListQuerySchema.parse({}) });
    await settleInlineMediaJobs();
    expect(await stored(unqueued)).toMatchObject({ processingStatus: "ready", processingError: null });
    expect(await stored(corrupt)).toMatchObject({ processingStatus: "failed", processingError: "__i18n__:projectMedia.processingFailed", recoveryAt: null });
  });

  it("a stale photo that cannot be decoded ends 'failed' (not pending for ever) and is still shown from its original", async () => {
    const broken = await storedPhoto({ title: "broken", body: Buffer.from("not an image"), ageMs: MEDIA_STALE_PENDING_MS + 1000 });
    await saveReport({ mediaIds: [broken] });
    await detail();
    await settleInlineMediaJobs();
    expect(await stored(broken)).toMatchObject({ processingStatus: "failed" });
    const report = await detail();
    expect(report?.photos[0]).toMatchObject({ _id: broken, preview: true });
    await settleInlineMediaJobs();
    // Not retried in a loop: the claim is kept.
    expect((await stored(broken))?.processingStatus).toBe("failed");
  });
});

describe("I13: a photo of the day removed from the report stays removed", () => {
  it("excludedMediaIds is saved and honoured by the report, the counts and the PDF; a linked photo is never excluded", async () => {
    await storedPhoto({ title: "kept", capturedAt: at(day, "08:00") });
    const removed = await storedPhoto({ title: "removed", capturedAt: at(day, "09:00") });
    const linked = await storedPhoto({ title: "linked", capturedAt: at(day, "10:00") });

    await saveReport({ mediaIds: [linked] });
    expect((await detail())?.photos.map((photo) => photo.title)).toEqual(["kept", "removed", "linked"]);

    // The edit form sends the removal; "linked" is in both lists: it stays (the link wins).
    const put = await saveReportRoute(
      request(`http://localhost/api/projects/${W.projectA}/daily-reports/${day}`, "PUT", { workDone: "Couverture", mediaIds: [linked], excludedMediaIds: [removed, linked] }),
      reportParams(),
    );
    expect(put.status, JSON.stringify(await put.clone().json())).toBeLessThan(300);

    const report = await detail();
    expect(report?.photos.map((photo) => photo.title)).toEqual(["kept", "linked"]);
    expect(report?.photoCount).toBe(2);
    expect(report?.excludedMediaIds).toEqual([removed]);
    const list = await listDailyReports({ companyId: W.A.companyId, projectId: W.projectA, from: day, to: day, actor });
    expect(list.success && list.data.map((row) => row.photoCount)).toEqual([2]);
    expect((await pdfSource()).reports[0].photos.map((photo) => photo.name)).toEqual(["kept", "linked"]);

    // The photo itself is untouched (Documents › Photos still has it).
    const photos = await listProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, query: projectMediaListQuerySchema.parse({}) });
    expect(photos.items.map((row) => row._id)).toContain(removed);

    // Saving again with the same exclusion keeps it out; saving without it brings the photo back.
    await saveReport({ mediaIds: [linked], excludedMediaIds: [removed] });
    expect((await detail())?.photos.map((photo) => photo.title)).toEqual(["kept", "linked"]);
    await saveReport({ mediaIds: [linked] });
    expect((await detail())?.photos.map((photo) => photo.title)).toEqual(["kept", "removed", "linked"]);
  });

  it("refuses an invalid id in excludedMediaIds", () => {
    expect(upsertDailyReportSchema.safeParse({ workDone: "x", excludedMediaIds: ["nope"] }).success).toBe(false);
    expect(upsertDailyReportSchema.parse({ workDone: "x" }).excludedMediaIds).toEqual([]);
  });
});

describe("R31: headcount agreement", () => {
  it("1 (1 salarié, 0 sous-traitant) / 3 (1 salarié, 2 sous-traitants)", () => {
    expect(dailyReportHeadcountText("fr", { total: 1, company: 1, subcontractors: 0 })).toBe("1 (1 salarié, 0 sous-traitant)");
    expect(dailyReportHeadcountText("fr", { total: 3, company: 1, subcontractors: 2 })).toBe("3 (1 salarié, 2 sous-traitants)");
    expect(dailyReportHeadcountText("fr", { total: 4, company: 2, subcontractors: 2 })).toBe("4 (2 salariés, 2 sous-traitants)");
    expect(dailyReportHeadcountText("en", { total: 1, company: 1, subcontractors: 0 })).not.toMatch(/\b1 [a-z]+s\b.*\(/);
  });
});
