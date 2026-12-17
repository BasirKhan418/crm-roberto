/**
 * Countries offered in address forms (test report v3 I8: a list instead of "Pays (2 lettres)"). Codes are ISO 3166-1
 * alpha-2; names come from Intl in the user's language. Luxembourg and its neighbours first, then the rest of Europe
 * and a few others in alphabetical order.
 */
export const LEADING_COUNTRIES = ["LU", "FR", "BE", "DE"] as const;
const OTHER_COUNTRIES = [
  "AT", "BG", "CA", "CH", "CY", "CZ", "DK", "EE", "ES", "FI", "GB", "GR", "HR", "HU", "IE", "IS", "IT", "LI", "LT", "LV",
  "MA", "MC", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK", "TR", "US",
] as const;

export type CountryOption = { code: string; name: string };

function displayNames(locale: "en" | "fr"): Intl.DisplayNames | null {
  try {
    return new Intl.DisplayNames([locale === "fr" ? "fr-FR" : "en-GB"], { type: "region" });
  } catch {
    return null;
  }
}

/** Name of a country code in the user's language ("DE" → "Allemagne"); the code itself when unknown. */
export function countryName(code: string, locale: "en" | "fr"): string {
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return code;
  return displayNames(locale)?.of(upper) ?? upper;
}

/** The list for a select: leading countries, then the others sorted by their name in that language. */
export function countryOptions(locale: "en" | "fr"): CountryOption[] {
  const collator = new Intl.Collator(locale === "fr" ? "fr" : "en", { sensitivity: "base" });
  const leading = LEADING_COUNTRIES.map((code) => ({ code, name: countryName(code, locale) }));
  const others = OTHER_COUNTRIES.map((code) => ({ code, name: countryName(code, locale) })).sort((a, b) => collator.compare(a.name, b.name));
  return [...leading, ...others];
}

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/**
 * The code of a stored value, whether it was saved as a code ("lu") or as a name in either language ("Luxembourg",
 * "Germany", "Allemagne"); null when it matches no country of the list.
 */
export function countryCodeOf(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  const all = [...LEADING_COUNTRIES, ...OTHER_COUNTRIES] as readonly string[];
  if (/^[A-Za-z]{2}$/.test(text) && all.includes(text.toUpperCase())) return text.toUpperCase();
  const wanted = fold(text);
  for (const code of all) {
    if (fold(countryName(code, "fr")) === wanted || fold(countryName(code, "en")) === wanted) return code;
  }
  return null;
}

/**
 * Client report 17 Dec 2026 (R15): the ISO code of an address' country, whatever it was stored as (code or a name in
 * French / English, accents and case ignored), else the company's own country (also a code or a name), else null.
 */
export function countryCodeOrFallback(value: string | null | undefined, fallback: string | null | undefined): string | null {
  return countryCodeOf(value) ?? countryCodeOf(fallback);
}
