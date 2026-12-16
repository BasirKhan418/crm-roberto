import { describe, expect, it } from "vitest";

import { DASHBOARD_BLOCKS, defaultBlockOrder, defaultDashboardPrefs, isCustomLegacyLayout, normalizeDashboardPrefs } from "@/lib/dashboard/blocks";

describe("dashboard blocks", () => {
  it("without an industry keeps the standard order with the activity block after smart actions", () => {
    expect(defaultBlockOrder([])).toEqual([...DASHBOARD_BLOCKS]);
    expect(defaultBlockOrder(["unknown.widget"])).toEqual([...DASHBOARD_BLOCKS]);
  });

  it("a saved layout keeps its order and gets the new block at its default place", () => {
    const defaults = defaultDashboardPrefs(["operations.overview"]);
    const legacy = DASHBOARD_BLOCKS.filter((key) => key !== "operations" && key !== "stats");
    const saved = { order: ["stats", ...legacy], visible: { stats: false } };
    const prefs = normalizeDashboardPrefs(saved, defaults);
    expect(prefs.order.slice(0, 3)).toEqual(["stats", "smartActions", "operations"]);
    expect(new Set(prefs.order).size).toBe(DASHBOARD_BLOCKS.length);
    expect(prefs.visible.stats).toBe(false);
    expect(prefs.visible.operations).toBe(true);
  });

  it("building trades open on the Pilotage indicators, then smart actions", () => {
    expect(defaultBlockOrder(["construction.kpis", "operations.overview"]).slice(0, 3)).toEqual(["construction", "smartActions", "operations"]);
    expect(defaultBlockOrder(["operations.overview"])[0]).toBe("smartActions");
  });

  it("an older layout counts as the user's own only when something was hidden or moved", () => {
    const legacyDefault = DASHBOARD_BLOCKS.filter((key) => key !== "operations" && key !== "construction" && key !== "garage");
    expect(isCustomLegacyLayout({ order: legacyDefault, visible: Object.fromEntries(legacyDefault.map((key) => [key, true])) })).toBe(false);
    expect(isCustomLegacyLayout({ order: [...legacyDefault].reverse(), visible: {} })).toBe(true);
    expect(isCustomLegacyLayout({ order: legacyDefault, visible: { recentQuotes: false } })).toBe(true);
    expect(isCustomLegacyLayout(null)).toBe(false);
  });
});

describe("garage dashboard block", () => {
  it("leads the default order when the trade lists the workshop indicators", () => {
    expect(defaultBlockOrder(["garage.kpis", "operations.overview"]).slice(0, 3)).toEqual(["garage", "smartActions", "operations"]);
    expect(defaultBlockOrder(["operations.overview"])[0]).toBe("smartActions");
  });
});
