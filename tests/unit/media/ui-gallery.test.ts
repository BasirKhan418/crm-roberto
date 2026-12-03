/**
 * M06/F3: pure helpers of the Photos tab (lib/media/ui-gallery.ts): Luxembourg day grouping, de-duplication,
 * thumbnail sizes, tile states, pending detection, before/after pair, delete rule mirror, neighbours, formatting.
 */
import { describe, expect, it } from "vitest";

import {
  OWN_DELETE_WINDOW_MS,
  beforeAfterPair,
  canDeleteMediaItem,
  formatMediaInstant,
  groupByLuxembourgDay,
  hasPendingMedia,
  luxembourgDay,
  mediaTitle,
  neighbours,
  thumbDimensions,
  tileState,
  uniqueById,
  type MediaItem,
} from "@/lib/media/ui-gallery";

function media(overrides: Partial<MediaItem> & { _id: string }): MediaItem {
  return {
    projectId: "p",
    workItemId: null,
    kind: "photo",
    phase: "during",
    category: "progress",
    title: null,
    comment: null,
    file: null,
    thumbnail: null,
    hasThumbnail: false,
    hasDisplay: false,
    urls: { original: null, display: null, thumb: null },
    processingStatus: "ready",
    processingError: null,
    capturedAt: null,
    uploadedBy: { _id: "u1", name: "Tom" },
    sharedExternally: false,
    linkedAmendmentId: null,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe("luxembourgDay / groupByLuxembourgDay", () => {
  it("uses the Luxembourg calendar day (23:30 UTC in winter is the next day)", () => {
    expect(luxembourgDay("2026-12-02T23:30:00.000Z")).toBe("2026-12-03");
    expect(luxembourgDay("2026-07-01T22:30:00.000Z")).toBe("2026-07-02");
    expect(luxembourgDay("2026-12-02T22:59:00.000Z")).toBe("2026-12-02");
    expect(luxembourgDay(null)).toBeNull();
    expect(luxembourgDay("not a date")).toBeNull();
  });

  it("groups consecutive items by day in the input order, undated items last", () => {
    const items = [
      { id: "a", at: "2026-12-03T09:00:00.000Z" },
      { id: "b", at: "2026-12-02T23:30:00.000Z" },
      { id: "c", at: "2026-12-02T10:00:00.000Z" },
      { id: "d", at: null },
      { id: "e", at: "2026-11-30T10:00:00.000Z" },
    ];
    const groups = groupByLuxembourgDay(items, (item) => item.at);
    expect(groups.map((group) => [group.day, group.items.map((item) => item.id)])).toEqual([
      ["2026-12-03", ["a", "b"]],
      ["2026-12-02", ["c"]],
      ["2026-11-30", ["e"]],
      [null, ["d"]],
    ]);
  });

  it("empty input → no group", () => {
    expect(groupByLuxembourgDay([], () => null)).toEqual([]);
  });
});

describe("uniqueById", () => {
  it("keeps the first occurrence", () => {
    expect(uniqueById([{ _id: "1", v: 1 }, { _id: "2", v: 2 }, { _id: "1", v: 3 }])).toEqual([
      { _id: "1", v: 1 },
      { _id: "2", v: 2 },
    ]);
  });
});

describe("thumbDimensions", () => {
  it("stored thumbnail size first", () => {
    expect(thumbDimensions({ thumbnail: { width: 400, height: 300 }, file: { width: 4000, height: 3000 } as MediaItem["file"] })).toEqual({ width: 400, height: 300 });
  });
  it("else the original's aspect fitted in 400 px (never enlarged)", () => {
    expect(thumbDimensions({ thumbnail: null, file: { width: 3000, height: 4000 } as MediaItem["file"] })).toEqual({ width: 300, height: 400 });
    expect(thumbDimensions({ thumbnail: null, file: { width: 64, height: 48 } as MediaItem["file"] })).toEqual({ width: 64, height: 48 });
  });
  it("else a 400 px square", () => {
    expect(thumbDimensions({ thumbnail: { width: null, height: 10 }, file: null })).toEqual({ width: 400, height: 400 });
  });
});

describe("tileState / hasPendingMedia", () => {
  it.each([
    [{ kind: "comment", processingStatus: "ready", hasThumbnail: false }, "comment"],
    [{ kind: "photo", processingStatus: "failed", hasThumbnail: false }, "failed"],
    [{ kind: "photo", processingStatus: "ready", hasThumbnail: true }, "image"],
    [{ kind: "photo", processingStatus: "pending", hasThumbnail: false }, "processing"],
    [{ kind: "video", processingStatus: "ready", hasThumbnail: false }, "video"],
    [{ kind: "video", processingStatus: "pending", hasThumbnail: false }, "video"],
    [{ kind: "document", processingStatus: "ready", hasThumbnail: false }, "document"],
    [{ kind: "photo", processingStatus: "ready", hasThumbnail: false }, "document"],
  ] as const)("%o → %s", (item, expected) => {
    expect(tileState(item)).toBe(expected);
  });

  it("pending only for file items still processing", () => {
    expect(hasPendingMedia([{ kind: "photo", processingStatus: "ready" }])).toBe(false);
    expect(hasPendingMedia([{ kind: "comment", processingStatus: "pending" }])).toBe(false);
    expect(hasPendingMedia([{ kind: "photo", processingStatus: "ready" }, { kind: "video", processingStatus: "pending" }])).toBe(true);
  });
});

describe("beforeAfterPair", () => {
  const W = "w1";
  const items = [
    media({ _id: "b-old", workItemId: W, phase: "before", hasDisplay: true, capturedAt: "2026-11-01T10:00:00.000Z" }),
    media({ _id: "b-new", workItemId: W, phase: "before", hasDisplay: true, capturedAt: "2026-11-02T10:00:00.000Z" }),
    media({ _id: "b-pending", workItemId: W, phase: "before", hasDisplay: false, capturedAt: "2026-11-05T10:00:00.000Z" }),
    media({ _id: "a", workItemId: W, phase: "after", hasDisplay: true, capturedAt: "2026-11-20T10:00:00.000Z" }),
    media({ _id: "a-video", workItemId: W, kind: "video", phase: "after", hasDisplay: true, capturedAt: "2026-11-25T10:00:00.000Z" }),
    media({ _id: "other", workItemId: "w2", phase: "before", hasDisplay: true, capturedAt: "2026-11-02T10:00:00.000Z" }),
  ];
  it("newest before and after photos with a display image of the same work item", () => {
    const pair = beforeAfterPair({ workItemId: W }, items);
    expect(pair?.before._id).toBe("b-new");
    expect(pair?.after._id).toBe("a");
  });
  it("null without a work item or with one phase missing", () => {
    expect(beforeAfterPair({ workItemId: null }, items)).toBeNull();
    expect(beforeAfterPair({ workItemId: "w2" }, items)).toBeNull();
  });
});

describe("canDeleteMediaItem (mirror of the API rule)", () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const item = { uploadedBy: { _id: "u1", name: "Tom" }, createdAt: new Date(now - OWN_DELETE_WINDOW_MS).toISOString() };
  it("a manager always may", () => {
    expect(canDeleteMediaItem({ canManage: true, canCreate: true, userId: "u9", item: { ...item, createdAt: null }, now })).toBe(true);
  });
  it("the uploader within 24 h (inclusive)", () => {
    expect(canDeleteMediaItem({ canManage: false, canCreate: true, userId: "u1", item, now })).toBe(true);
    expect(canDeleteMediaItem({ canManage: false, canCreate: true, userId: "u1", item, now: now + 1 })).toBe(false);
  });
  it("nobody else, and not without projectMedia:create or a creation date", () => {
    expect(canDeleteMediaItem({ canManage: false, canCreate: true, userId: "u2", item, now })).toBe(false);
    expect(canDeleteMediaItem({ canManage: false, canCreate: false, userId: "u1", item, now })).toBe(false);
    expect(canDeleteMediaItem({ canManage: false, canCreate: true, userId: null, item, now })).toBe(false);
    expect(canDeleteMediaItem({ canManage: false, canCreate: true, userId: "u1", item: { ...item, createdAt: null }, now })).toBe(false);
  });
});

describe("neighbours", () => {
  it("previous / next in the loaded order", () => {
    expect(neighbours(["a", "b", "c"], "b")).toEqual({ previous: "a", next: "c" });
    expect(neighbours(["a", "b", "c"], "a")).toEqual({ previous: null, next: "b" });
    expect(neighbours(["a", "b", "c"], "c")).toEqual({ previous: "b", next: null });
    expect(neighbours(["a"], "z")).toEqual({ previous: null, next: null });
  });
});

describe("formatMediaInstant / mediaTitle", () => {
  it("formats in Luxembourg time per locale", () => {
    expect(formatMediaInstant("en", "2026-12-02T23:30:00.000Z")).toBe("3 Dec 2026, 00:30");
    expect(formatMediaInstant("fr", "2026-07-01T12:05:00.000Z")).toContain("14:05");
    expect(formatMediaInstant("en", null)).toBe("–");
    expect(formatMediaInstant("en", "nope")).toBe("–");
  });
  it("title, then file name, then the comment of a comment item, then the kind", () => {
    expect(mediaTitle("en", media({ _id: "1", title: "Wall" }))).toBe("Wall");
    expect(mediaTitle("en", media({ _id: "1", file: { originalName: "IMG.jpg" } as MediaItem["file"] }))).toBe("IMG.jpg");
    expect(mediaTitle("en", media({ _id: "1", kind: "comment", comment: "Water leak" }))).toBe("Water leak");
    expect(mediaTitle("fr", media({ _id: "1", kind: "video" }))).toBe("Vidéo");
  });
});
