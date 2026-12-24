/**
 * Test report v3 I1: the dashboard charts speak the user's language. The financial API sends stable keys
 * ("revenue", "2026-02"…); the words and month names are made here, months through Intl.
 */
type Locale = "en" | "fr";

const COMPARISON_LABELS: Record<Locale, Record<string, string>> = {
  en: { revenue: "Revenue", expenses: "Expenses", gross_profit: "Gross profit", vat_balance: "VAT balance" },
  fr: { revenue: "Chiffre d'affaires", expenses: "Dépenses", gross_profit: "Marge brute", vat_balance: "Solde TVA" },
};

const FALLBACK_LABELS: Record<Locale, Record<string, string>> = {
  en: {},
  fr: { Uncategorized: "Sans catégorie", "Unknown supplier": "Fournisseur inconnu" },
};

/** Label of a row of the "current vs previous period" chart. */
export function comparisonLabel(locale: Locale, key: string, fallback: string): string {
  return COMPARISON_LABELS[locale][key] ?? fallback;
}

/** "Uncategorized" / "Unknown supplier" from the API, in the user's language; real names are kept. */
export function fallbackLabel(locale: Locale, label: string): string {
  return FALLBACK_LABELS[locale][label] ?? label;
}

/** "2026-02" → "févr. 26" (fr) / "Feb 26" (en); any other value is returned as given. */
export function monthLabel(locale: Locale, key: string, fallback: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) return fallback;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15));
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }).format(date);
}

/**
 * Client report 24 Dec 2026 P3-19: the period of a dashboard in the reader's language. The server's label is English
 * ("Dec 2026", "Q4 2026", "2026-12-01 to 2026-12-15"); a year is the same in both.
 */
export function periodLabel(locale: Locale, period: { kind: string; label: string; startDate: string; endDateExclusive: string }): string {
  if (locale !== "fr") return period.label;
  const start = new Date(period.startDate);
  const intl = (options: Intl.DateTimeFormatOptions, date: Date) => new Intl.DateTimeFormat("fr-FR", { ...options, timeZone: "UTC" }).format(date);
  if (period.kind === "month") return intl({ month: "long", year: "numeric" }, start);
  if (period.kind === "quarter") return period.label.replace(/^Q/, "T");
  if (period.kind === "year") return period.label;
  const day: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };
  return `du ${intl(day, start)} au ${intl(day, new Date(new Date(period.endDateExclusive).getTime() - 1))}`;
}

/** "0 élément", "1 élément", "3 éléments" / "0 items", "1 item", "3 items". */
export function itemCount(locale: Locale, count: number): string {
  if (locale === "fr") return `${count} ${count > 1 ? "éléments" : "élément"}`;
  return `${count} ${count === 1 ? "item" : "items"}`;
}

/** True when every value of the series is 0: the chart would only repeat « 0 € » on its axis. */
export function isAllZero<T>(rows: readonly T[], values: (row: T) => number[]): boolean {
  return rows.every((row) => values(row).every((value) => !value));
}
