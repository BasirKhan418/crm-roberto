/**
 * M06/F4: conversation state helpers (lib/chat/ui-messages.ts): polled newest page + "Load older" pages of the cursor
 * API, the 402 quota body, the shared-photos gallery, the day separators.
 */
import { describe, expect, it } from "vitest";

import { mergeMessages, messageDayKey, newestMessageId, olderCursor, readQuotaDetails, sharedPhotos, UI_USAGE_METRICS } from "@/lib/chat/ui-messages";
import { USAGE_METRICS } from "@/lib/usage/quotas";

const msg = (id: string, createdAt: string, body = id) => ({ _id: id, createdAt, body });

describe("mergeMessages", () => {
  it("orders chronologically across pages (older pages first, then the polled newest page)", () => {
    const older2 = [msg("a1", "2026-12-01T08:00:00.000Z"), msg("a2", "2026-12-01T08:05:00.000Z")];
    const older1 = [msg("b1", "2026-12-01T09:00:00.000Z")];
    const latest = [msg("c1", "2026-12-02T10:00:00.000Z"), msg("c2", "2026-12-02T10:01:00.000Z")];
    expect(mergeMessages(older1, older2, latest).map((item) => item._id)).toEqual(["a1", "a2", "b1", "c1", "c2"]);
  });

  it("drops duplicates (a message seen in an older page and in a re-polled page); the last list wins", () => {
    const older = [msg("x", "2026-12-01T08:00:00.000Z", "old copy")];
    const latest = [msg("x", "2026-12-01T08:00:00.000Z", "edited copy"), msg("y", "2026-12-01T09:00:00.000Z")];
    const merged = mergeMessages(older, latest);
    expect(merged.map((item) => item._id)).toEqual(["x", "y"]);
    expect(merged[0].body).toBe("edited copy");
  });

  it("breaks createdAt ties by _id like the API (createdAt, _id)", () => {
    const same = "2026-12-01T08:00:00.000Z";
    expect(mergeMessages([msg("665f00000000000000000002", same), msg("665f00000000000000000001", same)]).map((item) => item._id)).toEqual([
      "665f00000000000000000001",
      "665f00000000000000000002",
    ]);
    expect(mergeMessages([msg("b", same), msg("b", same)]).map((item) => item._id)).toEqual(["b"]);
  });

  it("accepts missing pages", () => {
    expect(mergeMessages(undefined, null, [])).toEqual([]);
    expect(mergeMessages(undefined, [msg("a", "2026-12-01T08:00:00.000Z")]).map((item) => item._id)).toEqual(["a"]);
  });
});

describe("olderCursor", () => {
  const more = (nextBefore: string) => ({ limit: 30, hasMore: true, nextBefore });
  const done = { limit: 30, hasMore: false, nextBefore: null };

  it("starts from the newest page's nextBefore", () => {
    expect(olderCursor(more("m30"), [])).toBe("m30");
  });

  it("continues from the last older page once one is loaded", () => {
    expect(olderCursor(more("m30"), [{ pagination: more("m60") }])).toBe("m60");
    expect(olderCursor(more("m30"), [{ pagination: more("m60") }, { pagination: more("m90") }])).toBe("m90");
  });

  it("is null when nothing older remains", () => {
    expect(olderCursor(done, [])).toBeNull();
    expect(olderCursor(more("m30"), [{ pagination: done }])).toBeNull();
    expect(olderCursor(null, [])).toBeNull();
    expect(olderCursor(undefined, [])).toBeNull();
    expect(olderCursor({ limit: 30, hasMore: true, nextBefore: null }, [])).toBeNull();
  });
});

describe("readQuotaDetails (402 body { metric, quota, used })", () => {
  it("keeps the client copy of the metrics equal to the server list", () => {
    expect([...UI_USAGE_METRICS]).toEqual([...USAGE_METRICS]);
  });

  it("reads a valid body", () => {
    expect(readQuotaDetails({ success: false, message: "x", metric: "voiceSeconds", quota: 600, used: 590 })).toEqual({ metric: "voiceSeconds", quota: 600, used: 590 });
    expect(readQuotaDetails({ metric: "storageBytes", quota: 0, used: 0 })).toEqual({ metric: "storageBytes", quota: 0, used: 0 });
  });

  it("ignores anything else", () => {
    expect(readQuotaDetails(null)).toBeNull();
    expect(readQuotaDetails("402")).toBeNull();
    expect(readQuotaDetails({})).toBeNull();
    expect(readQuotaDetails({ metric: "unknown", quota: 1, used: 1 })).toBeNull();
    expect(readQuotaDetails({ metric: "videoBytes", quota: "1", used: 1 })).toBeNull();
    expect(readQuotaDetails({ metric: "videoBytes", quota: 1, used: Number.NaN })).toBeNull();
    expect(readQuotaDetails({ metric: "videoBytes", quota: Number.POSITIVE_INFINITY, used: 1 })).toBeNull();
  });
});

describe("newestMessageId", () => {
  it("is the last (newest) item of a chronological page", () => {
    expect(newestMessageId([msg("a", "2026-12-01T08:00:00.000Z"), msg("b", "2026-12-01T09:00:00.000Z")])).toBe("b");
    expect(newestMessageId([])).toBeNull();
    expect(newestMessageId(null)).toBeNull();
    expect(newestMessageId(undefined)).toBeNull();
  });
});

describe("sharedPhotos", () => {
  it("lists the photos of the loaded messages newest first, once each, never other kinds", () => {
    const messages = [
      { media: [{ _id: "p1", title: "Before", kind: "photo" }] },
      { media: [] },
      {},
      { media: [{ _id: "v1", title: "Clip", kind: "video" }, { _id: "p2", title: null, kind: "photo" }, { _id: "p1", title: "Before", kind: "photo" }] },
    ];
    expect(sharedPhotos(messages)).toEqual([
      { _id: "p2", title: null },
      { _id: "p1", title: "Before" },
    ]);
    expect(sharedPhotos([])).toEqual([]);
  });
});

describe("messageDayKey", () => {
  it("uses the Luxembourg calendar day", () => {
    expect(messageDayKey("2026-12-02T22:30:00.000Z")).toBe("2026-12-02");
    expect(messageDayKey("2026-12-02T23:30:00.000Z")).toBe("2026-12-03");
    expect(messageDayKey("2026-07-01T22:30:00.000Z")).toBe("2026-07-02");
  });

  it("is empty for an invalid date", () => {
    expect(messageDayKey("nope")).toBe("");
  });
});
