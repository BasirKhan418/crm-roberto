/**
 * M06/F3: pure helpers of the media uploader (lib/media/ui-upload.ts): MIME detection, kind, local allow-list,
 * concurrency, draft reuse window, 402 body parsing and numbers, capture hint, details schema, create body.
 */
import { describe, expect, it } from "vitest";

import { MEDIA_ALLOWED_MIME_TYPES } from "@/lib/media/constants";
import {
  DRAFT_REUSE_MS,
  MEDIA_CAMERA_ACCEPT,
  MEDIA_PICKER_ACCEPT,
  PROBLEM_CATEGORIES,
  buildCreateMediaBody,
  canReuseDraft,
  captureHint,
  defaultUploaderDetails,
  isAcceptedMediaType,
  mediaKindForMime,
  normalizeUploaderDetails,
  mediaMimeType,
  quotaNumbers,
  readQuotaFailure,
  uploadConcurrency,
  uploaderDetailsSchema,
} from "@/lib/media/ui-upload";

const ID = "64b7f0c2a1b2c3d4e5f60718";
const KEY = "companies/c/media/p/u/original.jpg";

describe("accept attributes", () => {
  it("the picker takes images, videos and PDF; the camera only images (M05-D34)", () => {
    expect(MEDIA_PICKER_ACCEPT).toBe("image/*,video/*,application/pdf");
    expect(MEDIA_CAMERA_ACCEPT).toBe("image/*");
  });
});

describe("uploadConcurrency", () => {
  it("is sequential on phones and two in parallel on desktop", () => {
    expect(uploadConcurrency(true)).toBe(1);
    expect(uploadConcurrency(false)).toBe(2);
  });
});

describe("mediaMimeType", () => {
  it("lower-cases the browser type", () => {
    expect(mediaMimeType({ name: "a.JPG", type: "IMAGE/JPEG" })).toBe("image/jpeg");
  });
  it.each([
    ["IMG_0001.HEIC", "image/heic"],
    ["clip.mov", "video/quicktime"],
    ["clip.mp4", "video/mp4"],
    ["plan.pdf", "application/pdf"],
    ["photo.jpeg", "image/jpeg"],
    ["photo.webp", "image/webp"],
  ])("falls back to the extension when the browser gives no type (%s)", (name, expected) => {
    expect(mediaMimeType({ name, type: "" })).toBe(expected);
  });
  it("unknown extension → application/octet-stream", () => {
    expect(mediaMimeType({ name: "virus.exe", type: "" })).toBe("application/octet-stream");
    expect(mediaMimeType({ name: "noextension", type: "" })).toBe("application/octet-stream");
  });
});

describe("mediaKindForMime / isAcceptedMediaType", () => {
  it("images are photos, videos are videos, the rest documents", () => {
    expect(mediaKindForMime("image/heic")).toBe("photo");
    expect(mediaKindForMime("IMAGE/PNG")).toBe("photo");
    expect(mediaKindForMime("video/quicktime")).toBe("video");
    expect(mediaKindForMime("application/pdf")).toBe("document");
  });
  it("accepts exactly the server allow-list", () => {
    for (const type of MEDIA_ALLOWED_MIME_TYPES) expect(isAcceptedMediaType(type)).toBe(true);
    expect(isAcceptedMediaType("image/gif")).toBe(false);
    expect(isAcceptedMediaType("application/octet-stream")).toBe(false);
    expect(isAcceptedMediaType("audio/webm")).toBe(false);
  });
});

describe("canReuseDraft", () => {
  const now = 1_000_000_000;
  it("reuses an uploaded draft up to 240 s old", () => {
    expect(canReuseDraft({ signedAt: now - DRAFT_REUSE_MS, uploaded: true }, now)).toBe(true);
    expect(canReuseDraft({ signedAt: now, uploaded: true }, now)).toBe(true);
  });
  it("never reuses an older, a not uploaded, a future or a missing draft", () => {
    expect(canReuseDraft({ signedAt: now - DRAFT_REUSE_MS - 1, uploaded: true }, now)).toBe(false);
    expect(canReuseDraft({ signedAt: now - 1000, uploaded: false }, now)).toBe(false);
    expect(canReuseDraft({ signedAt: now + 1000, uploaded: true }, now)).toBe(false);
    expect(canReuseDraft(null, now)).toBe(false);
  });
});

describe("readQuotaFailure / quotaNumbers", () => {
  it("reads the 402 body of quotaExceededResponse", () => {
    expect(readQuotaFailure({ success: false, message: "x", metric: "storageBytes", quota: 10, used: 9 })).toEqual({ metric: "storageBytes", quota: 10, used: 9 });
  });
  it("rejects bodies without the numbers", () => {
    expect(readQuotaFailure(null)).toBeNull();
    expect(readQuotaFailure("402")).toBeNull();
    expect(readQuotaFailure({ metric: "storageBytes", quota: "10", used: 1 })).toBeNull();
    expect(readQuotaFailure({ quota: 10, used: 1 })).toBeNull();
  });
  it("formats bytes per locale and seconds as minutes", () => {
    const gb = 1024 * 1024 * 1024;
    expect(quotaNumbers({ metric: "storageBytes", quota: 10 * gb, used: 1.5 * gb }, "en")).toEqual({ used: "1.5 GB", limit: "10 GB" });
    expect(quotaNumbers({ metric: "videoBytes", quota: 10 * gb, used: 1.5 * gb }, "fr")).toEqual({ used: "1,5 Go", limit: "10 Go" });
    expect(quotaNumbers({ metric: "voiceSeconds", quota: 600, used: 61 }, "en")).toEqual({ used: "2 min", limit: "10 min" });
  });
});

describe("captureHint", () => {
  const now = Date.UTC(2026, 11, 3, 10, 0, 0);
  it("sends lastModified of photos and videos", () => {
    expect(captureHint({ lastModified: now - 60_000 }, "photo", now)).toBe(new Date(now - 60_000).toISOString());
    expect(captureHint({ lastModified: now - 60_000 }, "video", now)).toBe(new Date(now - 60_000).toISOString());
  });
  it("never for documents, a missing, zero or future value", () => {
    expect(captureHint({ lastModified: now - 60_000 }, "document", now)).toBeUndefined();
    expect(captureHint({}, "photo", now)).toBeUndefined();
    expect(captureHint({ lastModified: 0 }, "photo", now)).toBeUndefined();
    expect(captureHint({ lastModified: now + 120_000 }, "photo", now)).toBeUndefined();
    expect(captureHint({ lastModified: Number.NaN }, "photo", now)).toBeUndefined();
  });
});

describe("uploaderDetailsSchema", () => {
  it("standard mode: the API field rules only (comment optional)", () => {
    expect(uploaderDetailsSchema("standard").safeParse({ phase: "before", category: "progress", workItemId: "", comment: "" }).success).toBe(true);
    const bad = uploaderDetailsSchema("standard").safeParse({ phase: "later", category: "progress", workItemId: "x", comment: "" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((issue) => issue.path.join("."))).toEqual(expect.arrayContaining(["phase", "workItemId"]));
  });
  it("problem mode: alert category and comment required", () => {
    const schema = uploaderDetailsSchema("problem");
    const missing = schema.safeParse({ phase: "during", category: "progress", workItemId: "", comment: "  " });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual(
      expect.arrayContaining([
        ["category", "__i18n__:projectMedia.validation.invalidCategory"],
        ["comment", "__i18n__:projectMedia.validation.commentRequired"],
      ])
    );
    for (const category of PROBLEM_CATEGORIES) expect(schema.safeParse({ phase: "during", category, workItemId: ID, comment: "Leak" }).success).toBe(true);
  });
  it("comment longer than 4000 characters is refused with the API message", () => {
    const result = uploaderDetailsSchema("standard").safeParse({ phase: "during", category: "progress", workItemId: "", comment: "x".repeat(4001) });
    expect(result.error?.issues[0]?.message).toBe("__i18n__:projectMedia.validation.commentTooLong");
  });
});

describe("defaultUploaderDetails", () => {
  it("during + progress, or during + defect for a problem report", () => {
    expect(defaultUploaderDetails("standard")).toEqual({ phase: "during", category: "progress", workItemId: "", comment: "" });
    expect(defaultUploaderDetails("problem")).toEqual({ phase: "during", category: "defect", workItemId: "", comment: "" });
    expect(PROBLEM_CATEGORIES).toEqual(["defect", "incident", "unexpected"]);
  });
});

describe("buildCreateMediaBody", () => {
  const details = { phase: "before" as const, category: "defect" as const, workItemId: ID, comment: "  Crack  " };
  it("file body with the API schema (trimmed comment, capture hint)", () => {
    const result = buildCreateMediaBody(details, { kind: "photo", storageKey: KEY, mediaDraftToken: "token", capturedAt: "2026-12-03T10:00:00.000Z" });
    expect(result).toEqual({
      ok: true,
      body: { kind: "photo", phase: "before", category: "defect", workItemId: ID, comment: "Crack", storageKey: KEY, mediaDraftToken: "token", capturedAt: "2026-12-03T10:00:00.000Z" },
    });
  });
  it("no work item / no comment → null values; no capture hint → key absent", () => {
    const result = buildCreateMediaBody({ ...details, workItemId: "", comment: "" }, { kind: "video", storageKey: KEY, mediaDraftToken: "token" });
    expect(result.ok && result.body).toEqual({ kind: "video", phase: "before", category: "defect", workItemId: null, comment: null, storageKey: KEY, mediaDraftToken: "token" });
  });
  it("comment-only entry without a file", () => {
    const result = buildCreateMediaBody(details, null);
    expect(result.ok && result.body).toEqual({ kind: "comment", phase: "before", category: "defect", workItemId: ID, comment: "Crack" });
  });
  it("comment-only entry without a comment → the API's field error", () => {
    expect(buildCreateMediaBody({ ...details, comment: " " }, null)).toEqual({ ok: false, errors: { comment: "__i18n__:projectMedia.validation.commentRequired" } });
  });
  it("invalid work item → field error", () => {
    const result = buildCreateMediaBody({ ...details, workItemId: "nope" }, { kind: "photo", storageKey: KEY, mediaDraftToken: "token" });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors.workItemId).toBe("__i18n__:projectMedia.validation.invalidId");
  });
});

describe("normalizeUploaderDetails", () => {
  it("turns the resolver's nulls (empty comment / work item) back into empty strings", () => {
    expect(normalizeUploaderDetails({ phase: "after", category: "delivery", workItemId: null, comment: null }, "standard")).toEqual({ phase: "after", category: "delivery", workItemId: "", comment: "" });
  });
  it("falls back to the mode defaults for missing values", () => {
    expect(normalizeUploaderDetails({}, "problem")).toEqual({ phase: "during", category: "defect", workItemId: "", comment: "" });
  });
  it("a normalised resolver output builds a valid file body (no comment)", () => {
    const details = normalizeUploaderDetails(uploaderDetailsSchema("standard").parse({ phase: "during", category: "progress", workItemId: "", comment: "" }), "standard");
    const result = buildCreateMediaBody(details, { kind: "photo", storageKey: KEY, mediaDraftToken: "token" });
    expect(result.ok && result.body).toEqual({ kind: "photo", phase: "during", category: "progress", workItemId: null, comment: null, storageKey: KEY, mediaDraftToken: "token" });
  });
});
