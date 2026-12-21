/**
 * Client spec 21 Dec 2026 §4.1: « Générer des situations mensuelles du mois X au mois Y ». One situation (progress
 * invoice computed from the site progress) per month, planned on the last day of the month, numbered after the
 * situations already in the schedule. Pure: the schedule editor adds them as unsaved rows, the user saves.
 */

export const MONTHLY_SITUATIONS_MAX = 120;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isMonthString(value: string): boolean {
  return MONTH.test(value);
}

/** Last day (YYYY-MM-DD) of a month given as YYYY-MM. */
export function lastDayOfMonth(month: string): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

/** Months from `from` to `to` included (YYYY-MM); [] when invalid or reversed; at most MONTHLY_SITUATIONS_MAX. */
export function monthsBetween(from: string, to: string): string[] {
  if (!isMonthString(from) || !isMonthString(to) || from > to) return [];
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  const count = (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1;
  if (count > MONTHLY_SITUATIONS_MAX) return [];
  return Array.from({ length: count }, (_, offset) => {
    const date = new Date(Date.UTC(fromYear, fromMonth - 1 + offset, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export type MonthlySituation = { type: "progress"; mode: "from_progress"; value: null; label: string; plannedDate: string };

/**
 * The situations to add. `existingSituations` = situations already in the schedule (numbering continues after them);
 * a month that already has a situation planned in it is skipped (no double billing of a month).
 */
export function monthlySituations(params: {
  from: string;
  to: string;
  existingSituations: number;
  takenMonths?: ReadonlyArray<string>;
  locale: "fr" | "en";
}): MonthlySituation[] {
  const taken = new Set(params.takenMonths ?? []);
  const formatter = new Intl.DateTimeFormat(params.locale === "fr" ? "fr-FR" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  let number = Math.max(0, params.existingSituations);
  const result: MonthlySituation[] = [];
  for (const month of monthsBetween(params.from, params.to)) {
    if (taken.has(month)) continue;
    number += 1;
    const monthLabel = formatter.format(new Date(`${month}-01T00:00:00.000Z`));
    const label = params.locale === "fr" ? `Situation n° ${number} – ${monthLabel}` : `Progress claim no. ${number} – ${monthLabel}`;
    result.push({ type: "progress", mode: "from_progress", value: null, label, plannedDate: lastDayOfMonth(month) });
  }
  return result;
}
