/**
 * M06/T1 "timeline merge ordering": the four sources (media, messages, stock, audit) sharing timestamps. A pure
 * simulation of the paging protocol of lib/projects/timeline.ts: each source answers "after the cursor" (the
 * afterCursor condition evaluated in memory), sorted (at, _id) desc, limited to limit + 1; mergeTimeline keeps
 * `limit`; the next cursor is the last item (encode → decode round trip). Over seeded data where up to 40 items share
 * the same millisecond across sources, every page size yields the complete total order: no duplicate, no gap.
 * Also: the same instant written with different ISO offsets is a tie, and the ordering is stable whatever the order
 * of the source lists.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import { afterCursor, compareTimelineItems, decodeTimelineCursor, encodeTimelineCursor, mergeTimeline, type TimelineCursor } from "@/lib/projects/timeline";

type Row = { at: string; id: string; source: string };

function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Evaluates the Mongo condition of afterCursor() on one row (what the database does). */
function matches(row: Row, cursor: TimelineCursor | null): boolean {
  const condition = afterCursor("at", cursor) as { at?: { $lte: Date }; $nor?: Array<{ at: Date; _id: { $gte: mongoose.Types.ObjectId } }> };
  if (!cursor) return Object.keys(condition).length === 0;
  const at = new Date(row.at).getTime();
  if (!(at <= condition.at!.$lte.getTime())) return false;
  const excluded = condition.$nor!.some((clause) => at === clause.at.getTime() && row.id >= String(clause._id.$gte));
  return !excluded;
}

function sourcePage(rows: Row[], cursor: TimelineCursor | null, take: number): Row[] {
  return rows.filter((row) => matches(row, cursor)).sort(compareTimelineItems).slice(0, take);
}

function pageThrough(sources: Row[][], limit: number): { pages: Row[][]; all: Row[] } {
  const pages: Row[][] = [];
  let cursor: TimelineCursor | null = null;
  for (let guard = 0; guard < 10_000; guard += 1) {
    const page = mergeTimeline(sources.map((rows) => sourcePage(rows, cursor, limit + 1)), limit);
    pages.push(page.items);
    if (!page.hasMore) break;
    const last = page.items[page.items.length - 1];
    cursor = decodeTimelineCursor(encodeTimelineCursor({ at: last.at, id: last.id }));
    expect(cursor).not.toBeNull();
  }
  return { pages, all: pages.flat() };
}

function world(seed: number) {
  const random = prng(seed);
  const base = Date.UTC(2026, 10, 20, 8);
  const sources = ["media", "message", "stock", "audit"].map((source) =>
    Array.from({ length: 30 + Math.floor(random() * 30) }, () => ({
      // Only 6 distinct instants: many ties inside one source and across sources.
      at: new Date(base + Math.floor(random() * 6) * 1000).toISOString(),
      id: new mongoose.Types.ObjectId().toHexString(),
      source,
    }))
  );
  const expected = sources.flat().sort(compareTimelineItems);
  return { sources, expected };
}

describe("paging across four sources with shared timestamps", () => {
  it.each([
    [1, 1],
    [1, 7],
    [2, 20],
    [3, 30],
    [4, 33],
    [5, 100],
    [6, 250],
  ])("seed %i, limit %i: the concatenated pages are exactly the total order", (seed, limit) => {
    const { sources, expected } = world(seed);
    const { pages, all } = pageThrough(sources, limit);
    expect(all.map((row) => row.id)).toEqual(expected.map((row) => row.id));
    expect(new Set(all.map((row) => row.id)).size).toBe(all.length);
    for (const page of pages.slice(0, -1)) expect(page).toHaveLength(limit);
    expect(pages[pages.length - 1].length).toBeGreaterThan(0);
  });

  it("items of one instant are ordered by id desc whatever their source; sources are interleaved, not grouped", () => {
    const at = "2026-11-20T08:00:00.000Z";
    const ids = Array.from({ length: 8 }, () => new mongoose.Types.ObjectId().toHexString()).sort();
    const sources = ["media", "message", "stock", "audit"].map((source, index) => [ids[index], ids[index + 4]].map((id) => ({ at, id, source })));
    const merged = mergeTimeline(sources, 8).items;
    expect(merged.map((row) => row.id)).toEqual([...ids].reverse());
    expect(merged.map((row) => row.source)).toEqual(["audit", "stock", "message", "media", "audit", "stock", "message", "media"]);
  });

  it("the order of the source lists does not change the page", () => {
    const { sources } = world(9);
    const forward = mergeTimeline(sources.map((rows) => sourcePage(rows, null, 21)), 20).items.map((row) => row.id);
    const reversed = mergeTimeline([...sources].reverse().map((rows) => sourcePage(rows, null, 21)), 20).items.map((row) => row.id);
    expect(reversed).toEqual(forward);
  });

  it("the same instant written with different offsets is a tie broken by id", () => {
    const a = { at: "2026-11-20T09:00:00.000+01:00", id: "0000000000000000000000ff" };
    const b = { at: "2026-11-20T08:00:00.000Z", id: "000000000000000000000001" };
    expect(compareTimelineItems(a, b)).toBeLessThan(0);
    expect(compareTimelineItems(b, a)).toBeGreaterThan(0);
  });

  it("a cursor at a shared instant excludes that instant's items with an id ≥ the cursor id only", () => {
    const at = new Date("2026-11-20T08:00:00.000Z");
    const cursor = { at, id: new mongoose.Types.ObjectId("00000000000000000000000a") };
    const rows: Row[] = ["000000000000000000000009", "00000000000000000000000a", "00000000000000000000000b"].map((id) => ({ at: at.toISOString(), id, source: "media" }));
    rows.push({ at: "2026-11-20T07:59:59.999Z", id: "0000000000000000000000ff", source: "stock" }, { at: "2026-11-20T08:00:00.001Z", id: "000000000000000000000000", source: "audit" });
    expect(rows.filter((row) => matches(row, cursor)).map((row) => row.id)).toEqual(["000000000000000000000009", "0000000000000000000000ff"]);
  });
});
