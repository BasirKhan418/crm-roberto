/**
 * Blocks of the main dashboard (pure, client-safe): the default order follows the company's industry
 * (CompanySettings.dashboardWidgets, filled by the industry template), and each user can then rearrange it.
 */
export const DASHBOARD_BLOCKS = ["smartActions", "operations", "financialOverview", "stats", "expensesToday", "myTickets", "collection", "activity", "recentQuotes", "recurrences", "construction", "garage"] as const;
export type DashboardBlockKey = (typeof DASHBOARD_BLOCKS)[number];
export type DashboardPrefs = { order: DashboardBlockKey[]; visible: Record<DashboardBlockKey, boolean> };

const WIDGET_BLOCKS: Record<string, DashboardBlockKey> = {
  "operations.overview": "operations",
  // Test report v3 I1: building trades open the dashboard with the Pilotage chantiers indicators.
  "construction.kpis": "construction",
  // Garage sector (§17): garages open the dashboard with the workshop indicators.
  "garage.kpis": "garage",
  "construction.alerts": "operations",
  "construction.charts": "operations",
  "tasks.mine": "operations",
  "financial.overview": "financialOverview",
  "financial.collection": "collection",
  "tickets.mine": "myTickets",
  "expenses.today": "expensesToday",
  "recurrences.upcoming": "recurrences",
};

const isBlock = (value: unknown): value is DashboardBlockKey => (DASHBOARD_BLOCKS as readonly unknown[]).includes(value);

/**
 * The Pilotage indicators first when the industry has them (report v3 I1), then smart actions, then the industry's
 * blocks in their order, then the others.
 */
export function defaultBlockOrder(widgetKeys: ReadonlyArray<string> | null | undefined): DashboardBlockKey[] {
  const industry = (widgetKeys ?? []).map((key) => WIDGET_BLOCKS[key]).filter(isBlock);
  const lead: DashboardBlockKey[] = industry.includes("construction") ? ["construction", "smartActions"] : industry.includes("garage") ? ["garage", "smartActions"] : ["smartActions"];
  return [...new Set<DashboardBlockKey>([...lead, ...industry, ...DASHBOARD_BLOCKS])];
}

export function defaultDashboardPrefs(widgetKeys: ReadonlyArray<string> | null | undefined): DashboardPrefs {
  return { order: defaultBlockOrder(widgetKeys), visible: Object.fromEntries(DASHBOARD_BLOCKS.map((key) => [key, true])) as DashboardPrefs["visible"] };
}

/** Saved preferences → a complete layout. A block added since they were saved goes to its default place. */
export function normalizeDashboardPrefs(raw: unknown, defaults: DashboardPrefs): DashboardPrefs {
  const saved = (raw && typeof raw === "object" ? raw : {}) as { order?: unknown; visible?: unknown };
  const order = [...new Set(Array.isArray(saved.order) ? saved.order.filter(isBlock) : [])];
  if (order.length === 0) order.push(...defaults.order);
  // A block the saved layout does not know goes right after the block it follows by default.
  defaults.order.forEach((key, index) => {
    if (order.includes(key)) return;
    const previous = defaults.order.slice(0, index).reverse().find((candidate) => order.includes(candidate));
    order.splice(previous ? order.indexOf(previous) + 1 : 0, 0, key);
  });
  const visible = (saved.visible && typeof saved.visible === "object" ? saved.visible : {}) as Record<string, unknown>;
  return {
    order,
    visible: Object.fromEntries(DASHBOARD_BLOCKS.map((key) => [key, typeof visible[key] === "boolean" ? visible[key] : defaults.visible[key]])) as DashboardPrefs["visible"],
  };
}

/** Layout saved before industries had one (it was stored on every visit, changed or not). */
const LEGACY_ORDER = DASHBOARD_BLOCKS.filter((key) => key !== "operations" && key !== "construction" && key !== "garage");

/** True when an older saved layout is the user's own choice, not the former default written automatically. */
export function isCustomLegacyLayout(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const { order, visible } = raw as { order?: unknown; visible?: Record<string, unknown> };
  const hidden = Object.values(visible ?? {}).some((value) => value === false);
  const known = Array.isArray(order) ? order.filter(isBlock) : [];
  return hidden || (known.length > 0 && known.join() !== LEGACY_ORDER.filter((key) => known.includes(key)).join());
}
