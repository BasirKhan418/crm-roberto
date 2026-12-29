/**
 * Client report 28 Dec 2026 UX-24: the searchable selectors of contacts and suppliers (pure, client-safe). A search reads
 * like a person types it: several words in any order, with or without accents (« electricite dupont » finds
 * « Dupont Électricité »).
 */
import { escapeRegex } from "@/lib/custom-fields/values";
import { sameClientName } from "@/lib/tenders/document-info";

export const RECORD_OPTIONS_LIMIT = 50;

/** `person`: the contact person of a company, also part of `hint` (which carries the e-mail and the town as well). */
export type RecordOption = { _id: string; name: string; hint: string | null; person?: string };
export type RecordOptionsPage = { items: RecordOption[]; total: number };

const ACCENTS: Record<string, string> = {
  a: "aàáâãäå",
  c: "cç",
  e: "eèéêë",
  i: "iìíîï",
  n: "nñ",
  o: "oòóôõö",
  u: "uùúûü",
  y: "yýÿ",
};

const withoutAccents = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** One pattern per word (at most 6), for a case-insensitive match that ignores accents. */
export function searchPatterns(search: string): string[] {
  return withoutAccents(search)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((word) => [...word].map((letter) => (ACCENTS[letter] ? `[${ACCENTS[letter]}]` : escapeRegex(letter))).join(""));
}

/** Same search on a list already in the browser. */
export function matchesSearch(search: string, ...texts: Array<string | null | undefined>): boolean {
  const patterns = searchPatterns(search);
  const text = texts.filter(Boolean).join(" ");
  return patterns.every((pattern) => new RegExp(pattern, "i").test(text));
}

/** A company is named by its company name, with the person as the second line; a person by the full name. */
export function recordOptionOf(row: { _id: unknown; fullName?: string | null; companyName?: string | null; email?: string | null; city?: string | null }): RecordOption {
  const company = row.companyName?.trim() || "";
  const person = row.fullName?.trim() || "";
  const name = company || person || row.email?.trim() || "—";
  const contact = person && person !== name ? person : "";
  const parts = [contact, row.email?.trim() && row.email.trim() !== name ? row.email.trim() : "", row.city?.trim() || ""].filter(Boolean);
  return { _id: String(row._id), name, hint: parts.length > 0 ? parts.join(" · ") : null, ...(contact ? { person: contact } : {}) };
}

const plainName = (value: string) => withoutAccents(value).replace(/\s+/g, " ").trim().toLowerCase();

/** The record with exactly this name (company or person), whatever the accents and the case. */
export function recordNamed<T extends RecordOption>(items: readonly T[], name: string): T | null {
  const wanted = plainName(name);
  if (!wanted) return null;
  return items.find((item) => [item.name, ...(item.hint ?? "").split(" · ")].some((text) => plainName(text) === wanted)) ?? null;
}

export type WantedClient = { id?: string | null; email?: string | null; name?: string | null };

/** The contact a document names: by e-mail first, else by name (« Dupont Électricité » = « ELECTRICITE DUPONT »). */
export function matchingClient(items: readonly RecordOption[], wanted: WantedClient): RecordOption | null {
  const mail = wanted.email?.trim().toLowerCase() ?? "";
  const name = wanted.name?.trim() ?? "";
  return (
    (mail ? items.find((item) => [item.name, ...(item.hint ?? "").split(" · ")].some((text) => text.toLowerCase() === mail)) : undefined) ??
    (name ? items.find((item) => sameClientName(item.name, name) || sameClientName(item.person ?? "", name)) : undefined) ??
    null
  );
}
