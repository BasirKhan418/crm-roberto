/**
 * M06/F3: pure helpers of the History tab (lib/media/ui-timeline.ts): deep-link targets, icons, detail lines,
 * page flattening, the cursor key builder and the project tab query string.
 */
import { describe, expect, it } from "vitest";

import { auditChangeLine, flattenTimelinePages, projectTabSearch, stockQuantityLine, timelineIcon, timelineKey, timelineTarget, type TimelineEntry } from "@/lib/media/ui-timeline";

const ID = "64b7f0c2a1b2c3d4e5f60718";
const ID2 = "64b7f0c2a1b2c3d4e5f60719";
const entry = (overrides: Partial<TimelineEntry>): TimelineEntry => ({ type: "audit", id: ID, at: "2026-12-03T10:00:00.000Z", actor: { id: null, name: null }, summary: "", refs: {}, ...overrides });
const all = { canViewMessages: true, canViewPurchaseOrders: true };

describe("timelineTarget", () => {
  it("media → Photos tab lightbox", () => {
    expect(timelineTarget(entry({ type: "media", refs: { mediaId: ID } }), all)).toEqual({ kind: "tab", tab: "photos", params: { media: ID } });
    expect(timelineTarget(entry({ type: "media", refs: {} }), all)).toEqual({ kind: "tab", tab: "photos", params: { media: ID } });
  });
  it("message → Messages tab on the thread (only with projectChat:view)", () => {
    const item = entry({ type: "message", refs: { threadId: ID2 } });
    expect(timelineTarget(item, all)).toEqual({ kind: "tab", tab: "messages", params: { thread: ID2 } });
    expect(timelineTarget(item, { ...all, canViewMessages: false })).toBeNull();
    expect(timelineTarget(entry({ type: "message", refs: { threadId: "bad" } }), all)).toBeNull();
  });
  it("stock with a purchase order → /purchase-orders/<id> (only with purchaseOrders:view)", () => {
    const item = entry({ type: "stock", refs: { purchaseOrderId: ID2 } });
    expect(timelineTarget(item, all)).toEqual({ kind: "href", href: `/purchase-orders/${ID2}` });
    expect(timelineTarget(item, { ...all, canViewPurchaseOrders: false })).toBeNull();
    expect(timelineTarget(entry({ type: "stock", refs: { purchaseOrderId: null } }), all)).toBeNull();
  });
  it("audit and unknown types → none", () => {
    expect(timelineTarget(entry({ type: "audit" }), all)).toBeNull();
    expect(timelineTarget(entry({ type: "something" }), all)).toBeNull();
  });
});

describe("timelineIcon", () => {
  it.each([
    [{ type: "media", refs: { kind: "photo", category: "progress" } }, "photo"],
    [{ type: "media", refs: { kind: "video", category: "progress" } }, "video"],
    [{ type: "media", refs: { kind: "document", category: "document" } }, "document"],
    [{ type: "media", refs: { kind: "comment", category: "other" } }, "comment"],
    [{ type: "media", refs: { kind: "photo", category: "defect" } }, "alert"],
    [{ type: "media", refs: { kind: "comment", category: "incident" } }, "alert"],
    [{ type: "media", refs: { kind: "photo", category: "unexpected" } }, "alert"],
    [{ type: "message", refs: {} }, "message"],
    [{ type: "stock", refs: { movementType: "receipt" } }, "receipt"],
    [{ type: "stock", refs: { movementType: "consumption" } }, "consumption"],
    [{ type: "audit", refs: {} }, "audit"],
  ] as const)("%o → %s", (overrides, expected) => {
    expect(timelineIcon(entry(overrides as Partial<TimelineEntry>))).toBe(expected);
  });
});

describe("stockQuantityLine", () => {
  it("quantity (absolute, ≤ 3 decimals, locale), unit, material", () => {
    expect(stockQuantityLine(entry({ type: "stock", refs: { quantity: -2.5, unit: "m²", materialName: "Tiles" } }), "en")).toBe("2.5 m² Tiles");
    expect(stockQuantityLine(entry({ type: "stock", refs: { quantity: 1234.5678, unit: "kg", materialName: "Cement" } }), "fr")).toBe("1\u202f234,568 kg Cement");
  });
  it("partial data and non-stock items", () => {
    expect(stockQuantityLine(entry({ type: "stock", refs: { materialName: "Sand" } }), "en")).toBe("Sand");
    expect(stockQuantityLine(entry({ type: "stock", refs: {} }), "en")).toBeNull();
    expect(stockQuantityLine(entry({ type: "media", refs: { quantity: 1 } }), "en")).toBeNull();
  });
});

describe("client list 23 Dec 2026 §7: records filed on the project", () => {
  it("never shows a storage key; a known field keeps its name", () => {
    for (const field of ["clientReport", "loadingSlip", "thread:64b7f0c2a1b2c3d4e5f60718", "planningRelease", "somethingNew"]) {
      expect(auditChangeLine(entry({ refs: { action: "created", field, to: "x" } }), { locale: "fr" }), field).toBeNull();
    }
    expect(auditChangeLine(entry({ refs: { field: "name", from: "A", to: "B" } }), { locale: "fr" })).toBe("Nom : A → B");
  });
  it("keeps the two events of one record when pages are joined", () => {
    const items = [entry({ type: "task", refs: { event: "done" } }), entry({ type: "task", refs: { event: "created" } }), entry({ type: "task", refs: { event: "created" } })];
    expect(flattenTimelinePages([{ success: true, items, nextCursor: null }]).map((item) => item.refs.event)).toEqual(["done", "created"]);
  });
  it("a payment leads to its invoice", () => {
    expect(timelineTarget(entry({ type: "payment", refs: { invoiceId: ID2 } }), all)).toEqual({ kind: "href", href: `/invoices/${ID2}` });
  });
});

describe("auditChangeLine", () => {
  it("field with from → to when the API returned values", () => {
    expect(auditChangeLine(entry({ refs: { field: "status", from: "planned", to: "in_progress" } }))).toBe("status: planned → in_progress");
    expect(auditChangeLine(entry({ refs: { field: "name", from: null, to: "" } }))).toBe("name: – → –");
  });
  it("only the field name when the values were stripped (money), nothing without a field", () => {
    expect(auditChangeLine(entry({ refs: { field: "budget.amountExclTax" } }))).toBe("budget.amountExclTax");
    expect(auditChangeLine(entry({ refs: { action: "created", field: null } }))).toBeNull();
    expect(auditChangeLine(entry({ type: "stock", refs: { field: "x" } }))).toBeNull();
  });
});

describe("flattenTimelinePages", () => {
  it("keeps order and drops duplicates by type + id", () => {
    const a = entry({ type: "media", id: ID });
    const b = entry({ type: "audit", id: ID });
    const c = entry({ type: "message", id: ID2 });
    expect(flattenTimelinePages([{ success: true, items: [a, b], nextCursor: "x" }, undefined, { success: true, items: [b, c], nextCursor: null }])).toEqual([a, b, c]);
    expect(flattenTimelinePages(undefined)).toEqual([]);
  });
});

describe("timelineKey", () => {
  const key = timelineKey("p1", 30);
  it("first page without a cursor, next pages with the previous page's cursor (encoded)", () => {
    expect(key(0, null)).toBe("/api/projects/p1/timeline?limit=30");
    expect(key(1, { success: true, items: [], nextCursor: "abc_-1" })).toBe("/api/projects/p1/timeline?limit=30&cursor=abc_-1");
  });
  it("stops after a page without a next cursor, and without a project", () => {
    expect(key(2, { success: true, items: [], nextCursor: null })).toBeNull();
    expect(timelineKey(null, 30)(0, null)).toBeNull();
  });
});

describe("projectTabSearch", () => {
  it("sets the tab and the deep-link params, keeps the others, drops older deep links", () => {
    expect(projectTabSearch("?tab=history&foo=1&media=old&task=t1", "photos", { media: ID })).toBe(`?tab=photos&foo=1&media=${ID}`);
    expect(projectTabSearch("", "messages", { thread: ID2 })).toBe(`?tab=messages&thread=${ID2}`);
    expect(projectTabSearch("tab=history", "photos", {})).toBe("?tab=photos");
  });
});
