/**
 * M06/B5: the "media-process" job (queue worker or inline after the API response, lib/media/schedule.ts).
 *
 * For an image (JPEG, PNG, WebP, HEIC/HEIF) of a pending media item:
 *   download the original → read EXIF date + GPS from the ORIGINAL bytes (exifr) → HEIC/HEIF → JPEG (lib/media/heic.ts,
 *   sharp's prebuilt libvips cannot decode HEVC) → sharp rotate() (EXIF orientation) → display.jpg (longest side ≤ 2048,
 *   quality 82) + thumb.jpg (longest side ≤ 400) → set dimensions, derivative keys, capturedAt (EXIF wins over the
 *   device hint) and location (EXIF wins; stored ONLY when CompanySettings.media.keepGps, else cleared) → "ready".
 * sharp writes no metadata unless asked (no withMetadata / keepExif here), so display.jpg and thumb.jpg carry no EXIF
 * and no GPS. Videos, PDFs and office files: no transcoding, no derivative, "ready".
 * The ORIGINAL object is only read, never written. sharp / exifr / heic-convert are loaded with dynamic imports, so a
 * route module never imports the native module at top level (M06 §9).
 * Failure: rethrown (BullMQ retries); on the last attempt the item becomes "failed" with a generic i18n error.
 */
import type { Readable } from "stream";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CompanySettings from "@/db/models/CompanySettings";
import ProjectMedia from "@/db/models/ProjectMedia";
import { createI18nKey } from "@/lib/i18n/messages";
import { readMediaExif } from "@/lib/media/exif";
import { derivativeKeysOf, isProjectMediaOriginalKey } from "@/lib/media/keys";
import {
  isMediaImageMimeType,
  MEDIA_DISPLAY_MAX_PX,
  MEDIA_DISPLAY_QUALITY,
  MEDIA_THUMB_MAX_PX,
  MEDIA_THUMB_QUALITY,
  normalizeMediaSettings,
} from "@/lib/media/upload-rules";
import { getStorageDriver } from "@/lib/storage/driver";

type ObjectIdT = mongoose.Types.ObjectId;

/** Originals larger than this are not decoded (the 200 MB upload ceiling is for videos, never processed). */
const MAX_IMAGE_BYTES = 60 * 1024 * 1024;

type MediaRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  kind: string;
  processingStatus: string;
  capturedAt?: Date | null;
  location?: { lat?: number | null; lng?: number | null; accuracyM?: number | null } | null;
  original?: { storageKey?: string | null; mimeType?: string | null } | null;
  deletedAt?: Date | null;
};

export type MediaProcessResult = { status: "ready" | "skipped" | "failed"; reason?: string; derivatives: boolean };

export const MEDIA_PROCESSING_FAILED = "projectMedia.processingFailed";

async function readAll(stream: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > limit) {
      stream.destroy();
      throw new Error("Original too large to process");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function keepGpsOf(companyId: ObjectIdT): Promise<boolean> {
  const row = await CompanySettings.findOne({ companyId }).select("media").lean<{ media?: { keepGps?: unknown; maxUploadMb?: unknown } } | null>();
  return normalizeMediaSettings(row?.media ?? null).keepGps;
}

const HEIC_TYPES = new Set(["image/heic", "image/heif"]);
const hasLocation = (value: MediaRow["location"]) => typeof value?.lat === "number" && typeof value?.lng === "number";
const EMPTY_LOCATION = { lat: null, lng: null, accuracyM: null };

/** Derivatives of an image buffer (pure sharp work, exported for the tests). */
export async function renderDerivatives(input: Buffer): Promise<{
  width: number;
  height: number;
  display: { buffer: Buffer; width: number; height: number };
  thumb: { buffer: Buffer; width: number; height: number };
}> {
  const sharp = (await import("sharp")).default;
  const metadata = await sharp(input, { failOn: "error" }).metadata();
  if (!metadata.width || !metadata.height) throw new Error("Image without dimensions");
  const swapped = (metadata.orientation ?? 1) >= 5;
  const width = swapped ? metadata.height : metadata.width;
  const height = swapped ? metadata.width : metadata.height;
  const display = await sharp(input, { failOn: "error" })
    .rotate()
    .resize({ width: MEDIA_DISPLAY_MAX_PX, height: MEDIA_DISPLAY_MAX_PX, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: MEDIA_DISPLAY_QUALITY })
    .toBuffer({ resolveWithObject: true });
  const thumb = await sharp(display.data)
    .resize({ width: MEDIA_THUMB_MAX_PX, height: MEDIA_THUMB_MAX_PX, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: MEDIA_THUMB_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return {
    width,
    height,
    display: { buffer: display.data, width: display.info.width, height: display.info.height },
    thumb: { buffer: thumb.data, width: thumb.info.width, height: thumb.info.height },
  };
}

async function markFailed(media: MediaRow, error: unknown): Promise<void> {
  console.error("[project-media:process] failed", String(media._id), error);
  await ProjectMedia.updateOne(
    { _id: media._id, companyId: media.companyId, processingStatus: "pending" },
    { $set: { processingStatus: "failed", processingError: createI18nKey(MEDIA_PROCESSING_FAILED) } }
  );
}

/**
 * Processes one media item of one company. Idempotent: an item that is no longer pending (already ready, failed by a
 * previous final attempt, or deleted) is skipped; the derivatives are simply rewritten when a job runs twice.
 */
export async function processProjectMedia(params: { companyId: string; mediaId: string; finalAttempt?: boolean }): Promise<MediaProcessResult> {
  if (!mongoose.isValidObjectId(params.companyId) || !mongoose.isValidObjectId(params.mediaId)) return { status: "skipped", reason: "invalid_id", derivatives: false };
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(params.companyId);
  const media = await ProjectMedia.findOne({ _id: new mongoose.Types.ObjectId(params.mediaId), companyId })
    .select("_id companyId projectId kind processingStatus capturedAt location original.storageKey original.mimeType deletedAt")
    .lean<MediaRow | null>();
  if (!media) return { status: "skipped", reason: "not_found", derivatives: false };
  if (media.deletedAt) return { status: "skipped", reason: "deleted", derivatives: false };
  if (media.processingStatus !== "pending") return { status: "skipped", reason: "not_pending", derivatives: false };

  const key = media.original?.storageKey ?? null;
  const mimeType = String(media.original?.mimeType ?? "").toLowerCase();

  try {
    const keepGps = await keepGpsOf(companyId);
    if (!key || !isMediaImageMimeType(mimeType)) {
      // Videos, PDFs, office files and comments: nothing to render. GPS hints follow the company setting.
      await ProjectMedia.updateOne(
        { _id: media._id, companyId, processingStatus: "pending" },
        { $set: { processingStatus: "ready", processingError: null, ...(keepGps ? {} : { location: EMPTY_LOCATION }) } }
      );
      return { status: "ready", derivatives: false };
    }
    if (!isProjectMediaOriginalKey({ companyId, projectId: media.projectId, key })) throw new Error("Unexpected original key");
    const derivativeKeys = derivativeKeysOf(key);
    if (!derivativeKeys) throw new Error("Unexpected original key");

    const original = await readAll(await getStorageDriver().getObjectStream(key), MAX_IMAGE_BYTES);
    const exif = await readMediaExif(original);
    const decodable = HEIC_TYPES.has(mimeType) ? await (await import("@/lib/media/heic")).convertHeicToJpeg(original) : original;
    const rendered = await renderDerivatives(decodable);

    const driver = getStorageDriver();
    await driver.putObject({ key: derivativeKeys.display, body: rendered.display.buffer, contentType: "image/jpeg" });
    await driver.putObject({ key: derivativeKeys.thumb, body: rendered.thumb.buffer, contentType: "image/jpeg" });

    const location = keepGps ? (exif.location ?? (hasLocation(media.location) ? media.location : null)) : null;
    const set: Record<string, unknown> = {
      processingStatus: "ready",
      processingError: null,
      "original.width": rendered.width,
      "original.height": rendered.height,
      "display.storageKey": derivativeKeys.display,
      "thumbnail.storageKey": derivativeKeys.thumb,
      "thumbnail.width": rendered.thumb.width,
      "thumbnail.height": rendered.thumb.height,
      location: location ? { lat: location.lat ?? null, lng: location.lng ?? null, accuracyM: location.accuracyM ?? null } : EMPTY_LOCATION,
      ...(exif.capturedAt ? { capturedAt: exif.capturedAt } : {}),
    };
    await ProjectMedia.updateOne({ _id: media._id, companyId, processingStatus: "pending" }, { $set: set });
    return { status: "ready", derivatives: true };
  } catch (error) {
    if (params.finalAttempt) {
      await markFailed(media, error);
      return { status: "failed", reason: "error", derivatives: false };
    }
    throw error;
  }
}
