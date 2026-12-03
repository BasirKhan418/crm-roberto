/**
 * M06/T1: storage keys + upload allow-lists of the M06 areas, edge cases not pinned by m06-keys.test.ts (B1) and
 * chat/storage-keys.test.ts (B6): upper-case ids (a key built from an upper-case id is still recognised, never
 * another company's), NUL / backslash / "." / empty segments, prefix confusion (a company id that is a prefix of
 * another, "chat" vs "chat-x"), file names with accents, slashes and 300 characters, every allow-listed MIME type of
 * the media and chat areas (and the derived stored extension), case / whitespace in MIME types, and the size limits.
 */
import { describe, expect, it } from "vitest";

import { buildChatAttachmentKey, chatThreadPrefix, isChatAttachmentKey } from "@/lib/chat/storage";
import { buildPurchaseOrderPdfKey } from "@/lib/materials/keys";
import { CHAT_ALLOWED_MIME_TYPES, CHAT_AUDIO_MIME_TYPES, MEDIA_ALLOWED_MIME_TYPES, MEDIA_MAX_UPLOAD_BYTES } from "@/lib/media/constants";
import { buildProjectMediaKeys, derivativeKeysOf, isProjectMediaOriginalKey } from "@/lib/media/keys";
import { mediaExtensionForMime } from "@/lib/media/upload-rules";
import { isCompanyStorageKey, MAX_STORAGE_FILE_NAME_LENGTH } from "@/lib/storage/keys";
import { UPLOAD_LIMITS, validateUpload } from "@/lib/storage/limits";

const COMPANY = "65a00000000000000000000a";
const PROJECT = "65b00000000000000000000b";
const THREAD = "65c00000000000000000000c";
const UUID = "4c1f6f0e-2a4b-4c5d-9e8f-0a1b2c3d4e5f";

describe("media keys", () => {
  it("an upper-case company id builds a lower-case prefix that the lower-case id recognises", () => {
    const keys = buildProjectMediaKeys({ companyId: COMPANY.toUpperCase(), projectId: PROJECT, extension: "jpg", id: UUID });
    expect(keys.original).toBe(`companies/${COMPANY}/media/${PROJECT}/${UUID}/original.jpg`);
    expect(isProjectMediaOriginalKey({ companyId: COMPANY, projectId: PROJECT, key: keys.original })).toBe(true);
    expect(isProjectMediaOriginalKey({ companyId: COMPANY.toUpperCase(), projectId: PROJECT, key: keys.original })).toBe(true);
  });

  it("an upper-case extension is stored lower-case; derivatives are always JPEG in the same folder", () => {
    const keys = buildProjectMediaKeys({ companyId: COMPANY, projectId: PROJECT, extension: "HEIC", id: UUID });
    expect(keys.original.endsWith("/original.heic")).toBe(true);
    expect(derivativeKeysOf(keys.original)).toEqual({ display: keys.display, thumb: keys.thumb });
    expect(keys.display.slice(0, keys.display.lastIndexOf("/"))).toBe(keys.original.slice(0, keys.original.lastIndexOf("/")));
  });

  it.each([
    ["a NUL byte", `companies/${COMPANY}/media/${PROJECT}/${UUID}/original.jpg\0`],
    ["a backslash", `companies/${COMPANY}/media/${PROJECT}\\${UUID}/original.jpg`],
    ["a '.' segment", `companies/${COMPANY}/media/./${PROJECT}/${UUID}/original.jpg`],
    ["an empty segment", `companies/${COMPANY}/media//${PROJECT}/${UUID}/original.jpg`],
    ["a leading slash", `/companies/${COMPANY}/media/${PROJECT}/${UUID}/original.jpg`],
    ["a company id that only starts like ours", `companies/${COMPANY}0/media/${PROJECT}/${UUID}/original.jpg`],
    ["an upper-case 'Media' area", `companies/${COMPANY}/Media/${PROJECT}/${UUID}/original.jpg`],
    ["an original with an extension over 10 characters", `companies/${COMPANY}/media/${PROJECT}/${UUID}/original.abcdefghijk`],
    ["an original without extension", `companies/${COMPANY}/media/${PROJECT}/${UUID}/original`],
    ["a non-v4-shaped uuid folder", `companies/${COMPANY}/media/${PROJECT}/4c1f6f0e-2a4b-0c5d-9e8f-0a1b2c3d4e5f/original.jpg`],
  ])("refuses %s", (_label, key) => {
    expect(isProjectMediaOriginalKey({ companyId: COMPANY, projectId: PROJECT, key })).toBe(false);
  });

  it("refuses everything for a malformed company or project id", () => {
    const key = buildProjectMediaKeys({ companyId: COMPANY, projectId: PROJECT, extension: "jpg", id: UUID }).original;
    expect(isProjectMediaOriginalKey({ companyId: "x", projectId: PROJECT, key })).toBe(false);
    expect(isProjectMediaOriginalKey({ companyId: COMPANY, projectId: null, key })).toBe(false);
    expect(isProjectMediaOriginalKey({ companyId: COMPANY, projectId: PROJECT, key: null })).toBe(false);
    expect(derivativeKeysOf(null as unknown as string)).toBeNull();
  });
});

describe("chat keys", () => {
  it("an upper-case thread id is normalised on build and on check", () => {
    const key = buildChatAttachmentKey({ companyId: COMPANY, threadId: THREAD.toUpperCase(), fileName: "Plan.PDF", id: UUID });
    expect(key).toBe(`companies/${COMPANY}/chat/${THREAD}/${UUID}-plan.pdf`);
    expect(chatThreadPrefix(COMPANY, THREAD.toUpperCase())).toBe(chatThreadPrefix(COMPANY, THREAD));
    expect(isChatAttachmentKey({ companyId: COMPANY, threadId: THREAD.toUpperCase(), key })).toBe(true);
  });

  it("file names: accents folded, path parts dropped, never longer than 80 characters, never empty", () => {
    const traversal = buildChatAttachmentKey({ companyId: COMPANY, threadId: THREAD, fileName: "../../etc/Réunion chantier.pdf", id: UUID });
    expect(traversal).toBe(`companies/${COMPANY}/chat/${THREAD}/${UUID}-reunion-chantier.pdf`);
    expect(isChatAttachmentKey({ companyId: COMPANY, threadId: THREAD, key: traversal })).toBe(true);
    const long = buildChatAttachmentKey({ companyId: COMPANY, threadId: THREAD, fileName: `${"é".repeat(300)}.webm`, id: UUID });
    expect(long.slice(long.lastIndexOf("/") + 38).length).toBeLessThanOrEqual(MAX_STORAGE_FILE_NAME_LENGTH);
    expect(long.endsWith(".webm")).toBe(true);
    for (const fileName of ["", null, undefined, "....", "///"]) {
      const key = buildChatAttachmentKey({ companyId: COMPANY, threadId: THREAD, fileName, id: UUID });
      expect(key, String(fileName)).toBe(`companies/${COMPANY}/chat/${THREAD}/${UUID}-file`);
    }
  });

  it.each([
    ["a NUL byte", `companies/${COMPANY}/chat/${THREAD}/${UUID}-a.pdf\0`],
    ["a backslash", `companies/${COMPANY}/chat/${THREAD}\\${UUID}-a.pdf`],
    ["an empty segment", `companies/${COMPANY}/chat//${THREAD}/${UUID}-a.pdf`],
    ["a 'chat-x' area", `companies/${COMPANY}/chat-x/${THREAD}/${UUID}-a.pdf`],
    ["a thread id that only starts like ours", `companies/${COMPANY}/chat/${THREAD}0/${UUID}-a.pdf`],
    ["a uuid without the dash separator", `companies/${COMPANY}/chat/${THREAD}/${UUID}a.pdf`],
    ["a media key of the same company", `companies/${COMPANY}/media/${PROJECT}/${UUID}/original.jpg`],
  ])("refuses %s", (_label, key) => {
    expect(isChatAttachmentKey({ companyId: COMPANY, threadId: THREAD, key })).toBe(false);
  });

  it("a key of another company is refused even with our thread id", () => {
    const other = "65a00000000000000000000f";
    expect(isChatAttachmentKey({ companyId: COMPANY, threadId: THREAD, key: buildChatAttachmentKey({ companyId: other, threadId: THREAD, fileName: "a.pdf", id: UUID }) })).toBe(false);
  });
});

describe("company keys and the purchase-order PDF", () => {
  it("legacy prefixes never match an empty string and never bypass the traversal guard", () => {
    expect(isCompanyStorageKey({ companyId: COMPANY, key: "expenses/x.pdf", legacyPrefixes: [""] })).toBe(false);
    expect(isCompanyStorageKey({ companyId: COMPANY, key: "expenses/../x.pdf", legacyPrefixes: ["expenses/"] })).toBe(false);
    expect(isCompanyStorageKey({ companyId: COMPANY, key: "expenses/x.pdf", legacyPrefixes: ["expenses/"] })).toBe(true);
  });

  it("a PO number made only of symbols falls back to purchase-order.pdf; an upper-case PO id is kept as given", () => {
    expect(buildPurchaseOrderPdfKey({ companyId: COMPANY, purchaseOrderId: PROJECT, number: "///" })).toBe(`companies/${COMPANY}/purchase-orders/${PROJECT}/purchase-order.pdf`);
    expect(buildPurchaseOrderPdfKey({ companyId: COMPANY, purchaseOrderId: PROJECT.toUpperCase(), number: "BC-2026-007" })).toBe(`companies/${COMPANY}/purchase-orders/${PROJECT.toUpperCase()}/BC-2026-007.pdf`);
    expect(() => buildPurchaseOrderPdfKey({ companyId: COMPANY, purchaseOrderId: null, number: "BC" })).toThrow();
  });
});

describe("allow-lists of the M06 areas", () => {
  it.each(MEDIA_ALLOWED_MIME_TYPES)("media accepts %s and stores it under a known extension (never .bin)", (mimeType) => {
    expect(validateUpload({ area: "media", contentType: mimeType, sizeBytes: 1 })).toEqual({ ok: true });
    expect(mediaExtensionForMime(mimeType)).toMatch(/^[a-z0-9]{2,5}$/);
    expect(mediaExtensionForMime(mimeType)).not.toBe("bin");
  });

  it.each(CHAT_ALLOWED_MIME_TYPES)("chat accepts %s", (mimeType) => {
    expect(validateUpload({ area: "chat", contentType: mimeType, sizeBytes: MEDIA_MAX_UPLOAD_BYTES })).toEqual({ ok: true });
  });

  it("voice notes are chat-only: refused in the media area", () => {
    for (const mimeType of CHAT_AUDIO_MIME_TYPES) expect(validateUpload({ area: "media", contentType: mimeType, sizeBytes: 1 }), mimeType).toMatchObject({ ok: false, reason: "content_type" });
  });

  it.each([
    ["text/html", "content_type"],
    ["image/svg+xml", "content_type"],
    ["application/javascript", "content_type"],
    ["application/x-msdownload", "content_type"],
    ["application/octet-stream", "content_type"],
    ["", "content_type"],
  ])("media and chat refuse %s", (mimeType, reason) => {
    expect(validateUpload({ area: "media", contentType: mimeType, sizeBytes: 1 })).toMatchObject({ ok: false, reason });
    expect(validateUpload({ area: "chat", contentType: mimeType, sizeBytes: 1 })).toMatchObject({ ok: false, reason });
  });

  it("MIME types are compared case- and whitespace-insensitively; size must be 1 … 200 MB", () => {
    expect(validateUpload({ area: "media", contentType: "  IMAGE/HEIC ", sizeBytes: 10 })).toEqual({ ok: true });
    expect(validateUpload({ area: "chat", contentType: "Audio/Webm", sizeBytes: 10 })).toEqual({ ok: true });
    expect(validateUpload({ area: "media", contentType: "image/jpeg", sizeBytes: 0 })).toMatchObject({ ok: false, reason: "size_missing" });
    expect(validateUpload({ area: "media", contentType: "image/jpeg", sizeBytes: Number.NaN })).toMatchObject({ ok: false, reason: "size_missing" });
    expect(validateUpload({ area: "media", contentType: "image/jpeg", sizeBytes: null })).toMatchObject({ ok: false, reason: "size_missing" });
    expect(validateUpload({ area: "media", contentType: "video/mp4", sizeBytes: MEDIA_MAX_UPLOAD_BYTES + 1 })).toMatchObject({ ok: false, reason: "size" });
    expect(validateUpload({ area: "chat", contentType: "audio/mp4", sizeBytes: MEDIA_MAX_UPLOAD_BYTES + 1 })).toMatchObject({ ok: false, reason: "size" });
  });

  it("purchase-order PDFs: application/pdf only, at most 10 MB", () => {
    expect(UPLOAD_LIMITS["purchase-orders"]).toEqual({ allowedContentTypes: ["application/pdf"], maxBytes: 10 * 1024 * 1024 });
    expect(validateUpload({ area: "purchase-orders", contentType: "image/png", sizeBytes: 1 })).toMatchObject({ ok: false, reason: "content_type" });
  });
});
