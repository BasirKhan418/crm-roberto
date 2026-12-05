import { resolveTranslatedText, type TranslationLocale } from './messages';

const LOCALE_STORAGE_KEY = 'crm-locale';

/**
 * The UI language in the browser, outside React (fetch helpers, hooks' fetchers): the locale
 * provider keeps `<html lang>` and localStorage in sync with the user's choice. French by default.
 */
export function clientLocale(): TranslationLocale {
  if (typeof window === 'undefined') {
    return 'fr';
  }
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'en' || saved === 'fr') {
      return saved;
    }
  } catch {
    // Storage can be blocked (private mode); fall back to the document language.
  }
  return document.documentElement.lang === 'en' ? 'en' : 'fr';
}

/** A message returned by an API route (translation key or text), in the current UI language. */
export function localizeServerMessage(message: string | null | undefined, fallback?: string): string {
  return resolveTranslatedText(clientLocale(), message, fallback);
}
