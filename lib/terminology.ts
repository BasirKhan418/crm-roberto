/**
 * M09/B7: company terminology (pure, client-safe: no mongoose import).
 *
 * resolveTerm precedence (M09 §5 B7):
 *   1. CompanySettings.terminology (the company's own renames),
 *   2. the terminology of the templates the company applied (latest applied first),
 *   3. the default label `terms.<key>.{one,other}` of lib/i18n/m09-messages.ts.
 * A layer counts only when it holds a non-empty label for the requested locale.
 *
 * Singular / plural: a terminology map stores ONE label per key and locale ({ en, fr }). The singular form is read
 * under the term key ("project"), the plural form under its plural key ("projects", TERM_PLURAL_KEYS). A layer that only
 * renames the singular does not invent a plural: the plural then falls through to the next layer / the default.
 *
 * The server loader (CompanySettings + applied templates) is db/repository/industry-templates.ts
 * loadTerminologySources(companyId); PDFs and emails use resolveTermOverride so a company WITHOUT any terminology keeps
 * its existing, byte-identical labels.
 */
import { translate, type TranslationLocale } from "@/lib/i18n/messages";

export const DEFAULT_TERM_KEYS = ["project", "task", "client", "workItem", "site"] as const;
export type DefaultTermKey = (typeof DEFAULT_TERM_KEYS)[number];

/** Plural key of each default term (a terminology map may also rename the plural form). */
export const TERM_PLURAL_KEYS: Record<DefaultTermKey, string> = {
  project: "projects",
  task: "tasks",
  client: "clients",
  workItem: "workItems",
  site: "sites",
};

/** Spec spelling "projects", "tasks"… resolves to the singular key with count "other". */
const PLURAL_ALIASES: Record<string, DefaultTermKey> = Object.fromEntries(
  (Object.entries(TERM_PLURAL_KEYS) as Array<[DefaultTermKey, string]>).map(([singular, plural]) => [plural, singular])
);

/** Term keys are identifiers (no dots: they are Map keys in MongoDB). */
export const TERM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

export type TermLabel = { en?: string | null; fr?: string | null };
/** A terminology map as stored (Mongoose Map), as lean JSON (plain object) or null. */
export type TerminologyMapLike = Map<string, TermLabel | null | undefined> | Record<string, TermLabel | null | undefined> | null | undefined;
export type TerminologySources = {
  /** CompanySettings.terminology */
  company?: TerminologyMapLike;
  /** Terminology of the applied templates, highest precedence first (latest applied first). */
  templates?: TerminologyMapLike[];
};
export type TermCount = "one" | "other";

function labelIn(map: TerminologyMapLike, key: string, locale: TranslationLocale): string | null {
  if (!map) return null;
  const entry = map instanceof Map ? map.get(key) : Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
  const value = entry?.[locale];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeKey(termKey: string, count: TermCount): { key: string; count: TermCount } {
  const singular = PLURAL_ALIASES[termKey];
  return singular ? { key: singular, count: "other" } : { key: termKey, count };
}

function lookupKey(key: string, count: TermCount): string {
  if (count === "one") return key;
  return (TERM_PLURAL_KEYS as Record<string, string>)[key] ?? key;
}

const isTermLabel = (value: unknown): boolean =>
  Boolean(value) && typeof value === "object" && !(value instanceof Map) && (typeof (value as TermLabel).en === "string" || typeof (value as TermLabel).fr === "string");

/** TerminologySources vs a single map: a map whose term key happens to be "company" holds a { en, fr } label. */
function isSources(sources: TerminologySources | TerminologyMapLike): sources is TerminologySources {
  if (!sources || sources instanceof Map) return false;
  const candidate = sources as TerminologySources;
  if (Array.isArray(candidate.templates)) return true;
  return "company" in candidate && !isTermLabel(candidate.company);
}

function layers(sources: TerminologySources | TerminologyMapLike): TerminologyMapLike[] {
  if (isSources(sources)) return [sources.company, ...(sources.templates ?? [])];
  return [sources];
}

/**
 * The company / template label of a term, or null when no layer renames it (callers keep their existing label).
 * `sources` is either the full TerminologySources or a single terminology map.
 */
export function resolveTermOverride(
  sources: TerminologySources | TerminologyMapLike,
  termKey: string,
  locale: TranslationLocale,
  count: TermCount = "one"
): string | null {
  const normalized = normalizeKey(termKey, count);
  const key = lookupKey(normalized.key, normalized.count);
  for (const map of layers(sources)) {
    const label = labelIn(map, key, locale);
    if (label) return label;
  }
  return null;
}

const OWNER_LABEL = /^ma[iî]tres? d['’]ouvrage$/i;

/**
 * A customer and a project owner are two roles of a contact (lib/clients/roles.ts). The construction template used to
 * rename "client" to « Maître d'ouvrage »: that rename is dropped when the terminology is read, so companies that
 * applied the template say "Client" again without any data change. Other names ("Patient", "Copropriété"…) are kept.
 */
export function withoutOwnerAsClient(map: TerminologyMapLike): TerminologyMapLike {
  if (!map) return map;
  const entries = map instanceof Map ? [...map.entries()] : Object.entries(map);
  const kept = entries.filter(([key, label]) => !((key === "client" || key === "clients") && OWNER_LABEL.test(label?.fr?.trim() ?? "")));
  return kept.length === entries.length ? map : Object.fromEntries(kept);
}

/** The default label of a term (`terms.<key>.<count>`); an unknown key without a default returns the key itself. */
export function defaultTerm(termKey: string, locale: TranslationLocale, count: TermCount = "one"): string {
  const normalized = normalizeKey(termKey, count);
  const messageKey = `terms.${normalized.key}.${normalized.count}`;
  const label = translate(locale, messageKey);
  return label === messageKey ? normalized.key : label;
}

/** resolveTerm(terminology, termKey, locale): company → applied templates → default `terms.*` label. */
export function resolveTerm(
  sources: TerminologySources | TerminologyMapLike,
  termKey: string,
  locale: TranslationLocale,
  count: TermCount = "one"
): string {
  return resolveTermOverride(sources, termKey, locale, count) ?? defaultTerm(termKey, locale, count);
}

/**
 * B7 wiring for server PDFs / emails: replaces the labels named in `termByLabel` (label key → term key) by the
 * company / template term when one exists; every other label (and every label of a company without terminology)
 * stays exactly as given. Labels only: never amounts, numbers or stored document bytes.
 */
export function withTermLabels<T extends Record<string, string>>(
  labels: T,
  sources: TerminologySources | TerminologyMapLike,
  locale: TranslationLocale,
  termByLabel: Partial<Record<keyof T, string>>
): T {
  const out: Record<string, string> = { ...labels };
  for (const [labelKey, termKey] of Object.entries(termByLabel) as Array<[string, string | undefined]>) {
    if (!termKey) continue;
    const override = resolveTermOverride(sources, termKey, locale);
    if (override) out[labelKey] = override;
  }
  return out as T;
}
