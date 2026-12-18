/**
 * M06/B5: pure upload rules of project media (presign + finalisation), unit-tested in tests/unit/media.
 *
 * - The MIME type must be in MEDIA_ALLOWED_MIME_TYPES; a "photo" is an image, a "video" a video; a "document" may be
 *   any allowed type (a PDF, an office file or a photographed document); "comment" never carries a file.
 * - Size: every file ≤ CompanySettings.media.maxUploadMb (default 25 MB). Decision (M06 B5.1 "video ≤ 200 MB only if
 *   videoMessages on"): a video LARGER than maxUploadMb is the paid video option: allowed up to MEDIA_MAX_UPLOAD_BYTES
 *   (200 MB) only when Company.featureFlags.videoMessages is on, and then it also counts against the videoBytes quota.
 *   Without the flag it is refused like any oversized file (400 sizeBytes).
 */
import {
  DEFAULT_MEDIA_SETTINGS,
  MEDIA_ALLOWED_MIME_TYPES,
  MEDIA_IMAGE_MIME_TYPES,
  MEDIA_MAX_UPLOAD_BYTES,
  MEDIA_VIDEO_MIME_TYPES,
  type ProjectMediaKind,
} from "@/lib/media/constants";
import { mediaExtension } from "@/lib/media/keys";

export const MB = 1024 * 1024;

/** display.jpg: longest side ≤ 2048 px, JPEG quality 82, no metadata. thumb.jpg: longest side ≤ 400 px. */
export const MEDIA_DISPLAY_MAX_PX = 2048;
export const MEDIA_DISPLAY_QUALITY = 82;
export const MEDIA_THUMB_MAX_PX = 400;
export const MEDIA_THUMB_QUALITY = 75;

/** Lifetime of a presigned PUT and of the draft token that finalises it (≤ 300 s, 00-GROUND-RULES §3.6). */
export const MEDIA_PRESIGN_EXPIRES_SECONDS = 300;

export type MediaSettings = { keepGps: boolean; maxUploadMb: number };

/** CompanySettings.media merged over the defaults (invalid values → default). */
export function normalizeMediaSettings(raw: Partial<Record<keyof MediaSettings, unknown>> | null | undefined): MediaSettings {
  const maxUploadMb = typeof raw?.maxUploadMb === "number" && Number.isFinite(raw.maxUploadMb) && raw.maxUploadMb >= 1 && raw.maxUploadMb <= 200 ? raw.maxUploadMb : DEFAULT_MEDIA_SETTINGS.maxUploadMb;
  return { keepGps: raw?.keepGps === true, maxUploadMb };
}

const lower = (value: string | null | undefined) => String(value ?? "").trim().toLowerCase();

export function isMediaImageMimeType(mimeType: string | null | undefined): boolean {
  return (MEDIA_IMAGE_MIME_TYPES as readonly string[]).includes(lower(mimeType));
}

/** Client report 18 Dec 2026 I13: image types every browser shows as they are (HEIC / HEIF need a conversion). */
export const MEDIA_BROWSER_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export function isBrowserImageMimeType(mimeType: string | null | undefined): boolean {
  return (MEDIA_BROWSER_IMAGE_MIME_TYPES as readonly string[]).includes(lower(mimeType));
}

export function isMediaVideoMimeType(mimeType: string | null | undefined): boolean {
  return (MEDIA_VIDEO_MIME_TYPES as readonly string[]).includes(lower(mimeType));
}

export function isAllowedMediaMimeType(mimeType: string | null | undefined): boolean {
  return (MEDIA_ALLOWED_MIME_TYPES as readonly string[]).includes(lower(mimeType));
}

export type UploadPlanFailure = { ok: false; field: "mimeType" | "kind" | "sizeBytes"; message: string };
export type UploadPlan = { ok: true; mimeType: string; isVideo: boolean; usesVideoOption: boolean; maxBytes: number } | UploadPlanFailure;

/** Largest size a file of this type may have for this company (bytes). */
export function maxBytesFor(params: { mimeType: string; settings: MediaSettings; videoMessages: boolean }): number {
  const standard = Math.floor(params.settings.maxUploadMb * MB);
  if (isMediaVideoMimeType(params.mimeType) && params.videoMessages) return Math.max(standard, MEDIA_MAX_UPLOAD_BYTES);
  return Math.min(standard, MEDIA_MAX_UPLOAD_BYTES);
}

/**
 * Checks a declared (presign) or stored (finalisation) file. Message keys are i18n keys of projectMedia.validation.*
 * (the caller wraps them with createI18nKey).
 */
export function planMediaUpload(params: {
  kind: ProjectMediaKind;
  mimeType: string;
  sizeBytes: number;
  settings: MediaSettings;
  videoMessages: boolean;
}): UploadPlan {
  const mimeType = lower(params.mimeType);
  if (params.kind === "comment") return { ok: false, field: "kind", message: "projectMedia.validation.commentHasNoFile" };
  if (!isAllowedMediaMimeType(mimeType)) return { ok: false, field: "mimeType", message: "projectMedia.validation.fileType" };
  if (params.kind === "photo" && !isMediaImageMimeType(mimeType)) return { ok: false, field: "mimeType", message: "projectMedia.validation.photoType" };
  if (params.kind === "video" && !isMediaVideoMimeType(mimeType)) return { ok: false, field: "mimeType", message: "projectMedia.validation.videoType" };
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) return { ok: false, field: "sizeBytes", message: "projectMedia.validation.fileSize" };
  const isVideo = isMediaVideoMimeType(mimeType);
  const maxBytes = maxBytesFor({ mimeType, settings: params.settings, videoMessages: params.videoMessages });
  if (params.sizeBytes > maxBytes) return { ok: false, field: "sizeBytes", message: "projectMedia.validation.fileTooLarge" };
  const standard = Math.floor(params.settings.maxUploadMb * MB);
  return { ok: true, mimeType, isVideo, usesVideoOption: isVideo && params.sizeBytes > standard, maxBytes };
}

const OFFICE_EXTENSIONS: Record<string, string> = {
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
};

/**
 * Extension of the stored original, derived from the (allow-listed) MIME type, never from the client's file name, so
 * "invoice.exe" declared as image/jpeg is stored as original.jpg.
 */
export function mediaExtensionForMime(mimeType: string): string {
  const type = lower(mimeType);
  return OFFICE_EXTENSIONS[type] ?? mediaExtension(null, type);
}

/** Longest-side fit used for display.jpg and thumb.jpg (never enlarges). Pure, for tests and the processor. */
export function fitInside(width: number, height: number, max: number): { width: number; height: number } {
  if (width <= max && height <= max) return { width, height };
  const ratio = Math.min(max / width, max / height);
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}
