/**
 * Human resources (client request 29 Dec 2026), every sector: values shared by the models, the validators and the pages
 * (pure, client-safe). An employee file exists on its own; linking it to a user account is optional.
 */
export const CONTRACT_TYPES = ["permanent", "fixed_term", "apprentice", "student", "temporary", "freelance", "other"] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export const CREDENTIAL_KINDS = ["qualification", "training", "driving_licence"] as const;
export type CredentialKind = (typeof CREDENTIAL_KINDS)[number];
/** A training can be planned first; a qualification or a licence is always held. */
export const CREDENTIAL_STATUSES = ["planned", "completed"] as const;
export type CredentialStatus = (typeof CREDENTIAL_STATUSES)[number];
/** EU driving licence categories. */
export const LICENCE_CATEGORIES = ["AM", "A1", "A2", "A", "B1", "B", "BE", "C1", "C1E", "C", "CE", "D1", "D1E", "D", "DE", "F"] as const;

export const LANGUAGE_CODES = ["lb", "fr", "de", "en", "pt", "it", "es", "nl", "pl", "ro", "ar", "uk", "ru", "tr", "sq", "sr"] as const;
export const LANGUAGE_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2", "native"] as const;

export const VISIT_KINDS = ["hiring", "periodic", "return_to_work", "on_request", "other"] as const;
export const VISIT_STATUSES = ["planned", "done", "missed", "cancelled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
/** What the doctor's certificate says about fitness for work. Never a diagnosis. */
export const VISIT_OUTCOMES = ["fit", "fit_with_restrictions", "unfit"] as const;

export const ACCIDENT_SEVERITIES = ["first_aid", "medical_care", "work_stoppage"] as const;
export const ACCIDENT_STATUSES = ["reported", "declared", "closed"] as const;
export type AccidentStatus = (typeof ACCIDENT_STATUSES)[number];

export const HR_DOCUMENT_CATEGORIES = ["contract", "identity", "certificate", "payslip", "medical", "accident", "other"] as const;
export type HrDocumentCategory = (typeof HR_DOCUMENT_CATEGORIES)[number];
export const HR_RELATED_TYPES = ["credential", "visit", "accident"] as const;
export type HrRelatedType = (typeof HR_RELATED_TYPES)[number];

export const EMERGENCY_CONTACTS_MAX = 5;
export const LANGUAGES_MAX = 15;
export const RECORDS_MAX = 200;
export const HR_DOCUMENTS_MAX = 200;

/** Reminder lead times, in days before the date. */
export const CREDENTIAL_LEAD_DAYS = 60;
export const LEAD_DAYS_MAX = 365;
export const VISIT_LEAD_DAYS = 7;
export const NEXT_VISIT_LEAD_DAYS = 30;
export const TRIAL_LEAD_DAYS = 14;
export const CONTRACT_LEAD_DAYS = 45;

export type DueState = "ok" | "due" | "overdue";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days between two calendar days (YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Overdue once the day is passed, due from `leadDays` before it, else ok. No date: ok. */
export function dueState(day: string | null | undefined, leadDays: number, today: string): DueState {
  if (!day) return "ok";
  const left = daysBetween(today, day);
  return left < 0 ? "overdue" : left <= leadDays ? "due" : "ok";
}

export const fullName = (row: { firstName?: string | null; lastName?: string | null }) => [row.firstName, row.lastName].filter(Boolean).join(" ").trim();

/** « Jean Paul Muller » → first name « Jean », last name « Paul Muller » (corrected in the file when needed). */
export function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] ?? "", lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

// ── second part (Roberto's full list of 29 Dec 2026): pay, administrative data, working time, leave rights ──

/** Luxembourg tax classes. */
export const TAX_CLASSES = ["1", "1a", "2"] as const;
export const MARITAL_STATUSES = ["single", "married", "partnership", "divorced", "widowed"] as const;
/** ADEM: employment measures and aids a contract can depend on (CAE, CIE, hiring aid, redeployment). */
export const ADEM_MEASURES = ["cae", "cie", "hiring_aid", "redeployment", "other"] as const;

export const PAY_KINDS = ["salary", "bonus", "benefit"] as const;
export type PayKind = (typeof PAY_KINDS)[number];
export const PAY_PERIODS = ["hour", "month", "year", "once"] as const;
export type PayPeriod = (typeof PAY_PERIODS)[number];

export const SHIFT_STATUSES = ["open", "submitted", "approved"] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];
/** `project`: another project for the clock-in in progress. */
export const CLOCK_ACTIONS = ["in", "break_start", "break_end", "out", "project"] as const;
/** Contracts that end on a date: the form only asks « End of contract » for these. */
export const TERM_CONTRACTS: readonly ContractType[] = ["fixed_term", "apprentice", "student", "temporary"];
export type ClockAction = (typeof CLOCK_ACTIONS)[number];

/** Legal yearly minimum in Luxembourg for a full year, used until HR sets the person's own right. */
export const DEFAULT_LEAVE_DAYS = 26;
export const DEFAULT_BREAK_MINUTES = 30;
/** What the company usually gives to everyone and gets back on the last day (the assigned equipment comes on top). */
export const RETURN_KINDS = ["keys", "devices", "clothing", "cards"] as const;
export type ReturnKind = (typeof RETURN_KINDS)[number];
export const RETURN_STATUSES = ["pending", "returned", "missing", "not_applicable"] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];
export const RETURN_ITEMS_MAX = 40;
/** Why an account stays open after the last day: someone must first take over what only this account can do. */
export const ACCESS_BLOCKS = ["owner", "last_admin", "admin_only"] as const;
export type AccessBlock = (typeof ACCESS_BLOCKS)[number];
/** A longer working time is probably a forgotten clock-out: shown « to check ». */
export const SHIFT_CHECK_MINUTES = 12 * 60;
export const TIME_RANGE_MAX_DAYS = 62;
export const PERMIT_LEAD_DAYS = 60;
export const ADEM_LEAD_DAYS = 45;

/** The pay in force on `today`: the latest salary that has started (and has not ended). */
export function currentSalary<T extends { kind: string; startsOn: string; endsOn: string | null }>(rows: readonly T[], today: string): T | null {
  return rows.filter((row) => row.kind === "salary" && row.startsOn <= today && (!row.endsOn || row.endsOn >= today)).sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0] ?? null;
}
