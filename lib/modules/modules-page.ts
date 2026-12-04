/**
 * M09/F2 (Wave 2 agent C): pure, client-safe helpers of the company Modules page (/settings/modules).
 * No I/O, no clock: the page passes `now` where a date matters.
 */

export type ModuleCategoryKey = "core" | "addon" | "premium";

/** The row shape of GET /api/settings/modules (db/repository/company-modules.ts CompanyModuleRow). */
export type ModuleRowLike = {
  key: string;
  category: ModuleCategoryKey;
  entitled: boolean;
  hidden: boolean;
  reason: string;
  includedInPlan: boolean;
  isAddon: boolean;
};

/** Where an entitled module comes from (badge on its card). */
export type ModuleSource = "core" | "plan" | "addon" | "override" | "legacy" | "other";

export const MODULE_CATEGORY_ORDER: readonly ModuleCategoryKey[] = ["core", "addon", "premium"];

/** Usage bars turn red from this share of the limit (M09 F2: "red at ≥ 90 %"). */
export const USAGE_DANGER_PERCENT = 90;

export function moduleSource(row: Pick<ModuleRowLike, "category" | "reason" | "includedInPlan" | "isAddon">): ModuleSource {
  if (row.category === "core") return "core";
  if (row.reason === "override") return "override";
  if (row.isAddon || row.reason === "addon") return "addon";
  if (row.includedInPlan || row.reason === "plan") return "plan";
  if (row.reason === "legacy") return "legacy";
  return "other";
}

/** Core modules have no "Show in menu" switch; only entitled modules can be hidden (B5 rule). */
export function canToggleVisibility(row: Pick<ModuleRowLike, "category" | "entitled">): boolean {
  return row.category !== "core" && row.entitled;
}

/** Entitled modules grouped by category (core → add-on → premium), empty groups dropped, input order kept. */
export function groupActiveModules<T extends ModuleRowLike>(rows: readonly T[]): Array<{ category: ModuleCategoryKey; modules: T[] }> {
  return MODULE_CATEGORY_ORDER.map((category) => ({ category, modules: rows.filter((row) => row.entitled && row.category === category) })).filter(
    (group) => group.modules.length > 0
  );
}

/** The full hidden list PATCH /api/settings/modules expects after one switch change (no duplicates, order kept). */
export function nextHiddenModuleKeys(current: readonly string[], key: string, hidden: boolean): string[] {
  const without = current.filter((item) => item !== key);
  return hidden ? [...without, key] : without;
}

export type UsageBar = {
  /** 0–100 (clamped), null when the limit is unlimited. */
  percent: number | null;
  danger: boolean;
  unlimited: boolean;
};

export function usageBar(used: number, limit: number | null | undefined): UsageBar {
  if (limit === null || limit === undefined) return { percent: null, danger: false, unlimited: true };
  const safeUsed = Number.isFinite(used) && used > 0 ? used : 0;
  const raw = limit <= 0 ? (safeUsed > 0 ? 100 : 0) : (safeUsed / limit) * 100;
  const percent = Math.min(100, Math.round(raw * 10) / 10);
  return { percent, danger: percent >= USAGE_DANGER_PERCENT, unlimited: false };
}

const intlLocale = (locale: "en" | "fr") => (locale === "fr" ? "fr-FR" : "en-IE");

/** Integer cents → "€12" / "12 €" (no decimals for whole euros, else 2). null / ≤ 0 → null (no price shown). */
export function formatModulePrice(cents: number | null | undefined, locale: "en" | "fr", currency = "EUR"): string | null {
  if (cents === null || cents === undefined || !Number.isFinite(cents) || cents <= 0) return null;
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "currency",
    currency: currency || "EUR",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

/** Storage in GB with at most 2 decimals, locale separators ("1.5" / "1,5"). */
export function formatGb(value: number | null | undefined, locale: "en" | "fr"): string {
  const safe = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(safe);
}

/** ISO date → localized day ("12 Dec 2026"), null / invalid → null. */
export function formatLicenceDate(value: string | null | undefined, locale: "en" | "fr"): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Luxembourg" }).format(date);
}

export type StatusTone = "success" | "info" | "warning" | "danger" | "neutral";

/** Badge tone of a licence status (text always carries the status too: colour is never the only signal). */
export function licenceStatusTone(status: string | null | undefined): StatusTone {
  switch (status) {
    case "active":
      return "success";
    case "trialing":
      return "info";
    case "past_due":
    case "grace":
      return "warning";
    case "cancelled":
    case "suspended":
      return "danger";
    default:
      return "neutral";
  }
}
