/**
 * M08/B3: query of GET /api/construction/dashboard (M08 §4 filters). Unknown keys are rejected (400). Messages are
 * i18n keys (construction.errors.*).
 *
 * Period: the same parameters as lib/financial-periods.ts (parseFinancialPeriodSearchParams /
 * buildFinancialPeriodSearchParams): period=month|quarter|year|custom + year / month / quarter / startDate / endDate.
 * `from` / `to` are accepted as aliases of startDate / endDate (custom periods; M08 §4 wording). Without `period`
 * the default is the current month of asOf (M08-D5).
 * status: comma list of real project statuses (M08-D3), or "all" (every status except cancelled). Default
 * planned,in_progress,on_hold.
 * schedule=delayed (M08-D13): the project table keeps only behind / overdue rows.
 * sort / order: default endDate; order defaults to asc for endDate / name and desc for the numeric sorts.
 * asOf (ISO datetime, or a day = 12:00 UTC of that day) exists ONLY on test servers (testOverrideEnv() === "test",
 * M08-D5); anywhere else it is an unknown key (400).
 */
import { z } from "zod";

import {
  ALL_DASHBOARD_STATUSES,
  DASHBOARD_DEFAULTS,
  DASHBOARD_SORTS,
  DASHBOARD_STATUSES,
  DEFAULT_DASHBOARD_STATUSES,
  type DashboardSort,
  type DashboardStatus,
} from "@/lib/construction/dashboard-types";
import type { FinancialPeriodSelection } from "@/lib/financial-periods";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CUSTOM_DAYS = 3660;

const isDay = (value: string) => DAY_RE.test(value) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
const emptyToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

const intIn = (min: number, max: number, key: string) =>
  z.preprocess(
    emptyToUndefined,
    z
      .string({ error: i18nKey(key) })
      .trim()
      .regex(/^\d+$/, i18nKey(key))
      .transform(Number)
      .refine((value) => Number.isInteger(value) && value >= min && value <= max, { message: i18nKey(key) })
      .optional()
  );

const objectId = z.preprocess(emptyToUndefined, z.string({ error: i18nKey("construction.errors.invalidId") }).trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("construction.errors.invalidId")).optional());
const day = z.preprocess(emptyToUndefined, z.string({ error: i18nKey("construction.errors.invalidDate") }).trim().refine(isDay, { message: i18nKey("construction.errors.invalidDate") }).optional());

const statusList = z.preprocess(
  emptyToUndefined,
  z
    .string({ error: i18nKey("construction.errors.invalidStatus") })
    .trim()
    .max(200, i18nKey("construction.errors.invalidStatus"))
    .transform((value, context): DashboardStatus[] => {
      if (value === "all") return [...ALL_DASHBOARD_STATUSES];
      const parts = [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))];
      if (parts.length === 0 || parts.some((part) => !(DASHBOARD_STATUSES as readonly string[]).includes(part))) {
        context.addIssue({ code: "custom", message: i18nKey("construction.errors.invalidStatus") });
        return z.NEVER;
      }
      return DASHBOARD_STATUSES.filter((status) => parts.includes(status));
    })
    .optional()
);

const asOfValue = z.preprocess(
  emptyToUndefined,
  z
    .string({ error: i18nKey("construction.errors.invalidAsOf") })
    .trim()
    .transform((value, context) => {
      const iso = isDay(value) ? `${value}T12:00:00.000Z` : value;
      const parsed = z.iso.datetime({ offset: true }).safeParse(iso);
      const date = parsed.success ? new Date(iso) : null;
      if (!date || !Number.isFinite(date.getTime())) {
        context.addIssue({ code: "custom", message: i18nKey("construction.errors.invalidAsOf") });
        return z.NEVER;
      }
      return date;
    })
    .optional()
);

const baseShape = {
  period: z.preprocess(emptyToUndefined, z.enum(["month", "quarter", "year", "custom"], { message: i18nKey("construction.errors.invalidPeriod") }).optional()),
  year: intIn(2000, 2100, "construction.errors.invalidPeriod"),
  month: intIn(1, 12, "construction.errors.invalidPeriod"),
  quarter: intIn(1, 4, "construction.errors.invalidPeriod"),
  startDate: day,
  endDate: day,
  from: day,
  to: day,
  status: statusList,
  supervisorId: objectId,
  clientId: objectId,
  search: z.preprocess(emptyToUndefined, z.string({ error: i18nKey("construction.errors.invalidSearch") }).trim().max(100, i18nKey("construction.errors.invalidSearch")).optional()),
  upcomingDays: intIn(1, 90, "construction.errors.invalidUpcomingDays"),
  behindThresholdPts: intIn(1, 50, "construction.errors.invalidThreshold"),
  page: intIn(1, 100_000, "construction.errors.invalidPage"),
  limit: intIn(1, DASHBOARD_DEFAULTS.maxLimit, "construction.errors.invalidLimit"),
  sort: z.preprocess(emptyToUndefined, z.enum(DASHBOARD_SORTS, { message: i18nKey("construction.errors.invalidSort") }).optional()),
  order: z.preprocess(emptyToUndefined, z.enum(["asc", "desc"], { message: i18nKey("construction.errors.invalidOrder") }).optional()),
  /** M08-D13: "delayed" keeps only behind / overdue rows in the project TABLE (KPIs, alerts, charts unchanged). */
  schedule: z.preprocess(emptyToUndefined, z.enum(["delayed"], { message: i18nKey("construction.errors.invalidSchedule") }).optional()),
};

export type ConstructionDashboardQuery = {
  period: FinancialPeriodSelection | null;
  status: DashboardStatus[];
  supervisorId: string | null;
  clientId: string | null;
  search: string | null;
  upcomingDays: number;
  behindThresholdPts: number;
  page: number;
  limit: number;
  sort: DashboardSort;
  order: "asc" | "desc";
  /** M08-D13: table filter on scheduleStatus behind | overdue (null = every row). */
  schedule: "delayed" | null;
  /** Test-only clock (null everywhere else). */
  asOf: Date | null;
};

const unknownKeyError = { error: (issue: { code?: string }) => (issue.code === "unrecognized_keys" ? i18nKey("construction.errors.unknownParam") : undefined) };

type RawQuery = {
  [K in keyof typeof baseShape]?: unknown;
} & { asOf?: Date };

function periodOf(raw: RawQuery, context: z.RefinementCtx): FinancialPeriodSelection | null | typeof z.NEVER {
  const year = raw.year as number | undefined;
  const month = raw.month as number | undefined;
  const quarter = raw.quarter as number | undefined;
  const startDate = (raw.startDate ?? raw.from) as string | undefined;
  const endDate = (raw.endDate ?? raw.to) as string | undefined;
  const kind = raw.period as FinancialPeriodSelection["kind"] | undefined;
  const fail = (path: string, key = "construction.errors.invalidPeriod") => {
    context.addIssue({ code: "custom", path: [path], message: i18nKey(key) });
    return z.NEVER;
  };
  if ((raw.startDate !== undefined && raw.from !== undefined) || (raw.endDate !== undefined && raw.to !== undefined)) return fail("from");
  if (!kind) {
    if (year !== undefined || month !== undefined || quarter !== undefined || startDate !== undefined || endDate !== undefined) return fail("period");
    return null;
  }
  if (kind === "custom") {
    if (year !== undefined || month !== undefined || quarter !== undefined) return fail("period");
    if (!startDate) return fail("startDate");
    if (!endDate) return fail("endDate");
    if (endDate < startDate) return fail("endDate", "construction.errors.endBeforeStart");
    const days = (Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)) / 86_400_000;
    if (days > MAX_CUSTOM_DAYS) return fail("endDate");
    return { kind, startDate, endDate };
  }
  if (startDate !== undefined || endDate !== undefined) return fail("period");
  if (kind === "year") {
    if (month !== undefined || quarter !== undefined) return fail("period");
    return { kind, ...(year !== undefined ? { year } : {}) };
  }
  if (kind === "quarter") {
    if (month !== undefined) return fail("period");
    return { kind, ...(year !== undefined ? { year } : {}), ...(quarter !== undefined ? { quarter } : {}) };
  }
  if (quarter !== undefined) return fail("period");
  return { kind, ...(year !== undefined ? { year } : {}), ...(month !== undefined ? { month } : {}) };
}

/** The query schema; `allowAsOf` only when testOverrideEnv() === "test" (the route decides). */
export function constructionDashboardQuerySchema(options: { allowAsOf: boolean }) {
  const shape = options.allowAsOf ? { ...baseShape, asOf: asOfValue } : baseShape;
  return z.strictObject(shape, unknownKeyError).transform((raw, context): ConstructionDashboardQuery => {
    const data = raw as RawQuery;
    const period = periodOf(data, context);
    const sort = (data.sort as DashboardSort | undefined) ?? "endDate";
    return {
      period: period as FinancialPeriodSelection | null,
      status: (data.status as DashboardStatus[] | undefined) ?? [...DEFAULT_DASHBOARD_STATUSES],
      supervisorId: (data.supervisorId as string | undefined) ?? null,
      clientId: (data.clientId as string | undefined) ?? null,
      search: (data.search as string | undefined) || null,
      upcomingDays: (data.upcomingDays as number | undefined) ?? DASHBOARD_DEFAULTS.upcomingDays,
      behindThresholdPts: (data.behindThresholdPts as number | undefined) ?? DASHBOARD_DEFAULTS.behindThresholdPts,
      page: (data.page as number | undefined) ?? 1,
      limit: (data.limit as number | undefined) ?? DASHBOARD_DEFAULTS.limit,
      sort,
      order: (data.order as "asc" | "desc" | undefined) ?? (sort === "endDate" || sort === "name" ? "asc" : "desc"),
      schedule: (data.schedule as "delayed" | undefined) ?? null,
      asOf: data.asOf instanceof Date ? data.asOf : null,
    };
  });
}

/** Parses URLSearchParams (a repeated key is an array → 400 on that field, never silently merged). */
export function parseConstructionDashboardQuery(searchParams: URLSearchParams, options: { allowAsOf: boolean }) {
  // A Map, then Object.fromEntries: every key becomes an OWN property, so `__proto__` / `constructor` / `toString`
  // are seen (and rejected) as unknown keys instead of touching or reading Object.prototype (M08/T4).
  const collected = new Map<string, string | string[]>();
  for (const [key, value] of searchParams.entries()) {
    const existing = collected.get(key);
    collected.set(key, existing === undefined ? value : Array.isArray(existing) ? [...existing, value] : [existing, value]);
  }
  return constructionDashboardQuerySchema(options).safeParse(Object.fromEntries(collected));
}
