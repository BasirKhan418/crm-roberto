/**
 * Universal Planning spec (18 Dec 2026): shared constants of the planner (pure, client-safe).
 * - groupings (§4, §5, §6): what the rows of the planner are;
 * - periods (§7.1): what the columns are, independent of the grouping;
 * - company working time (§3.2, §7.2) and departments (§5.2), editable per company in Settings → Planning;
 * - internal agenda categories (§3.2) and who sees birthdays.
 * Stored values are append-only.
 */
import { WORKSHOP_RESOURCE_KINDS, type WorkshopResourceKind } from "@/lib/garage/constants";

export const TEAM_NAME_MAX = 80;
export const TEAM_NOTES_MAX = 500;
export const TEAM_MAX = 100;
export const TEAM_MEMBERS_MAX = 200;

/** Rows of the planner. */
export const PLANNING_GROUPINGS = ["person", "team", "project", "client", "resource", "vehicle", "department"] as const;
export type PlanningGrouping = (typeof PLANNING_GROUPINGS)[number];

export function isPlanningGrouping(value: unknown): value is PlanningGrouping {
  return typeof value === "string" && (PLANNING_GROUPINGS as readonly string[]).includes(value);
}

/** Columns of the planner (day = hourly timeline; list = chronological list of the month). */
export const PLANNING_PERIODS = ["day", "week", "month", "list"] as const;
export type PlanningPeriod = (typeof PLANNING_PERIODS)[number];

export function isPlanningPeriod(value: unknown): value is PlanningPeriod {
  return typeof value === "string" && (PLANNING_PERIODS as readonly string[]).includes(value);
}

export const RESOURCE_KINDS = WORKSHOP_RESOURCE_KINDS;
export type ResourceKind = WorkshopResourceKind;

/** Kinds that count as "material & vehicles" for field-service trades. */
export const FIELD_RESOURCE_KINDS: readonly ResourceKind[] = ["machine", "equipment", "tool", "company_vehicle", "other"];
/** Kinds of a workshop (garage). */
export const WORKSHOP_KINDS: readonly ResourceKind[] = ["bay", "lift", "workstation", "paint_booth", "tyre_station", "diagnostic_station", "machine", "equipment", "tool", "other"];
/** Kinds of offices and shops (rooms, spaces, equipment). */
export const OFFICE_KINDS: readonly ResourceKind[] = ["room", "space", "equipment", "company_vehicle", "other"];

// ── working time ─────────────────────────────────────────────────────────────

/** ISO weekday numbers, Monday = 1 … Sunday = 7. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const DEPARTMENT_MAX = 30;
export const DEPARTMENT_COLORS = ["blue", "emerald", "amber", "violet", "rose", "cyan", "orange", "slate", "lime", "fuchsia"] as const;
export type DepartmentColor = (typeof DEPARTMENT_COLORS)[number];

export type PlanningDepartment = { key: string; label: string; color: DepartmentColor };

export type PlanningSettings = {
  /** ISO weekdays worked (default Monday–Friday). */
  workingDays: Weekday[];
  /** Working day, Luxembourg wall time "HH:mm". */
  dayStart: string;
  dayEnd: string;
  /** Show Saturday and Sunday columns in the week view. */
  showWeekend: boolean;
  /** The public holidays of Luxembourg are days off (the company is in Luxembourg, or gave no country). */
  publicHolidays: boolean;
  departments: PlanningDepartment[];
};
/** What decides when the company works. */
export type WorkingTime = Pick<PlanningSettings, "dayStart" | "dayEnd" | "workingDays"> & { publicHolidays?: boolean };

export const DEFAULT_PLANNING_SETTINGS: PlanningSettings = {
  workingDays: [1, 2, 3, 4, 5],
  dayStart: "07:30",
  dayEnd: "16:00",
  showWeekend: false,
  publicHolidays: true,
  departments: [],
};

/** "HH:mm" → minutes since midnight (NaN when invalid). */
export function minutesOf(time: string | null | undefined): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

export function timeOf(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

/** Midday of the working day: the boundary of a half-day absence. */
export function middayOf(settings: Pick<PlanningSettings, "dayStart" | "dayEnd">): string {
  const start = minutesOf(settings.dayStart);
  const end = minutesOf(settings.dayEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return "12:00";
  return timeOf(start + Math.round((end - start) / 2));
}

/** Department key from a label ("Carrosserie" → "carrosserie"). */
export function departmentKeyOf(label: string): string {
  return (
    label
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "department"
  );
}

// ── internal agenda ─────────────────────────────────────────────────────────

/**
 * Built-in internal event categories (§3.2). Leave and sickness are NOT events: they come from the absence requests.
 * `blocks`: default of "blocks availability"; `allStaff`: default participants (a closure concerns everyone).
 */
export const INTERNAL_EVENT_CATEGORIES = ["meeting", "training", "celebration", "remote_work", "work_schedule", "public_holiday", "closure", "other"] as const;
export type InternalEventCategory = (typeof INTERNAL_EVENT_CATEGORIES)[number];

export const INTERNAL_CATEGORY_DEFAULTS: Record<InternalEventCategory, { color: string; blocks: boolean; allStaff: boolean; allDay: boolean }> = {
  meeting: { color: "indigo", blocks: true, allStaff: false, allDay: false },
  training: { color: "teal", blocks: true, allStaff: false, allDay: false },
  celebration: { color: "pink", blocks: false, allStaff: true, allDay: false },
  remote_work: { color: "sky", blocks: false, allStaff: false, allDay: true },
  work_schedule: { color: "stone", blocks: false, allStaff: false, allDay: false },
  public_holiday: { color: "red", blocks: true, allStaff: true, allDay: true },
  closure: { color: "red", blocks: true, allStaff: true, allDay: true },
  other: { color: "slate", blocks: false, allStaff: false, allDay: false },
};

/** Company categories (Settings → Planning): key "custom:<slug>", own label, colour, defaults. */
export type CustomInternalCategory = { key: string; label: string; color: string; blocks: boolean; visibility: InternalEventVisibility };
export const CUSTOM_CATEGORY_MAX = 20;

/** Who sees an internal event: everyone (company), its participants (+ creator, + calendar managers), managers only. */
export const INTERNAL_EVENT_VISIBILITIES = ["company", "participants", "managers"] as const;
export type InternalEventVisibility = (typeof INTERNAL_EVENT_VISIBILITIES)[number];

/** Who sees the birthdays in the internal agenda (day and month only, never the year). */
export const BIRTHDAY_VISIBILITIES = ["everyone", "managers", "off"] as const;
export type BirthdayVisibility = (typeof BIRTHDAY_VISIBILITIES)[number];

export type AgendaSettings = { customCategories: CustomInternalCategory[]; birthdays: BirthdayVisibility };
export const DEFAULT_AGENDA_SETTINGS: AgendaSettings = { customCategories: [], birthdays: "everyone" };

export const RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly", "yearly"] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];
export type Recurrence = { frequency: RecurrenceFrequency; interval: number; until: string | null };
/** At most this many occurrences of one event in one feed request. */
export const RECURRENCE_MAX_OCCURRENCES = 400;

export function isBuiltInCategory(value: unknown): value is InternalEventCategory {
  return typeof value === "string" && (INTERNAL_EVENT_CATEGORIES as readonly string[]).includes(value);
}
