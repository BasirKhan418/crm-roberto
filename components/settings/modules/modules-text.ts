import type { Locale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';

/** M09/F2: `settingsModules.page.*` strings (lib/i18n/m09-messages.ts, Wave 2 agent C block). */
export function modulesText(locale: Locale) {
  return (key: string, replacements?: Record<string, string | number>) => translate(locale, `settingsModules.page.${key}`, replacements);
}

/** M09/F6: `templates.company.*` strings. */
export function templateText(locale: Locale) {
  return (key: string, replacements?: Record<string, string | number>) => translate(locale, `templates.company.${key}`, replacements);
}
