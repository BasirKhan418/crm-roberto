/**
 * The company's own words ("Maître d'ouvrage" for "Client", "Chantier" for "Projet"…) in a screen that keeps its texts in
 * a table of its own instead of lib/i18n/messages.ts:
 *
 *   const t = companyText({ en: { … }, fr: { … } }[locale], locale);
 *
 * Strings are rewritten; a text built by a function is rewritten too, except the values it was given (a customer called
 * "Client Martin" keeps that name). Without a renamed term, or on the server, the table is returned exactly as given.
 */
import { adaptMessage, currentMessageAdapter, type TranslationLocale } from "@/lib/i18n/messages";

const INLINE_KEY = "inline";

type Cached = { adapter: unknown; locale: TranslationLocale; value: unknown };
const cache = new WeakMap<object, Cached>();

/** `text` in the company's words; the `values` written inside it are left alone. */
export function companySentence(text: string, locale: TranslationLocale, values: ReadonlyArray<unknown> = []): string {
  const kept = [...new Set(values.filter((value): value is string => typeof value === "string" && value.trim().length > 1))].sort((a, b) => b.length - a.length);
  let source = text;
  // Private-use characters: never part of a label, not a letter, so the grammar rules see them as "no word here".
  kept.forEach((value, index) => {
    source = source.split(value).join(String.fromCharCode(0xe000 + index));
  });
  let out = adaptMessage(locale, INLINE_KEY, source);
  kept.forEach((value, index) => {
    out = out.split(String.fromCharCode(0xe000 + index)).join(value);
  });
  return out;
}

function adapt(value: unknown, locale: TranslationLocale): unknown {
  if (typeof value === "string") return adaptMessage(locale, INLINE_KEY, value);
  if (typeof value === "function") {
    return (...args: unknown[]) => {
      const result = (value as (...input: unknown[]) => unknown)(...args);
      return typeof result === "string" ? companySentence(result, locale, args) : result;
    };
  }
  if (Array.isArray(value)) return value.map((item) => adapt(item, locale));
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    // A React element is a plain object too: rewriting its props would break it.
    if ("$$typeof" in value) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, adapt(item, locale)]));
  }
  return value;
}

export function companyText<T extends object>(table: T, locale: TranslationLocale): T {
  const adapter = currentMessageAdapter();
  if (!adapter) return table;
  const cached = cache.get(table);
  if (cached && cached.adapter === adapter && cached.locale === locale) return cached.value as T;
  const value = adapt(table, locale) as T;
  cache.set(table, { adapter, locale, value });
  return value;
}
