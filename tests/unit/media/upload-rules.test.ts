/**
 * M06/B5 (T1): pure upload rules of project media: allow-list, kind ↔ type, CompanySettings.media.maxUploadMb, the paid
 * large-video option (videoMessages), settings normalisation, stored extension from the MIME type, longest-side fit.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_MEDIA_SETTINGS, MEDIA_ALLOWED_MIME_TYPES, MEDIA_MAX_UPLOAD_BYTES } from "@/lib/media/constants";
import {
  fitInside,
  isAllowedMediaMimeType,
  isMediaImageMimeType,
  isMediaVideoMimeType,
  MB,
  MEDIA_DISPLAY_MAX_PX,
  MEDIA_DISPLAY_QUALITY,
  MEDIA_PRESIGN_EXPIRES_SECONDS,
  MEDIA_THUMB_MAX_PX,
  maxBytesFor,
  mediaExtensionForMime,
  normalizeMediaSettings,
  planMediaUpload,
} from "@/lib/media/upload-rules";

const settings = { keepGps: false, maxUploadMb: 25 };

describe("constants", () => {
  it("display 2048 px / quality 82, thumbnail 400 px, presign ≤ 300 s", () => {
    expect([MEDIA_DISPLAY_MAX_PX, MEDIA_DISPLAY_QUALITY, MEDIA_THUMB_MAX_PX]).toEqual([2048, 82, 400]);
    expect(MEDIA_PRESIGN_EXPIRES_SECONDS).toBeLessThanOrEqual(300);
  });
});

describe("type helpers", () => {
  it.each([
    ["image/jpeg", true, false, true],
    ["IMAGE/HEIC", true, false, true],
    ["image/heif", true, false, true],
    ["image/png", true, false, true],
    ["image/webp", true, false, true],
    ["video/mp4", false, true, true],
    ["video/quicktime", false, true, true],
    ["application/pdf", false, false, true],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", false, false, true],
    ["image/svg+xml", false, false, false],
    ["image/gif", false, false, false],
    ["application/x-msdownload", false, false, false],
    ["text/html", false, false, false],
    ["", false, false, false],
  ])("%s → image %s, video %s, allowed %s", (type, image, video, allowed) => {
    expect(isMediaImageMimeType(type)).toBe(image);
    expect(isMediaVideoMimeType(type)).toBe(video);
    expect(isAllowedMediaMimeType(type)).toBe(allowed);
  });

  it("every allow-listed type is accepted for a document", () => {
    for (const type of MEDIA_ALLOWED_MIME_TYPES) expect(planMediaUpload({ kind: "document", mimeType: type, sizeBytes: 10, settings, videoMessages: false }).ok, type).toBe(true);
  });
});

describe("planMediaUpload", () => {
  it.each([
    ["photo", "image/jpeg", 10, true, undefined],
    ["photo", "application/pdf", 10, false, "mimeType"],
    ["photo", "video/mp4", 10, false, "mimeType"],
    ["video", "image/jpeg", 10, false, "mimeType"],
    ["video", "video/mp4", 10, true, undefined],
    ["document", "image/heic", 10, true, undefined],
    ["document", "text/plain", 10, false, "mimeType"],
    ["comment", "image/jpeg", 10, false, "kind"],
    ["photo", "image/jpeg", 0, false, "sizeBytes"],
    ["photo", "image/jpeg", -1, false, "sizeBytes"],
    ["photo", "image/jpeg", Number.NaN, false, "sizeBytes"],
    ["photo", "image/jpeg", 25 * MB, true, undefined],
    ["photo", "image/jpeg", 25 * MB + 1, false, "sizeBytes"],
  ] as const)("%s %s %d bytes → ok %s (%s)", (kind, mimeType, sizeBytes, ok, field) => {
    const plan = planMediaUpload({ kind, mimeType, sizeBytes, settings, videoMessages: false });
    expect(plan.ok).toBe(ok);
    if (!plan.ok) expect(plan.field).toBe(field);
  });

  it("follows maxUploadMb for every type; a larger video is the paid option (videoMessages, ≤ 200 MB, usesVideoOption)", () => {
    const small = { keepGps: false, maxUploadMb: 2 };
    expect(planMediaUpload({ kind: "photo", mimeType: "image/png", sizeBytes: 2 * MB, settings: small, videoMessages: true }).ok).toBe(true);
    expect(planMediaUpload({ kind: "photo", mimeType: "image/png", sizeBytes: 2 * MB + 1, settings: small, videoMessages: true }).ok).toBe(false);
    expect(planMediaUpload({ kind: "video", mimeType: "video/mp4", sizeBytes: 2 * MB, settings: small, videoMessages: false })).toMatchObject({ ok: true, isVideo: true, usesVideoOption: false });
    expect(planMediaUpload({ kind: "video", mimeType: "video/mp4", sizeBytes: 2 * MB + 1, settings: small, videoMessages: false })).toMatchObject({ ok: false, field: "sizeBytes", message: "projectMedia.validation.fileTooLarge" });
    expect(planMediaUpload({ kind: "video", mimeType: "video/mp4", sizeBytes: 2 * MB + 1, settings: small, videoMessages: true })).toMatchObject({ ok: true, usesVideoOption: true, maxBytes: MEDIA_MAX_UPLOAD_BYTES });
    expect(planMediaUpload({ kind: "video", mimeType: "video/quicktime", sizeBytes: MEDIA_MAX_UPLOAD_BYTES, settings: small, videoMessages: true }).ok).toBe(true);
    expect(planMediaUpload({ kind: "video", mimeType: "video/quicktime", sizeBytes: MEDIA_MAX_UPLOAD_BYTES + 1, settings: small, videoMessages: true }).ok).toBe(false);
    // A video declared as a document follows the same rule (the type decides, not the kind).
    expect(planMediaUpload({ kind: "document", mimeType: "video/mp4", sizeBytes: 30 * MB, settings, videoMessages: true })).toMatchObject({ ok: true, usesVideoOption: true });
  });

  it("maxBytesFor never exceeds the 200 MB ceiling and never goes under maxUploadMb for videos with the option", () => {
    expect(maxBytesFor({ mimeType: "image/jpeg", settings: { keepGps: false, maxUploadMb: 200 }, videoMessages: true })).toBe(MEDIA_MAX_UPLOAD_BYTES);
    expect(maxBytesFor({ mimeType: "video/mp4", settings: { keepGps: false, maxUploadMb: 10 }, videoMessages: false })).toBe(10 * MB);
    expect(maxBytesFor({ mimeType: "video/mp4", settings: { keepGps: false, maxUploadMb: 10 }, videoMessages: true })).toBe(MEDIA_MAX_UPLOAD_BYTES);
  });
});

describe("normalizeMediaSettings", () => {
  it.each([
    [null, DEFAULT_MEDIA_SETTINGS],
    [{}, DEFAULT_MEDIA_SETTINGS],
    [{ keepGps: true, maxUploadMb: 10 }, { keepGps: true, maxUploadMb: 10 }],
    [{ keepGps: "true", maxUploadMb: 0 }, { keepGps: false, maxUploadMb: 25 }],
    [{ keepGps: false, maxUploadMb: 500 }, { keepGps: false, maxUploadMb: 25 }],
    [{ maxUploadMb: Number.NaN }, { keepGps: false, maxUploadMb: 25 }],
    [{ maxUploadMb: 1 }, { keepGps: false, maxUploadMb: 1 }],
  ])("%j → %j", (raw, expected) => {
    expect(normalizeMediaSettings(raw as never)).toEqual(expected);
  });
});

describe("mediaExtensionForMime", () => {
  it.each([
    ["image/jpeg", "jpg"],
    ["IMAGE/HEIC", "heic"],
    ["image/heif", "heif"],
    ["image/png", "png"],
    ["image/webp", "webp"],
    ["video/mp4", "mp4"],
    ["video/quicktime", "mov"],
    ["application/pdf", "pdf"],
    ["application/msword", "doc"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
    ["application/vnd.ms-excel", "xls"],
    ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
    ["application/vnd.ms-powerpoint", "ppt"],
    ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"],
    ["application/vnd.oasis.opendocument.text", "odt"],
    ["application/vnd.oasis.opendocument.spreadsheet", "ods"],
    ["application/x-unknown", "bin"],
  ])("%s → %s", (type, extension) => {
    expect(mediaExtensionForMime(type)).toBe(extension);
  });
});

describe("fitInside", () => {
  it.each([
    [2600, 1400, 2048, 2048, 1103],
    [1400, 2600, 2048, 1103, 2048],
    [2048, 2048, 2048, 2048, 2048],
    [640, 480, 2048, 640, 480],
    [480, 640, 400, 300, 400],
    [10_000, 10, 400, 400, 1],
    [1, 1, 400, 1, 1],
  ])("%d × %d in %d → %d × %d", (width, height, max, w, h) => {
    expect(fitInside(width, height, max)).toEqual({ width: w, height: h });
  });
});
