/**
 * M03/B3: calendar feed rules (pure, client-safe): sources, the module + feature each needs, range limits,
 * colours and the "date only" normalisation of computed deadlines (Europe/Luxembourg calendar day).
 */
import type { CompanyFeatureFlags, CompanyFeatureKey } from "@/lib/company-features";
import { BUSINESS_TIME_ZONE, zonedParts } from "@/lib/tasks/dates";

/** Manual entry types and reminder channels (CalendarEvent, M03 §4.3). */
/** Append-only. "reservation": equipment / vehicles reserved from the planning (shown in the planning, not the agenda). */
export const CALENDAR_EVENT_TYPES = ["appointment", "site_visit", "meeting", "reminder", "other", "reservation"] as const;
/** Universal Planning spec §3: the General agenda (client appointments, bookings) and the Internal one. */
export const CALENDAR_EVENT_SCOPES = ["general", "internal"] as const;
export type CalendarEventScope = (typeof CALENDAR_EVENT_SCOPES)[number];
export type CalendarEventType = (typeof CALENDAR_EVENT_TYPES)[number];
export const CALENDAR_REMINDER_CHANNELS = ["in_app", "email"] as const;
export type CalendarReminderChannel = (typeof CALENDAR_REMINDER_CHANNELS)[number];

export const CALENDAR_SOURCES = [
  "event",
  "quote_expiry",
  "invoice_due",
  "task_due",
  "supplier_payment_due",
  "follow_up",
  "project_start",
  "project_end",
  // Universal Planning spec (18 Dec 2026, §3): the Internal agenda. Internal events (meetings, training, closures…),
  // the staff's absences (read from the absence requests, never copied) and birthdays.
  "internal_event",
  "absence",
  "birthday",
] as const;
export type CalendarSource = (typeof CALENDAR_SOURCES)[number];

/** Agenda modes (§3.1): General = the sources that existed before; Internal = staff events; All = both. */
export const GENERAL_CALENDAR_SOURCES = ["event", "quote_expiry", "invoice_due", "task_due", "supplier_payment_due", "follow_up", "project_start", "project_end"] as const satisfies readonly CalendarSource[];
export const INTERNAL_CALENDAR_SOURCES = ["internal_event", "absence", "birthday"] as const satisfies readonly CalendarSource[];
export const AGENDA_MODES = ["general", "internal", "all"] as const;
export type AgendaMode = (typeof AGENDA_MODES)[number];

export function sourcesOfMode(mode: AgendaMode): CalendarSource[] {
  if (mode === "general") return [...GENERAL_CALENDAR_SOURCES];
  if (mode === "internal") return [...INTERNAL_CALENDAR_SOURCES];
  return [...CALENDAR_SOURCES];
}

export type CalendarModuleKey = "calendar" | "quotes" | "invoices" | "tasks" | "expenses" | "clients" | "projects";

/** Module whose `view` permission a source needs (M03 §5 B3.2). */
export const SOURCE_MODULE: Record<CalendarSource, CalendarModuleKey> = {
  event: "calendar",
  quote_expiry: "quotes",
  invoice_due: "invoices",
  task_due: "tasks",
  supplier_payment_due: "expenses",
  follow_up: "clients",
  project_start: "projects",
  project_end: "projects",
  // Every member who sees the agenda sees who is unavailable; the absence TYPE is masked (lib/absences/privacy.ts).
  internal_event: "calendar",
  absence: "calendar",
  birthday: "calendar",
};

/** Company feature a source needs on top of the module permission. */
export const SOURCE_FEATURE: Partial<Record<CalendarSource, CompanyFeatureKey>> = {
  event: "businessCenter",
  task_due: "businessCenter",
  project_start: "businessCenter",
  project_end: "businessCenter",
  supplier_payment_due: "expenses",
  internal_event: "businessCenter",
  absence: "businessCenter",
  birthday: "businessCenter",
};

/** Default colour token per source (UI maps them to Tailwind classes; text label always shown too). */
export const SOURCE_COLOR: Record<CalendarSource, string> = {
  event: "blue",
  quote_expiry: "violet",
  invoice_due: "amber",
  task_due: "emerald",
  supplier_payment_due: "rose",
  follow_up: "cyan",
  project_start: "slate",
  project_end: "slate",
  internal_event: "indigo",
  absence: "orange",
  birthday: "pink",
};

export const CALENDAR_MAX_RANGE_DAYS = 92;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isCalendarSource(value: unknown): value is CalendarSource {
  return typeof value === "string" && (CALENDAR_SOURCES as readonly string[]).includes(value);
}

/**
 * Sources the caller may see: requested (or the General ones: dashboards and the Google / Outlook subscription keep
 * exactly what they showed before the Internal agenda) ∩ module view permission ∩ enabled feature.
 */
export function allowedCalendarSources(params: {
  requested?: readonly CalendarSource[] | null;
  canView: (module: CalendarModuleKey) => boolean;
  featureFlags: Partial<CompanyFeatureFlags>;
}): CalendarSource[] {
  const wanted: readonly CalendarSource[] = params.requested && params.requested.length > 0 ? params.requested : GENERAL_CALENDAR_SOURCES;
  return CALENDAR_SOURCES.filter((source) => {
    if (!wanted.includes(source)) return false;
    const feature = SOURCE_FEATURE[source];
    if (feature && params.featureFlags[feature] === false) return false;
    return params.canView(SOURCE_MODULE[source]);
  });
}

/** Range check: from < to and at most 92 days (else the route answers 400). */
export function checkCalendarRange(from: Date, to: Date, maxDays = CALENDAR_MAX_RANGE_DAYS): { ok: true } | { ok: false; reason: "order" | "tooLong" } {
  if (!(from.getTime() < to.getTime())) return { ok: false, reason: "order" };
  if (to.getTime() - from.getTime() > maxDays * DAY_MS) return { ok: false, reason: "tooLong" };
  return { ok: true };
}

/** Roles that see every appointment of the company (as do calendar:manage holders). */
const SEE_ALL_EVENT_ROLES = new Set(["super_admin", "administrator", "manager"]);

export function seesAllCalendarEvents(role: string | null | undefined, canManage: boolean): boolean {
  return canManage || SEE_ALL_EVENT_ROLES.has(String(role ?? ""));
}

/**
 * A computed deadline is a calendar DAY: 00:00 UTC of its Europe/Luxembourg date, so the UI (UTC date parts)
 * and the ICS VALUE=DATE agree whatever time the source stores.
 */
export function deadlineDay(date: Date, timeZone = BUSINESS_TIME_ZONE): Date {
  const parts = zonedParts(date, timeZone);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

/** Quote expiry = quote date + validityDays (days). */
export function quoteExpiryDate(date: Date, validityDays: number | null | undefined): Date {
  const days = typeof validityDays === "number" && Number.isFinite(validityDays) ? validityDays : 30;
  return new Date(new Date(date).getTime() + days * DAY_MS);
}
