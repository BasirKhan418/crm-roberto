/**
 * Client report 17 Dec 2026 I13/R27: singular / plural agreement ("1 salarié", "0 sous-traitant", "2 salariés")
 * instead of "(s)" texts. A plural message is an object { one, other } under its key; translatePlural picks the form
 * by count. French uses the singular for 0 and 1 (CLDR "one" = 0 ≤ n < 2), English only for exactly 1.
 * Client-safe (no server import).
 */
import { translate, type TranslationLocale } from "@/lib/i18n/messages";

export type PluralForm = "one" | "other";

export function pluralForm(locale: TranslationLocale, count: number): PluralForm {
  const value = Math.abs(Number(count) || 0);
  if (locale === "fr") return value < 2 ? "one" : "other";
  return value === 1 ? "one" : "other";
}

/** translate() of `${key}.one` or `${key}.other`, with {count} filled in. */
export function translatePlural(
  locale: TranslationLocale,
  key: string,
  count: number,
  replacements?: Record<string, string | number | null | undefined>,
): string {
  return translate(locale, `${key}.${pluralForm(locale, count)}`, { ...replacements, count });
}

/** Site journal headcount: "3 (1 salarié, 2 sous-traitants)" / "3 (1 staff, 2 subcontracted)". */
export function dailyReportHeadcountText(
  locale: TranslationLocale,
  staffCount: { total: number; company: number; subcontractors: number },
): string {
  return translate(locale, "dailyReports.pdf.headcountValue", {
    total: staffCount.total,
    company: translatePlural(locale, "dailyReports.pdf.headcountCompany", staffCount.company),
    subcontractors: translatePlural(locale, "dailyReports.pdf.headcountSubcontractors", staffCount.subcontractors),
  });
}
