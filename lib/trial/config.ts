/**
 * Universal free trial and public registration: the settings shape, defaults and validation (pure, client-safe).
 * Stored in PlatformSettings (db/models/PlatformSettings.ts); edited in Super Admin → Trial & registration.
 */
import { z } from "zod";

export const TRIAL_PLAN_KEY = "trial";

/** Quota metrics counted in the trial ledger (TrialUsage), in the order the screens list them. */
export const TRIAL_QUOTA_METRICS = [
  "customers",
  "suppliers",
  "quotes",
  "invoices",
  "projects",
  "documents",
  "ocrAnalyses",
  "aiTenderImports",
  "emails",
  "aiCalls",
] as const;
export type TrialQuotaMetric = (typeof TRIAL_QUOTA_METRICS)[number];
export type TrialQuotas = Record<TrialQuotaMetric, number | null>;

export const REGISTRATION_MODES = ["automatic", "approval", "closed"] as const;
export type RegistrationMode = (typeof REGISTRATION_MODES)[number];

export type PlatformSettingsView = {
  registration: { mode: RegistrationMode; notifySuperAdmins: boolean; notificationEmails: string[] };
  trial: {
    durationDays: number;
    moduleKeys: string[];
    maxUsers: number;
    storageGb: number;
    quotas: TrialQuotas;
    blockOnlinePayments: boolean;
    blockSms: boolean;
    reminderDaysBefore: number[];
    retentionDays: number;
    deleteAfterRetention: boolean;
  };
  updatedAt: string | null;
};

export const DEFAULT_TRIAL_QUOTAS: TrialQuotas = {
  customers: 20,
  suppliers: 10,
  quotes: 5,
  invoices: 5,
  projects: 3,
  documents: 25,
  ocrAnalyses: 5,
  aiTenderImports: 2,
  emails: 20,
  aiCalls: 30,
};

/** Every sellable module during the trial, so prospects see the whole product (core modules are always on). */
export const DEFAULT_TRIAL_MODULE_KEYS = [
  "expenses",
  "tickets",
  "financialDashboard",
  "accountantPortal",
  "exports",
  "advancedRoles",
  "customFields",
  "workflows",
  "businessCenter",
  "construction",
  "aiTenderImport",
];

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettingsView = {
  registration: { mode: "automatic", notifySuperAdmins: true, notificationEmails: [] },
  trial: {
    durationDays: 14,
    moduleKeys: DEFAULT_TRIAL_MODULE_KEYS,
    maxUsers: 3,
    storageGb: 1,
    quotas: { ...DEFAULT_TRIAL_QUOTAS },
    blockOnlinePayments: true,
    blockSms: true,
    reminderDaysBefore: [7, 3, 1],
    retentionDays: 90,
    deleteAfterRetention: false,
  },
  updatedAt: null,
};

const quotaValue = z.union([z.number().int().min(0).max(1_000_000), z.null()]);

export const platformSettingsUpdateSchema = z
  .object({
    registration: z
      .object({
        mode: z.enum(REGISTRATION_MODES),
        notifySuperAdmins: z.boolean(),
        notificationEmails: z.array(z.string().trim().toLowerCase().email()).max(10),
      })
      .partial()
      .optional(),
    trial: z
      .object({
        durationDays: z.number().int().min(1).max(365),
        moduleKeys: z.array(z.string().trim().min(1).max(60)).max(60),
        maxUsers: z.number().int().min(1).max(10_000),
        storageGb: z.number().min(0).max(10_000),
        quotas: z.object(Object.fromEntries(TRIAL_QUOTA_METRICS.map((metric) => [metric, quotaValue])) as Record<TrialQuotaMetric, typeof quotaValue>).partial(),
        blockOnlinePayments: z.boolean(),
        blockSms: z.boolean(),
        reminderDaysBefore: z.array(z.number().int().min(1).max(60)).max(6),
        retentionDays: z.number().int().min(1).max(3650),
        deleteAfterRetention: z.boolean(),
      })
      .partial()
      .optional(),
  })
  .strict();
export type PlatformSettingsUpdate = z.infer<typeof platformSettingsUpdateSchema>;

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A stored (possibly partial or legacy) settings document → the full view with defaults. */
export function normalizePlatformSettings(raw: unknown): PlatformSettingsView {
  const doc = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const registration = (doc.registration ?? {}) as Record<string, unknown>;
  const trial = (doc.trial ?? {}) as Record<string, unknown>;
  const rawQuotas = (trial.quotas ?? {}) as Record<string, unknown>;
  const quotas = {} as TrialQuotas;
  for (const metric of TRIAL_QUOTA_METRICS) {
    const value = rawQuotas[metric];
    quotas[metric] = value === null ? null : typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : DEFAULT_TRIAL_QUOTAS[metric];
  }
  const mode = REGISTRATION_MODES.includes(registration.mode as RegistrationMode) ? (registration.mode as RegistrationMode) : DEFAULT_PLATFORM_SETTINGS.registration.mode;
  const reminders = Array.isArray(trial.reminderDaysBefore) ? (trial.reminderDaysBefore as unknown[]) : DEFAULT_PLATFORM_SETTINGS.trial.reminderDaysBefore;
  return {
    registration: {
      mode,
      notifySuperAdmins: registration.notifySuperAdmins !== false,
      notificationEmails: Array.isArray(registration.notificationEmails) ? (registration.notificationEmails as unknown[]).filter((value): value is string => typeof value === "string" && value.includes("@")) : [],
    },
    trial: {
      durationDays: Math.max(1, Math.floor(finiteOr(trial.durationDays, DEFAULT_PLATFORM_SETTINGS.trial.durationDays))),
      moduleKeys: Array.isArray(trial.moduleKeys) ? (trial.moduleKeys as unknown[]).filter((value): value is string => typeof value === "string") : [...DEFAULT_TRIAL_MODULE_KEYS],
      maxUsers: Math.max(1, Math.floor(finiteOr(trial.maxUsers, DEFAULT_PLATFORM_SETTINGS.trial.maxUsers))),
      storageGb: Math.max(0, finiteOr(trial.storageGb, DEFAULT_PLATFORM_SETTINGS.trial.storageGb)),
      quotas,
      blockOnlinePayments: trial.blockOnlinePayments !== false,
      blockSms: trial.blockSms !== false,
      reminderDaysBefore: normalizeReminderDays(reminders),
      retentionDays: Math.max(1, Math.floor(finiteOr(trial.retentionDays, DEFAULT_PLATFORM_SETTINGS.trial.retentionDays))),
      deleteAfterRetention: trial.deleteAfterRetention === true,
    },
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : typeof doc.updatedAt === "string" ? doc.updatedAt : null,
  };
}

/** Distinct whole days between 1 and 60, largest first ([7, 3, 1]). */
export function normalizeReminderDays(values: unknown[]): number[] {
  const days = new Set<number>();
  for (const value of values) {
    if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 60) days.add(value);
  }
  return [...days].sort((a, b) => b - a);
}

/** Applies a validated update over the current settings (only the given fields change). */
export function mergePlatformSettings(current: PlatformSettingsView, update: PlatformSettingsUpdate): PlatformSettingsView {
  const registration = { ...current.registration, ...(update.registration ?? {}) };
  const trialUpdate = update.trial ?? {};
  const trial = {
    ...current.trial,
    ...trialUpdate,
    quotas: { ...current.trial.quotas, ...(trialUpdate.quotas ?? {}) } as TrialQuotas,
  };
  if (trialUpdate.reminderDaysBefore) trial.reminderDaysBefore = normalizeReminderDays(trialUpdate.reminderDaysBefore);
  if (trialUpdate.moduleKeys) trial.moduleKeys = [...new Set(trialUpdate.moduleKeys)];
  if (update.registration?.notificationEmails) registration.notificationEmails = [...new Set(update.registration.notificationEmails)];
  return { registration, trial, updatedAt: current.updatedAt };
}

/** used / limit check (null = unlimited). */
export function isWithinTrialQuota(used: number, limit: number | null): boolean {
  if (limit === null) return true;
  return used < limit;
}

const DAY_MS = 86_400_000;

/** Whole days left before `endsAt` (rounded up; 0 once it has passed). */
export function trialDaysLeft(endsAt: Date | string | null | undefined, now: Date): number {
  if (!endsAt) return 0;
  const end = new Date(endsAt).getTime();
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.ceil((end - now.getTime()) / DAY_MS));
}

/**
 * The reminder to send now, if any: the largest configured "days before" that is due (days left ≤ it) and not yet
 * sent. Several overdue reminders (cron down for a few days) collapse into the closest one.
 */
export function dueTrialReminder(params: { endsAt: Date; now: Date; reminderDaysBefore: number[]; remindersSent: number[] }): number | null {
  const left = trialDaysLeft(params.endsAt, params.now);
  if (left <= 0) return null;
  const due = normalizeReminderDays(params.reminderDaysBefore).filter((day) => left <= day && !params.remindersSent.includes(day));
  if (due.length === 0) return null;
  return Math.min(...due);
}

export type TrialPhase = "none" | "active" | "expired" | "converted";
export type TrialState = { status?: string | null; endsAt?: Date | string | null } | null | undefined;

/** "active" turns "expired" as soon as the end date passes, even before the daily pass records it. */
export function trialPhase(trial: TrialState, now: Date = new Date()): TrialPhase {
  if (!trial || !trial.status) return "none";
  if (trial.status === "converted") return "converted";
  if (trial.status === "expired") return "expired";
  const end = trial.endsAt ? new Date(trial.endsAt).getTime() : Number.NaN;
  return Number.isFinite(end) && end <= now.getTime() ? "expired" : "active";
}

/** Invoices and credit notes issued during the trial carry their own TEST series (lib/invoice-number.ts). */
export const TEST_INVOICE_PREFIX = "TEST-";
export function isTestInvoiceNumber(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().toUpperCase().startsWith(TEST_INVOICE_PREFIX);
}

/**
 * A document belongs to the trial when it was created while the trial ran: from the trial start until the company
 * converted to a paid plan (still running or expired: no end). Companies without the trial never have test documents.
 */
export function isTrialPeriodDocument(trial: { startedAt?: Date | string | null; convertedAt?: Date | string | null } | null | undefined, createdAt: Date | string | null | undefined): boolean {
  if (!trial?.startedAt || !createdAt) return false;
  const created = new Date(createdAt).getTime();
  const start = new Date(trial.startedAt).getTime();
  if (Number.isNaN(created) || Number.isNaN(start) || created < start - 60_000) return false;
  if (!trial.convertedAt) return true;
  return created < new Date(trial.convertedAt).getTime();
}
