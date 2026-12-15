/** M06/F5: display helpers of the usage cards (pure, client-safe). */
export type UsageLocale = "en" | "fr";

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;
const UNITS_FR = ["o", "Ko", "Mo", "Go", "To"] as const;

/** 1536 → "1.5 KB" (en) / "1,5 Ko" (fr); at most one decimal, none for bytes. */
export function formatBytes(bytes: number, locale: UsageLocale): string {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let unit = 0;
  let scaled = value;
  while (scaled >= 1024 && unit < UNITS.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  const formatted = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(scaled);
  return `${formatted} ${(locale === "fr" ? UNITS_FR : UNITS)[unit]}`;
}

/**
 * Test report v3 I21: an amount shown in the unit of its limit, so a meter reads "0,2 Go sur 5 Go", never
 * "200 Mo sur 5 Go" or "0 o sur 5 Go". Without a limit, the amount's own unit (formatBytes).
 */
export function formatBytesAs(bytes: number, reference: number, locale: UsageLocale): string {
  if (!Number.isFinite(reference) || reference <= 0) return formatBytes(bytes, locale);
  let unit = 0;
  let scaledReference = reference;
  while (scaledReference >= 1024 && unit < UNITS.length - 1) {
    scaledReference /= 1024;
    unit += 1;
  }
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes / 1024 ** unit : 0;
  const formatted = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: unit === 0 ? 0 : 2 }).format(value);
  return `${formatted} ${(locale === "fr" ? UNITS_FR : UNITS)[unit]}`;
}

/** Seconds → whole minutes, rounded up (10 s used = 1 min shown). */
export function secondsToMinutes(seconds: number): number {
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 0;
}

/** Share of the limit used, 0–100 (0 when the limit is 0 or negative). */
export function usagePercent(used: number, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(used) || used <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}
