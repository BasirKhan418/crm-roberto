/**
 * Client spec 21 Dec 2026 §3.3 — pure helpers of the client progress reports:
 *  - the interval of a frequency and the next due day (from the last report sent, else the project start);
 *  - the percent per main section (value-weighted like the project's overall %, or by quantity without prices);
 *  - the end date estimate (« estimation »): on time, or late by N days when the site is behind.
 */
import type { ClientReportFrequency } from "@/lib/client-reports/constants";

const DAY_MS = 86_400_000;

export function frequencyDays(frequency: ClientReportFrequency, everyDays?: number | null): number | null {
  if (frequency === "weekly") return 7;
  if (frequency === "biweekly") return 15;
  if (frequency === "monthly") return 30;
  if (frequency === "custom") return everyDays && everyDays > 0 ? Math.round(everyDays) : null;
  return null;
}

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The day the next report is due ("YYYY-MM-DD"), or null when the project has no frequency / no reference day. */
export function nextReportDue(params: { frequency: ClientReportFrequency; everyDays?: number | null; lastSentDay: string | null; startDay: string | null; createdDay?: string | null }): string | null {
  const days = frequencyDays(params.frequency, params.everyDays);
  // Browser re-test 22 Dec 2026: a project without a start date still gets its first reminder (counted from its creation).
  const reference = params.lastSentDay ?? params.startDay ?? params.createdDay ?? null;
  if (!days || !reference) return null;
  return addDays(reference, days);
}

export type SectionSource = { _id: string; kind: string; parentId: string | null; description: string; number: string | null; contractQuantity: number; completedQuantity: number; completedPercent: number; contractValue?: number; completedValue?: number };

const ROW_LABEL_MAX = 300;

/**
 * One row per top-level section, and one per line outside any section (client report 24 Dec 2026 P3-16: never a single
 * « Autres travaux » row that says nothing; `otherLabel` only names a line without any text).
 */
export function sectionPercents(items: readonly SectionSource[], otherLabel: string): Array<{ workItemId: string | null; label: string; percent: number }> {
  const byId = new Map(items.map((item) => [item._id, item]));
  const topOf = (item: SectionSource): SectionSource | null => {
    let current: SectionSource | undefined = item;
    let top: SectionSource | null = null;
    for (let guard = 0; current && guard < 50; guard += 1) {
      if (current.kind === "section") top = current;
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return top;
  };
  const groups = new Map<string, { workItemId: string | null; label: string; contract: number; done: number; order: number }>();
  items.forEach((item, order) => {
    if (item.kind !== "item") return;
    const top = topOf(item);
    const row = top ?? item;
    const key = row._id;
    const label = [row.number, row.description.split("\n")[0].trim()].filter(Boolean).join(" ").slice(0, ROW_LABEL_MAX) || otherLabel;
    const group = groups.get(key) ?? { workItemId: row._id, label, contract: 0, done: 0, order };
    // Value-weighted when the money is known; otherwise each line counts the same (its own %).
    if (typeof item.contractValue === "number" && item.contractValue > 0) {
      group.contract += item.contractValue;
      group.done += item.completedValue ?? 0;
    } else {
      group.contract += 100;
      group.done += Math.min(100, Math.max(0, item.completedPercent));
    }
    groups.set(key, group);
  });
  return [...groups.values()]
    .sort((a, b) => a.order - b.order)
    .map((group) => ({ workItemId: group.workItemId, label: group.label, percent: group.contract > 0 ? Math.round((group.done / group.contract) * 10000) / 100 : 0 }));
}

/**
 * End date estimate: on time when the progress keeps pace with the time elapsed (or no dates); otherwise the
 * remaining work at the pace so far, beyond the planned end. Never negative. The user can change it.
 */
export function estimateLateDays(params: { startDay: string | null; plannedEndDay: string | null; today: string; percent: number }): number {
  const { startDay, plannedEndDay, today } = params;
  const percent = Math.max(0, Math.min(100, params.percent));
  if (!plannedEndDay || percent >= 100) return 0;
  if (today > plannedEndDay) return Math.round((Date.parse(today) - Date.parse(plannedEndDay)) / DAY_MS);
  if (!startDay || percent <= 0 || today <= startDay) return 0;
  const elapsed = (Date.parse(today) - Date.parse(startDay)) / DAY_MS;
  const projectedEnd = Date.parse(startDay) + (elapsed / (percent / 100)) * DAY_MS;
  return Math.max(0, Math.round((projectedEnd - Date.parse(plannedEndDay)) / DAY_MS));
}

/** "Rapport n° 3 — 01/12/2026 au 15/12/2026"-style period text helpers. */
export function dayText(day: string | null): string {
  return day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : "";
}
