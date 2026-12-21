/**
 * M07/F1: lib/construction/ui-progress.ts — grouping by section, comma decimals, the server's own rules
 * (percent range, negative, below invoiced, overrun allowed / blocked), the end-of-day entries and error mapping.
 */
import { describe, expect, it } from "vitest";

import { batchEntries, batchErrorWorkItem, checkProgressInput, groupProgressItems, parseProgressText, type ProgressSummaryRow } from "@/lib/construction/ui-progress";

function row(partial: Partial<ProgressSummaryRow> & { _id: string }): ProgressSummaryRow {
  return {
    kind: "item",
    number: null,
    description: partial._id,
    unit: "m²",
    level: 1,
    parentId: null,
    order: 0,
    source: "quote",
    status: "not_started",
    contractQuantity: 100,
    completedQuantity: 0,
    completedPercent: 0,
    invoicedQuantity: 0,
    lastProgressAt: null,
    ...partial,
  };
}

describe("groupProgressItems", () => {
  it("groups items under their section in order, items before any section in an untitled group, skips notes and empty sections", () => {
    const groups = groupProgressItems([
      row({ _id: "loose", level: 0 }),
      row({ _id: "s1", kind: "section", number: "1", description: "ÉTANCHÉITÉ" }),
      row({ _id: "a", parentId: "s1" }),
      row({ _id: "note", kind: "note" }),
      row({ _id: "b" }),
      row({ _id: "s2", kind: "section", number: "2", description: "EMPTY" }),
      row({ _id: "s3", kind: "section", number: "3", description: "PEINTURE" }),
      row({ _id: "c", parentId: "s1" }),
      row({ _id: "d", parentId: "s3" }),
    ]);
    expect(groups.map((group) => [group.key, group.title, group.items.map((item) => item._id)])).toEqual([
      ["untitled", null, ["loose"]],
      ["s1", "ÉTANCHÉITÉ", ["a", "b", "c"]],
      ["s3", "PEINTURE", ["d"]],
    ]);
  });
});

describe("parseProgressText / checkProgressInput", () => {
  const base = { contractQuantity: 120, completedQuantity: 40, invoicedQuantity: 0, allowOverrun: false };

  it("accepts a comma or a dot; empty → empty; letters or too many decimals → invalid", () => {
    expect(parseProgressText("quantity", "12,5")).toBe(12.5);
    expect(parseProgressText("percent", "45.25")).toBe(45.25);
    expect(parseProgressText("percent", "45,255")).toBeUndefined();
    expect(checkProgressInput({ ...base, mode: "percent", text: " " })).toEqual({ state: "empty" });
    expect(checkProgressInput({ ...base, mode: "percent", text: "abc" })).toEqual({ state: "invalid", messageKey: "progress.validation.invalidValue" });
  });

  it("percent and quantity normalise like the server (54 of 120 m² = 45 %), corrections allowed", () => {
    expect(checkProgressInput({ ...base, mode: "percent", text: "45" })).toEqual({ state: "ok", value: 45, cumulativeQuantity: 54, cumulativePercent: 45, overrun: false, send: { mode: "percent", value: 45 } });
    expect(checkProgressInput({ ...base, mode: "quantity", text: "54" })).toMatchObject({ state: "ok", cumulativePercent: 45 });
    expect(checkProgressInput({ ...base, mode: "quantity", text: "10" })).toMatchObject({ state: "ok", cumulativeQuantity: 10 });
  });

  it("blocks below the invoiced quantity, above 100 % / the contract unless overrun is allowed (then warns)", () => {
    expect(checkProgressInput({ ...base, invoicedQuantity: 40, mode: "quantity", text: "39" })).toEqual({ state: "invalid", messageKey: "progress.ui.belowInvoiced" });
    expect(checkProgressInput({ ...base, mode: "quantity", text: "121" })).toEqual({ state: "invalid", messageKey: "progress.ui.overrunBlocked" });
    expect(checkProgressInput({ ...base, mode: "percent", text: "101" })).toEqual({ state: "invalid", messageKey: "progress.ui.overrunBlocked" });
    expect(checkProgressInput({ ...base, allowOverrun: true, mode: "quantity", text: "130" })).toMatchObject({ state: "ok", overrun: true, cumulativeQuantity: 130 });
    expect(checkProgressInput({ ...base, allowOverrun: true, mode: "percent", text: "1001" })).toEqual({ state: "invalid", messageKey: "progress.percentOutOfRange" });
  });
});

describe("batch helpers", () => {
  it("sends only rows with a value, lists invalid rows, maps entries.<i> back to the work item", () => {
    const ok = checkProgressInput({ contractQuantity: 10, completedQuantity: 0, invoicedQuantity: 0, allowOverrun: false, mode: "percent", text: "50" });
    const bad = checkProgressInput({ contractQuantity: 10, completedQuantity: 0, invoicedQuantity: 0, allowOverrun: false, mode: "percent", text: "x" });
    const result = batchEntries([
      { workItemId: "a", check: ok },
      { workItemId: "b", check: { state: "empty" } },
      { workItemId: "c", check: bad },
    ]);
    expect(result).toEqual({ entries: [{ workItemId: "a", mode: "percent", value: 50 }], invalidIds: ["c"] });
    expect(batchErrorWorkItem("entries.0.value", result.entries)).toBe("a");
    expect(batchErrorWorkItem("entries.4.value", result.entries)).toBeNull();
    expect(batchErrorWorkItem("recordedAt", result.entries)).toBeNull();
    expect(batchErrorWorkItem(undefined, result.entries)).toBeNull();
  });
});
