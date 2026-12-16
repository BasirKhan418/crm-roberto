/**
 * Garage sector wording (automotive requirements §8 and §14):
 * - amendments are « Travaux supplémentaires » / "Additional work": `amendmentText` reads
 *   `garage.amendmentWording.<rest of the key>`;
 * - the completion report is « Contrôle et restitution » / "Quality control & restitution": `completionText` reads
 *   `garage.completionWording.<rest of the key>`.
 * Both fall back to the standard text when the garage has no wording of its own for a key. Client- and server-safe.
 */
import { translate, type TranslationLocale } from "@/lib/i18n/messages";

type Vars = Record<string, string | number | null | undefined>;

function tradeText(locale: TranslationLocale, key: string, garage: boolean, prefix: string, namespace: string, vars?: Vars): string {
  if (garage && key.startsWith(prefix)) {
    const garageKey = `${namespace}.${key.slice(prefix.length)}`;
    const text = translate(locale, garageKey, vars);
    if (text !== garageKey) return text;
  }
  return translate(locale, key, vars);
}

export function amendmentText(locale: TranslationLocale, key: string, garage: boolean, vars?: Vars): string {
  return tradeText(locale, key, garage, "amendments.", "garage.amendmentWording", vars);
}

export function completionText(locale: TranslationLocale, key: string, garage: boolean, vars?: Vars): string {
  return tradeText(locale, key, garage, "completion.", "garage.completionWording", vars);
}
