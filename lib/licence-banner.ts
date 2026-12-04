/**
 * M09/F1: CRM licence banner (pure, client-safe). Input = /api/me `user.licence` (lib/modules/resolve-entitlements.ts
 * licenceSummary, ISO strings; M09-D6).
 *
 * Shown when:
 *   - trialing, not lapsed, trial ends in ≤ 7 days          → "Trial ends in N days"
 *   - readOnlyWarning (past_due / grace / lapsed trial)      → "Payment overdue, access ends on …"
 *   - cancelledInGrace                                       → "Licence cancelled, access ends on …"
 * Dismissible for the current (local) day: localStorage key per company, value "YYYY-MM-DD".
 */
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import type { LicenceSummary } from "@/lib/modules/resolve-entitlements";

export const TRIAL_BANNER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export type LicenceBannerState =
  | { kind: "trial"; days: number; endsAt: string }
  | { kind: "overdue"; endsAt: string | null }
  | { kind: "cancelled"; endsAt: string | null };

function validIso(value: string | null | undefined): string | null {
  if (!value) return null;
  return Number.isNaN(new Date(value).getTime()) ? null : value;
}

export function licenceBannerState(licence: Partial<LicenceSummary> | null | undefined, now: Date): LicenceBannerState | null {
  if (!licence) return null;
  if (licence.readOnlyWarning) return { kind: "overdue", endsAt: validIso(licence.accessEndsAt) };
  if (licence.cancelledInGrace) return { kind: "cancelled", endsAt: validIso(licence.accessEndsAt) };
  if (licence.status === "trialing") {
    const endsAt = validIso(licence.trialEndsAt);
    if (!endsAt) return null;
    const remainingMs = new Date(endsAt).getTime() - now.getTime();
    if (remainingMs <= 0) return null;
    const days = Math.ceil(remainingMs / DAY_MS);
    return days <= TRIAL_BANNER_DAYS ? { kind: "trial", days, endsAt } : null;
  }
  return null;
}

/** Local calendar day "YYYY-MM-DD" (the dismissal lasts until the user's next day). */
export function localDayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function licenceBannerStorageKey(companyId: string | null | undefined): string {
  return `licence-banner-dismissed:${companyId || "none"}`;
}

export function isDismissedToday(stored: string | null | undefined, now: Date): boolean {
  return stored === localDayKey(now);
}

export function formatBannerDate(iso: string, locale: TranslationLocale): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
}

export function licenceBannerMessage(state: LicenceBannerState, locale: TranslationLocale): string {
  switch (state.kind) {
    case "trial":
      return state.days === 1 ? translate(locale, "licence.banner.trialOne") : translate(locale, "licence.banner.trialOther", { count: state.days });
    case "overdue":
      return state.endsAt ? translate(locale, "licence.banner.overdue", { date: formatBannerDate(state.endsAt, locale) }) : translate(locale, "licence.banner.overdueNoDate");
    case "cancelled":
      return state.endsAt ? translate(locale, "licence.banner.cancelled", { date: formatBannerDate(state.endsAt, locale) }) : translate(locale, "licence.banner.cancelledNoDate");
  }
}

/** Company administrators (and the Super Admin) see "Contact us" (M11 turns it into "Manage billing"). */
export function canManageLicence(role: string | null | undefined): boolean {
  return role === "administrator" || role === "super_admin";
}
