/**
 * Client report 17 Dec 2026 I13/R27, against a real database: a daily site report shows its linked photos AND the
 * project's photos of that day (Documents › Photos, Luxembourg business day, deduplicated, ordered by time), in the
 * report, the list count and the PDF source; a photo whose display rendition is not ready falls back to its JPEG / PNG
 * original in the PDF instead of being dropped.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import ProjectMedia from "@/db/models/ProjectMedia";
import {
  getDailyReport,
  listDailyReports,
  loadDailyReportsForPdf,
  pdfOriginalFallback,
  upsertDailyReport,
  type DailyReportActor,
} from "@/db/repository/daily-report";
import { addDays, businessToday, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { DAILY_REPORT_PDF_ORIGINAL_MAX_BYTES } from "@/lib/daily-reports/constants";
import { renderDailyReportPdf } from "@/lib/pdf/render-daily-report";
import { getStorageDriver } from "@/lib/storage/driver";
import { makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { upsertDailyReportSchema } from "@/validators/daily-report.schema";

import { buildConstructionWorld, type ConstructionWorld } from "../construction/b34-helpers";

let W: ConstructionWorld;
let actor: DailyReportActor;
const today = businessToday();
const day = addDays(today, -2);
const at = (d: string, time: string) => zonedWallTimeToUtc(d, time);

// 1 × 1 red PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildConstructionWorld();
  actor = { userId: W.manager.id, canManage: true };
});

async function media(params: Partial<Parameters<typeof makeProjectMedia>[0]> & { createdAt?: Date } = {}) {
  const { createdAt, ...rest } = params;
  const doc = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, uploadedBy: W.manager.id, ...rest });
  if (createdAt) await ProjectMedia.collection.updateOne({ _id: doc._id }, { $set: { createdAt } });
  return String(doc._id);
}

async function report(mediaIds: string[] = [], reportDay = day) {
  const saved = await upsertDailyReport({
    companyId: W.A.companyId,
    projectId: W.projectA,
    day: reportDay,
    input: upsertDailyReportSchema.parse({ workDone: "Couverture", mediaIds }),
    actor,
  });
  expect(saved.success).toBe(true);
}

describe("I13: the project's photos of the day belong to the report", () => {
  it("adds same-day photos (Luxembourg day, capturedAt else createdAt) to the linked ones, deduplicated, by time", async () => {
    const linkedOtherDay = await media({ title: "linked", capturedAt: at(addDays(day, -5), "09:00") });
    const morning = await media({ title: "morning", capturedAt: at(day, "08:15") });
    const lateEvening = await media({ title: "late", capturedAt: at(day, "23:30") }); // 21:30/22:30 UTC
    const noCaptureDate = await media({ title: "created", capturedAt: null, createdAt: at(day, "12:00") });
    // Not that day / not a photo / deleted / another project.
    await media({ title: "next day", capturedAt: at(addDays(day, 1), "00:30") });
    await media({ title: "previous day", capturedAt: at(addDays(day, -1), "23:59") });
    await media({ title: "video", kind: "video", capturedAt: at(day, "10:00") });
    const deleted = await media({ title: "deleted", capturedAt: at(day, "11:00") });
    await ProjectMedia.updateOne({ _id: deleted }, { $set: { deletedAt: new Date() } });
    await makeProjectMedia({ companyId: W.A.companyId, projectId: W.otherProjectA, uploadedBy: W.manager.id, capturedAt: at(day, "10:00") });

    // The morning photo is ALSO linked explicitly: listed once.
    await report([morning, linkedOtherDay]);

    const detail = await getDailyReport({ companyId: W.A.companyId, projectId: W.projectA, day, actor });
    expect(detail?.photos.map((photo) => photo._id)).toEqual([linkedOtherDay, morning, noCaptureDate, lateEvening]);
    expect(detail?.photoCount).toBe(4);

    const list = await listDailyReports({ companyId: W.A.companyId, projectId: W.projectA, from: addDays(day, -1), to: day, actor });
    expect(list.success && list.data.map((row) => row.photoCount)).toEqual([4]);

    const pdf = await loadDailyReportsForPdf({ companyId: W.A.companyId, projectId: W.projectA, from: day, to: day, actor, limit: 10 });
    expect(pdf.success).toBe(true);
    if (!pdf.success) return;
    expect(pdf.data.reports[0].photos.map((photo) => photo.name)).toEqual(["linked", "morning", "created", "late"]);
  });

  it("a report without any linked media still shows the day's photos (range PDF: each report its own day)", async () => {
    const first = await media({ title: "day 1", capturedAt: at(day, "10:00") });
    const second = await media({ title: "day 2", capturedAt: at(addDays(day, 1), "10:00") });
    await report([]);
    await report([], addDays(day, 1));
    const detail = await getDailyReport({ companyId: W.A.companyId, projectId: W.projectA, day, actor });
    expect(detail?.photos.map((photo) => photo._id)).toEqual([first]);
    const pdf = await loadDailyReportsForPdf({ companyId: W.A.companyId, projectId: W.projectA, from: day, to: addDays(day, 1), actor, limit: 10 });
    expect(pdf.success && pdf.data.reports.map((row) => row.photos.map((photo) => photo.name))).toEqual([["day 1"], ["day 2"]]);
    expect(second).toBeTruthy();
  });
});

describe("I13: PDF photos whose display rendition is not ready", () => {
  it("falls back to a JPEG / PNG original under the size cap, never to HEIC or oversized files", () => {
    expect(pdfOriginalFallback({ storageKey: "k.jpg", mimeType: "image/jpeg", sizeBytes: 1000 })).toEqual({ key: "k.jpg", mimeType: "image/jpeg" });
    expect(pdfOriginalFallback({ storageKey: "k.png", mimeType: "image/png", sizeBytes: 1000 })).toEqual({ key: "k.png", mimeType: "image/png" });
    expect(pdfOriginalFallback({ storageKey: "k.heic", mimeType: "image/heic", sizeBytes: 1000 })).toBeNull();
    expect(pdfOriginalFallback({ storageKey: "k.jpg", mimeType: "image/jpeg", sizeBytes: DAILY_REPORT_PDF_ORIGINAL_MAX_BYTES + 1 })).toBeNull();
    expect(pdfOriginalFallback({ storageKey: null, mimeType: "image/jpeg", sizeBytes: 1000 })).toBeNull();
  });

  it("the PDF source carries the original of an unprocessed photo, and the PDF embeds it", async () => {
    const key = `companies/${String(W.A.companyId)}/media/${W.projectA}/i13/original.png`;
    await getStorageDriver().putObject({ key, body: PNG, contentType: "image/png" });
    await media({
      title: "pending",
      capturedAt: at(day, "09:00"),
      processingStatus: "pending",
      original: { storageKey: key, originalName: "chantier.png", mimeType: "image/png", sizeBytes: PNG.length },
    });
    await media({
      title: "heic",
      capturedAt: at(day, "10:00"),
      processingStatus: "pending",
      original: { storageKey: `${key}.heic`, originalName: "x.heic", mimeType: "image/heic", sizeBytes: 100 },
    });
    await report([]);
    const pdf = await loadDailyReportsForPdf({ companyId: W.A.companyId, projectId: W.projectA, from: day, to: day, actor, limit: 10 });
    expect(pdf.success).toBe(true);
    if (!pdf.success) return;
    // Client report 18 Dec 2026 I13: each photo also carries its `original` (converted for the PDF when needed).
    expect(pdf.data.reports[0].photos).toMatchObject([
      { displayKey: null, fallback: { key, mimeType: "image/png" }, name: "pending" },
      { displayKey: null, fallback: null, name: "heic" },
    ]);

    const images = async (source: typeof pdf.data) => {
      const text = (await renderDailyReportPdf({ locale: "fr", companyId: W.A.companyId, source, period: null })).toString("latin1");
      expect(text.startsWith("%PDF")).toBe(true);
      return text.match(/\/Subtype \/Image/g)?.length ?? 0;
    };
    // With the fallback the PNG original is embedded; without it, the photo would only be counted.
    const withoutFallback = { ...pdf.data, reports: pdf.data.reports.map((row) => ({ ...row, photos: row.photos.map((photo) => ({ ...photo, fallback: null })) })) };
    expect(await images(pdf.data)).toBeGreaterThan(await images(withoutFallback));
  });
});
