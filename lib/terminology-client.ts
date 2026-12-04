/**
 * M09/F1: terminology on the client (pure, no mongoose / React import).
 *
 * - flattenTerminology(sources): the map /api/me sends as `user.terminology` — CompanySettings.terminology merged
 *   with the applied templates' terminology (lib/terminology.ts precedence: company first, then templates latest
 *   applied first), per key AND per locale, so resolveTerm(flattened, …) === resolveTerm(sources, …).
 * - createTermFormatter(terminology, locale): `term(key, { plural, capitalize })` (resolveTerm, falling back to the
 *   default `terms.*` labels) and `termLabel(label, key)`, which swaps the default entity word inside an EXISTING
 *   label ("New project" → "New job site") and `termOr(label, key)` for standalone entity labels (titles, menu
 *   entries, tabs), only when the company / a template renames the term. Without terminology
 *   every existing label renders exactly as before (M09-D17: B7 replaces a label only when the term is defined).
 */
import type { TranslationLocale } from "@/lib/i18n/messages";
import { TERM_PLURAL_KEYS, defaultTerm, resolveTerm, resolveTermOverride, type TermLabel, type TerminologyMapLike, type TerminologySources } from "@/lib/terminology";

/** Plain JSON terminology map ({ project: { en, fr }, projects: { en, fr }, … }). */
export type TerminologyMap = Record<string, TermLabel>;

const LOCALES: TranslationLocale[] = ["en", "fr"];

function entriesOf(map: TerminologyMapLike): Array<[string, TermLabel | null | undefined]> {
  if (!map) return [];
  if (map instanceof Map) return [...map.entries()];
  if (typeof map !== "object") return [];
  return Object.entries(map);
}

function cleanLabel(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Merges the terminology layers into one plain map (first non-empty label per key and locale wins). Never throws. */
export function flattenTerminology(sources: TerminologySources | null | undefined): TerminologyMap {
  const out: TerminologyMap = {};
  if (!sources) return out;
  const layers: TerminologyMapLike[] = [sources.company, ...(Array.isArray(sources.templates) ? sources.templates : [])];
  for (const layer of layers) {
    for (const [key, label] of entriesOf(layer)) {
      if (!label || typeof label !== "object") continue;
      for (const locale of LOCALES) {
        const value = cleanLabel(label[locale]);
        if (!value) continue;
        const target = (out[key] ??= {});
        if (!target[locale]) target[locale] = value;
      }
    }
  }
  return out;
}

export type TermOptions = {
  /** Plural form ("Projects"). Default singular. */
  plural?: boolean;
  /** true: first letter upper case; false: first letter lower case (mid-sentence); undefined: as stored. */
  capitalize?: boolean;
};

/** Upper-cases or lower-cases the first letter; never lower-cases an acronym ("IT project", "CRM"). */
export function applyCase(label: string, capitalize: boolean | undefined): string {
  if (!label || capitalize === undefined) return label;
  const first = label.charAt(0);
  if (capitalize) return first.toLocaleUpperCase() + label.slice(1);
  const second = label.charAt(1);
  if (second && second !== second.toLocaleLowerCase()) return label;
  return first.toLocaleLowerCase() + label.slice(1);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Singular key of a term ("projects" → "project"); unknown keys are returned as given. */
function singularKey(termKey: string): string {
  const entry = (Object.entries(TERM_PLURAL_KEYS) as Array<[string, string]>).find(([, plural]) => plural === termKey);
  return entry ? entry[0] : termKey;
}

/**
 * Replaces the default word(s) of `termKey` (singular and plural, whole words, case-insensitive) inside `label` with
 * the override, keeping the case of the replaced word's first letter. Returns `label` unchanged when there is no
 * override for either form.
 */
export function replaceTermInLabel(
  label: string,
  terminology: TerminologySources | TerminologyMapLike,
  termKey: string,
  locale: TranslationLocale
): string {
  if (!label) return label;
  const key = singularKey(termKey);
  const forms: Array<{ word: string; override: string }> = [];
  for (const count of ["other", "one"] as const) {
    const override = resolveTermOverride(terminology, key, locale, count);
    if (!override) continue;
    const word = defaultTerm(key, locale, count);
    if (word && word !== override && !forms.some((form) => form.word.toLocaleLowerCase() === word.toLocaleLowerCase())) {
      forms.push({ word, override });
    }
  }
  if (forms.length === 0) return label;
  // Longest word first so "projects" wins over "project"; one pass so a replacement is never replaced again.
  const ordered = [...forms].sort((a, b) => b.word.length - a.word.length);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${ordered.map((form) => escapeRegExp(form.word)).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return label.replace(pattern, (match: string) => {
    const form = ordered.find((candidate) => candidate.word.toLocaleLowerCase() === match.toLocaleLowerCase());
    if (!form) return match;
    const first = match.charAt(0);
    const startsUpper = first !== first.toLocaleLowerCase();
    return applyCase(form.override, startsUpper);
  });
}

export type TermFormatter = {
  /** The term's label: company → applied templates → default `terms.<key>.{one,other}`. */
  term: (termKey: string, options?: TermOptions) => string;
  /** `label` with the term's default word swapped for the company / template term (unchanged without one). */
  termLabel: (label: string, termKey: string) => string;
  /**
   * A standalone entity label (page title, menu entry, tab): the company / template term when one exists for that
   * form (singular, or plural with `{ plural: true }`), else `label` exactly as given.
   */
  termOr: (label: string, termKey: string, options?: TermOptions) => string;
  /** True when the company or an applied template renames the term (singular or plural). */
  hasOverride: (termKey: string) => boolean;
};

export function createTermFormatter(terminology: TerminologySources | TerminologyMapLike, locale: TranslationLocale): TermFormatter {
  return {
    term: (termKey, options) => applyCase(resolveTerm(terminology ?? null, termKey, locale, options?.plural ? "other" : "one"), options?.capitalize),
    termLabel: (label, termKey) => replaceTermInLabel(label, terminology ?? null, termKey, locale),
    termOr: (label, termKey, options) => {
      const override = resolveTermOverride(terminology ?? null, singularKey(termKey), locale, options?.plural ? "other" : "one");
      return override ? applyCase(override, options?.capitalize) : label;
    },
    hasOverride: (termKey) => {
      const key = singularKey(termKey);
      return Boolean(resolveTermOverride(terminology ?? null, key, locale, "one") || resolveTermOverride(terminology ?? null, key, locale, "other"));
    },
  };
}
