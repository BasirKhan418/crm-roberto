/**
 * M06/B5 (T1 "timeline merge ordering"): pure parts of lib/projects/timeline.ts: total order (at desc, id desc),
 * merging per-source pages, cursor encode / decode (malformed → null), the "after cursor" condition, money audit fields.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import {
  afterCursor,
  compareTimelineItems,
  decodeTimelineCursor,
  encodeTimelineCursor,
  isMoneyAuditField,
  mergeTimeline,
  timelineQueries,
} from "@/lib/projects/timeline";

const item = (at: string, id: string) => ({ at, id });
const ID = (n: number) => n.toString(16).padStart(24, "0");

describe("compareTimelineItems / mergeTimeline", () => {
  it("orders by time desc, then id desc (ties across sources are deterministic)", () => {
    const rows = [item("2026-11-01T00:00:00.000Z", ID(5)), item("2026-11-02T00:00:00.000Z", ID(1)), item("2026-11-01T00:00:00.000Z", ID(9)), item("2026-11-01T00:00:00.000Z", ID(7))];
    expect(rows.sort(compareTimelineItems).map((row) => row.id)).toEqual([ID(1), ID(9), ID(7), ID(5)]);
    expect(compareTimelineItems(item("2026-11-01T00:00:00.000Z", ID(3)), item("2026-11-01T00:00:00.000Z", ID(3)))).toBe(0);
  });

  it("merges sorted lists, keeps `limit` items and reports whether more exist", () => {
    const media = [item("2026-11-05T00:00:00.000Z", ID(10)), item("2026-11-03T00:00:00.000Z", ID(11))];
    const messages = [item("2026-11-04T00:00:00.000Z", ID(20)), item("2026-11-03T00:00:00.000Z", ID(21))];
    const stock: ReturnType<typeof item>[] = [];
    const audit = [item("2026-11-06T00:00:00.000Z", ID(30))];
    expect(mergeTimeline([media, messages, stock, audit], 3)).toEqual({ items: [audit[0], media[0], messages[0]], hasMore: true });
    expect(mergeTimeline([media, messages, stock, audit], 5)).toEqual({ items: [audit[0], media[0], messages[0], messages[1], media[1]], hasMore: false });
    expect(mergeTimeline([[], [], [], []], 30)).toEqual({ items: [], hasMore: false });
  });
});

describe("cursor", () => {
  it("round trip", () => {
    const id = new mongoose.Types.ObjectId();
    const encoded = encodeTimelineCursor({ at: "2026-11-10T12:00:00.123Z", id: String(id) });
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    const decoded = decodeTimelineCursor(encoded);
    expect(decoded?.at.toISOString()).toBe("2026-11-10T12:00:00.123Z");
    expect(String(decoded?.id)).toBe(String(id));
    expect(decodeTimelineCursor(encodeTimelineCursor({ at: new Date("2026-01-01T00:00:00.000Z"), id }))?.at.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it.each([
    [""],
    [null],
    ["not base64!"],
    [Buffer.from("not json").toString("base64url")],
    [Buffer.from(JSON.stringify({ t: "x", i: ID(1) })).toString("base64url")],
    [Buffer.from(JSON.stringify({ t: 1, i: "nope" })).toString("base64url")],
    [Buffer.from(JSON.stringify({ t: 1, i: { $gt: "" } })).toString("base64url")],
    [Buffer.from(JSON.stringify({ t: 8.64e15 + 1, i: ID(1) })).toString("base64url")],
    ["a".repeat(201)],
  ])("%j → null", (raw) => {
    expect(decodeTimelineCursor(raw as string)).toBeNull();
  });

  it("afterCursor: (field ≤ at) minus (field = at AND _id ≥ id); nothing without a cursor", () => {
    const cursor = { at: new Date("2026-11-10T12:00:00.000Z"), id: new mongoose.Types.ObjectId(ID(7)) };
    expect(afterCursor("createdAt", cursor)).toEqual({ createdAt: { $lte: cursor.at }, $nor: [{ createdAt: cursor.at, _id: { $gte: cursor.id } }] });
    expect(afterCursor("createdAt", null)).toEqual({});
  });

  it("source queries: companyId first, project scoped, receipts / consumption only, project audit entries only", () => {
    const companyId = new mongoose.Types.ObjectId(ID(1));
    const projectId = new mongoose.Types.ObjectId(ID(2));
    const queries = timelineQueries(companyId, projectId, null, []);
    expect(Object.keys(queries.media.filter)[0]).toBe("companyId");
    expect(queries.media.filter).toMatchObject({ companyId, projectId, deletedAt: null, capturedAt: { $type: "date" } });
    expect(queries.message.filter).toMatchObject({ companyId, projectId, threadId: { $in: [] }, deletedAt: null });
    expect(queries.stock.filter).toMatchObject({ companyId, projectId, type: { $in: ["receipt", "consumption", "return", "site_receipt", "site_consumption"] } });
    expect(queries.audit.filter).toMatchObject({ companyId, entityType: "project", entityId: ID(2) });
    for (const query of Object.values(queries)) expect(Object.values(query.sort)).toEqual([-1, -1]);
  });
});

describe("isMoneyAuditField", () => {
  it.each([
    ["budget", true],
    ["budget.amountExclTax", true],
    ["unitCostExclTax", true],
    ["totalInclTax", true],
    ["hourlyCostRate", true],
    ["status", false],
    ["name", false],
    ["budgetHours", false],
    ["teamUserIds", false],
    ["", false],
    [null, false],
  ])("%s → %s", (field, money) => {
    expect(isMoneyAuditField(field)).toBe(money);
  });
});
