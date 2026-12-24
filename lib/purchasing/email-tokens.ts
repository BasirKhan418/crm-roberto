/**
 * Client report 24 Dec 2026 P3-22: the send window never shows a raw code. The variables of a company's e-mail text
 * ({{documentNumber}}, {{supplierName}}…) read as words in square brackets while the text is edited, and become the
 * codes again when it is sent (each supplier gets its own name and the number given at sending). Client-safe.
 */
const TOKENS = {
  supplierName: { fr: "[nom du fournisseur]", en: "[supplier name]" },
  documentNumber: { fr: "[numéro]", en: "[number]" },
  dueDate: { fr: "[date de besoin]", en: "[needed by]" },
  projectName: { fr: "[chantier]", en: "[site]" },
  companyName: { fr: "[votre entreprise]", en: "[your company]" },
} as const;

type Lang = "fr" | "en";

export function readableEmailText(text: string, lang: Lang, known: Partial<Record<keyof typeof TOKENS, string | null>> = {}): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (code, name: string) => {
    if (!(name in TOKENS)) return code;
    const key = name as keyof typeof TOKENS;
    return known[key]?.trim() || TOKENS[key][lang];
  });
}

export function withEmailTokens(text: string, lang: Lang): string {
  return Object.entries(TOKENS).reduce((result, [name, words]) => result.split(words[lang]).join(`{{${name}}}`), text);
}
