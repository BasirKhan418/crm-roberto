/**
 * M06/B1.3 (M06-D7): purchase-order numbers "BC-YYYY-NNN" with the Luxembourg year and Counter key "po:<YYYY>".
 */
import { describe, expect, it } from "vitest";

import { formatPurchaseOrderNumber, purchaseOrderCounterKey, purchaseOrderYear } from "@/lib/numbering/purchase-order";

describe("purchase-order numbering", () => {
  it.each([
    [1, "BC-2026-001"],
    [9, "BC-2026-009"],
    [42, "BC-2026-042"],
    [999, "BC-2026-999"],
    [1000, "BC-2026-1000"],
  ])("seq %i → %s", (seq, number) => {
    expect(formatPurchaseOrderNumber(new Date("2026-06-15T10:00:00.000Z"), seq)).toBe(number);
  });

  it("uses the Luxembourg year: 31 Dec 23:30 UTC is already the next year in Luxembourg", () => {
    const instant = new Date("2026-12-31T23:30:00.000Z");
    expect(purchaseOrderYear(instant)).toBe(2027);
    expect(purchaseOrderCounterKey(instant)).toBe("po:2027");
    expect(formatPurchaseOrderNumber(instant, 1)).toBe("BC-2027-001");
  });

  it("keeps the year on 31 Dec 22:59 UTC (23:59 in Luxembourg)", () => {
    expect(purchaseOrderCounterKey(new Date("2026-12-31T22:59:00.000Z"))).toBe("po:2026");
  });
});
