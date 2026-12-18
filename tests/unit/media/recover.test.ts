/**
 * Client report 18 Dec 2026 I13: which media the web process takes over when the worker did not process them
 * (lib/media/recover.ts, pure part), and what the journal / Photos tab show meanwhile (lib/media/ui-gallery.ts).
 */
import { describe, expect, it } from "vitest";

import { MEDIA_RECOVERY_BATCH, MEDIA_RECOVERY_RETRY_MS, MEDIA_STALE_PENDING_MS, mediaRecoveryReason, selectRecoverableMedia } from "@/lib/media/recover";
import { PENDING_POLL_MAX_AGE_MS, hasRecentPendingPhoto, tileState } from "@/lib/media/ui-gallery";
import { isBrowserImageMimeType } from "@/lib/media/upload-rules";

const now = Date.UTC(2026, 11, 18, 10, 0, 0);
const ago = (ms: number) => new Date(now - ms);
const base = { _id: "m1", kind: "photo", original: { storageKey: "k" }, recoveryAt: null };
const QUEUE = "__i18n__:projectMedia.queueUnavailable";

describe("mediaRecoveryReason", () => {
  it("a pending item is left to the worker for 2 minutes, then taken over", () => {
    expect(mediaRecoveryReason({ ...base, processingStatus: "pending", updatedAt: ago(MEDIA_STALE_PENDING_MS - 1000) }, now)).toBeNull();
    expect(mediaRecoveryReason({ ...base, processingStatus: "pending", updatedAt: ago(MEDIA_STALE_PENDING_MS) }, now)).toBe("stalePending");
    expect(mediaRecoveryReason({ ...base, processingStatus: "pending", createdAt: ago(MEDIA_STALE_PENDING_MS + 1) }, now)).toBe("stalePending");
    // No date at all: never left stuck.
    expect(mediaRecoveryReason({ ...base, processingStatus: "pending" }, now)).toBe("stalePending");
  });

  it("a failed item is taken over only when the queue refused it", () => {
    expect(mediaRecoveryReason({ ...base, processingStatus: "failed", processingError: QUEUE }, now)).toBe("queueUnavailable");
    expect(mediaRecoveryReason({ ...base, processingStatus: "failed", processingError: "__i18n__:projectMedia.processingFailed" }, now)).toBeNull();
    expect(mediaRecoveryReason({ ...base, processingStatus: "ready" }, now)).toBeNull();
  });

  it("an item already claimed is not claimed again before the retry delay; comments and items without a file never", () => {
    const stale = { ...base, processingStatus: "pending", updatedAt: ago(60 * 60 * 1000) };
    expect(mediaRecoveryReason({ ...stale, recoveryAt: ago(MEDIA_RECOVERY_RETRY_MS - 1000) }, now)).toBeNull();
    expect(mediaRecoveryReason({ ...stale, recoveryAt: ago(MEDIA_RECOVERY_RETRY_MS) }, now)).toBe("stalePending");
    expect(mediaRecoveryReason({ ...stale, kind: "comment" }, now)).toBeNull();
    expect(mediaRecoveryReason({ ...stale, original: null }, now)).toBeNull();
  });
});

describe("selectRecoverableMedia", () => {
  it("takes the oldest stuck items first, at most the batch size", () => {
    const rows = [5, 9, 3, 7, 4].map((minutes) => ({ ...base, _id: `m${minutes}`, processingStatus: "pending", createdAt: ago(minutes * 60_000), updatedAt: ago(minutes * 60_000) }));
    const fresh = { ...base, _id: "fresh", processingStatus: "pending", createdAt: ago(1000), updatedAt: ago(1000) };
    expect(selectRecoverableMedia([...rows, fresh], now).map((row) => row._id)).toEqual(["m9", "m7", "m5"]);
    expect(selectRecoverableMedia([...rows, fresh], now)).toHaveLength(MEDIA_RECOVERY_BATCH);
    expect(selectRecoverableMedia([fresh], now)).toEqual([]);
    expect(selectRecoverableMedia(rows, now, 0)).toEqual([]);
  });
});

describe("what is shown while a photo has no rendition", () => {
  it("a photo with a preview is an image tile, whatever its processing status", () => {
    expect(tileState({ kind: "photo", processingStatus: "pending", hasThumbnail: false, preview: true })).toBe("image");
    expect(tileState({ kind: "photo", processingStatus: "failed", hasThumbnail: false, preview: true })).toBe("image");
    // HEIC not processed yet: no preview possible in a browser.
    expect(tileState({ kind: "photo", processingStatus: "pending", hasThumbnail: false, preview: false })).toBe("processing");
    expect(tileState({ kind: "photo", processingStatus: "failed", hasThumbnail: false, preview: false })).toBe("failed");
    expect(tileState({ kind: "photo", processingStatus: "ready", hasThumbnail: true, preview: false })).toBe("image");
  });

  it("only JPEG / PNG / WebP originals are shown inline", () => {
    expect(["image/jpeg", "image/png", "image/webp"].every(isBrowserImageMimeType)).toBe(true);
    expect(["image/heic", "image/heif", "image/svg+xml", "application/pdf", "video/mp4", ""].some(isBrowserImageMimeType)).toBe(false);
  });

  it("the journal polls while a recent photo is pending, and stops for an old one", () => {
    const iso = (ms: number) => new Date(now - ms).toISOString();
    expect(hasRecentPendingPhoto([{ kind: "photo", processingStatus: "pending", createdAt: iso(5000) }], now)).toBe(true);
    expect(hasRecentPendingPhoto([{ kind: "photo", processingStatus: "pending", createdAt: iso(PENDING_POLL_MAX_AGE_MS + 1) }], now)).toBe(false);
    expect(hasRecentPendingPhoto([{ kind: "photo", processingStatus: "ready", createdAt: iso(5000) }], now)).toBe(false);
    expect(hasRecentPendingPhoto([{ kind: "photo", processingStatus: "failed", createdAt: iso(5000) }], now)).toBe(false);
    expect(hasRecentPendingPhoto([], now)).toBe(false);
  });
});
