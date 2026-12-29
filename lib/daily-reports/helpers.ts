/**
 * Site journal: pure helpers (client-safe, unit tested). Days are "YYYY-MM-DD" Luxembourg calendar days stored as
 * 00:00 UTC (lib/calendar/view.ts), like the planning and progress dates.
 */
import { unitText } from "@/lib/units/display";
import { addDays, dayDate, isDayString } from "@/lib/calendar/view";

import {
  DAILY_REPORT_RANGE_MAX_DAYS,
  type DailyReportStatus,
} from "./constants";

const DAY_MS = 24 * 60 * 60 * 1000;

export type StaffCountInput = {
  staff?: ReadonlyArray<unknown> | null;
  subcontractors?: ReadonlyArray<{ headcount?: number | null }> | null;
};

/** Company people present (one per listed user) + subcontractor headcounts. */
export function staffCount(report: StaffCountInput): {
  company: number;
  subcontractors: number;
  total: number;
} {
  const company = report.staff?.length ?? 0;
  const subcontractors = (report.subcontractors ?? []).reduce(
    (sum, row) => sum + Math.max(0, Math.trunc(Number(row.headcount) || 0)),
    0,
  );
  return { company, subcontractors, total: company + subcontractors };
}

/** True when the report notes a problem / incident, or a weather stoppage. */
export function hasProblems(report: {
  problems?: string | null;
  weatherStoppage?: { stopped?: boolean | null } | null;
}): boolean {
  return (
    Boolean(report.problems?.trim()) || report.weatherStoppage?.stopped === true
  );
}

/** "YYYY-MM" → first and last day of the month, or null. */
export function monthBounds(
  month: string,
): { from: string; to: string } | null {
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const from = `${month}-01`;
  if (!isDayString(from)) return null;
  const [year, monthIndex] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  return { from, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** "YYYY-MM" of a day. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** Next / previous month of "YYYY-MM". */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthIndex] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthIndex - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Inclusive day count of a range (1 for a single day). */
export function rangeLength(from: string, to: string): number {
  return (
    Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / DAY_MS) + 1
  );
}

export type RangeCheck =
  | { ok: true; from: string; to: string }
  | { ok: false; reason: "invalid" | "order" | "tooLong" };

/** A valid list / PDF range: two days, from ≤ to, at most DAILY_REPORT_RANGE_MAX_DAYS days. */
export function checkRange(
  from: unknown,
  to: unknown,
  maxDays = DAILY_REPORT_RANGE_MAX_DAYS,
): RangeCheck {
  if (!isDayString(from) || !isDayString(to))
    return { ok: false, reason: "invalid" };
  if (from > to) return { ok: false, reason: "order" };
  if (rangeLength(from, to) > maxDays) return { ok: false, reason: "tooLong" };
  return { ok: true, from, to };
}

/** A report may be written for today or an earlier day (Luxembourg), never for a future day. */
export function isFutureDay(day: string, today: string): boolean {
  return day > today;
}

/** Every day of a month in order (calendar grid). */
export function daysOfMonth(month: string): string[] {
  const bounds = monthBounds(month);
  if (!bounds) return [];
  const days: string[] = [];
  for (let day = bounds.from; day <= bounds.to; day = addDays(day, 1))
    days.push(day);
  return days;
}

/** Monday-first leading blanks of a month grid (0 … 6). */
export function monthLeadingBlanks(month: string): number {
  const bounds = monthBounds(month);
  if (!bounds) return 0;
  return (dayDate(bounds.from).getUTCDay() + 6) % 7;
}

export type DailyReportRules = {
  status: DailyReportStatus;
  authorId: string | null;
};

/** Content edits: drafts only (a validated report is locked until a manager unlocks it). */
export function canEditReport(
  report: Pick<DailyReportRules, "status">,
): boolean {
  return report.status === "draft";
}

/** Delete: drafts only, by their author or a manager (progress:manage). */
export function canDeleteReport(
  report: DailyReportRules,
  actor: { userId: string; canManage: boolean },
): boolean {
  return (
    report.status === "draft" &&
    (actor.canManage || report.authorId === actor.userId)
  );
}

/** Unlock: validated reports, managers only. */
export function canUnlockReport(
  report: Pick<DailyReportRules, "status">,
  actor: { canManage: boolean },
): boolean {
  return report.status === "validated" && actor.canManage;
}

/** Trimmed text or null (empty strings are not stored). */
export function cleanText(value: string | null | undefined): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text : null;
}

/** "5 / 12 °C" style temperature text (min / max), or null. French uses a decimal comma ("8,5 °C"). */
export function temperatureText(
  min: number | null | undefined,
  max: number | null | undefined,
  locale: "en" | "fr" = "en",
): string | null {
  const hasMin = typeof min === "number" && Number.isFinite(min);
  const hasMax = typeof max === "number" && Number.isFinite(max);
  const n = (value: number) => (locale === "fr" ? String(value).replace(".", ",") : String(value));
  if (hasMin && hasMax) return min === max ? `${n(min)} °C` : `${n(min)} / ${n(max)} °C`;
  if (hasMin) return `${n(min)} °C`;
  if (hasMax) return `${n(max)} °C`;
  return null;
}

/** File name of a PDF: journal-<project>-<day>.pdf or journal-<project>-<from>_<to>.pdf (safe characters only). */
export function dailyReportPdfFileName(
  projectNumber: string | null | undefined,
  from: string,
  to?: string | null,
): string {
  const project =
    (projectNumber || "projet")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "projet";
  return `journal-${project}-${to && to !== from ? `${from}_${to}` : from}.pdf`;
}

/**
 * Client spec 21 Dec 2026 §3.2 (browser re-test 22 Dec): a quote line recorded in the report, with what was done that
 * day: "1.2 Relevés d’étanchéité · +5 ml" or "… · Terminé" (`doneLabel` is the translated « Terminé »).
 */
export function reportWorkItemLabel(
  item: { _id: string; number: string | null; description: string; unit?: string | null },
  lines: ReadonlyArray<{ workItemId: string; quantity: number | null; completed: boolean }> | null | undefined,
  options: { locale: "fr" | "en"; doneLabel: string },
): string {
  const name = [item.number, item.description].filter(Boolean).join(" ");
  const line = (lines ?? []).find((entry) => entry.workItemId === item._id);
  if (!line) return name;
  if (line.completed) return `${name} · ${options.doneLabel}`;
  if (typeof line.quantity !== "number") return name;
  const quantity = new Intl.NumberFormat(options.locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 3 }).format(line.quantity);
  return `${name} · +${quantity}${item.unit ? ` ${unitText(item.unit)}` : ""}`;
}

/**
 * Client report 28 Dec 2026 BUG-12: what the panel of a day shows. `writing`: the form is already on screen — nothing the
 * server answers in the meantime (an error, somebody else's report, a session being read again) may take it away.
 */
export function dayScreen(state: {
  failed: boolean;
  loaded: boolean;
  hasReport: boolean;
  writing: boolean;
  canWrite: boolean;
  isFuture: boolean;
}): "loading" | "error" | "form" | "read" | "none" {
  if (state.writing) return "form";
  if (!state.loaded) return state.failed ? "error" : "loading";
  if (state.hasReport) return "read";
  return state.canWrite && !state.isFuture ? "form" : "none";
}
