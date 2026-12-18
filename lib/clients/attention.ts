/**
 * Garage report 18 Dec 2026 (FG1): the contact person of a company contact (civility, first / last name, job title),
 * printed on documents as « À l'attention de M. Jean Dupont, Gestionnaire de flotte ». Pure; null for a person contact
 * or a company without a named person.
 */
export type ContactPersonLike = {
  clientType?: string | null;
  title?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  jobTitle?: string | null;
};

const CIVILITY: Record<"en" | "fr", Record<string, string>> = {
  fr: { mr: "M.", mrs: "Mme", ms: "Mme", miss: "Mlle" },
  en: { mr: "Mr", mrs: "Mrs", ms: "Ms", miss: "Miss" },
};

export function contactPersonName(person: ContactPersonLike, locale: "en" | "fr"): string | null {
  const name = [person.firstName?.trim(), person.lastName?.trim()].filter(Boolean).join(" ");
  if (!name) return null;
  const title = person.title?.trim() ?? "";
  const civility = title ? (CIVILITY[locale][title.toLowerCase().replace(/\.$/, "")] ?? title) : "";
  return [civility, name].filter(Boolean).join(" ");
}

export function attentionLine(person: ContactPersonLike | null | undefined, locale: "en" | "fr"): string | null {
  if (!person || person.clientType !== "company") return null;
  const name = contactPersonName(person, locale);
  if (!name) return null;
  const job = person.jobTitle?.trim();
  const prefix = locale === "fr" ? "À l'attention de" : "Attn:";
  return `${prefix} ${name}${job ? `, ${job}` : ""}`;
}
