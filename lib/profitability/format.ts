/**
 * One rounding rule for the project ratios (budget consumed, margin %): one decimal, in the user's language.
 * The overview key figures and the Finances tab both use it, so the same project never shows "1 %" on one screen and
 * "0,8 %" on the other (client report 16 Dec 2026).
 */
import { formatPercentNumber, type NumberLocale } from "@/lib/i18n/number-format";

export const PROFITABILITY_PERCENT_DECIMALS = 1;

/** "0,8 %" / "0.8%"; `empty` when the ratio does not exist (no budget, no revenue). */
export function formatProfitabilityPercent(locale: NumberLocale | null | undefined, value: number | null | undefined, empty = "—"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return empty;
  return formatPercentNumber(locale, value, PROFITABILITY_PERCENT_DECIMALS);
}
