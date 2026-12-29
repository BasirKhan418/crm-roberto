/**
 * Client report 28 Dec 2026 BUG-10: names of the general contractor's statement files (« décomptes »). Several of them
 * showed the same name and the same version in the documents: the name now carries the progress invoice AND the invoice
 * number, and never the words « Modèle de décompte » of the template it was filled from. Pure.
 */
import { formatInvoiceDisplayNumber, translate, type TranslationLocale } from "@/lib/i18n/messages";

const LOCALES: readonly TranslationLocale[] = ["fr", "en"];
const text = (locale: TranslationLocale, key: string, vars: Record<string, string | number>) => translate(locale, `billing.ui.statementTemplate.${key}`, vars);

/** One live document per progress invoice (db/models/Document.ts originKey). */
export const statementOriginKey = (invoiceId: unknown): string => `statement:${String(invoiceId)}`;

/** « Modèle de décompte – EG Dupont » → « EG Dupont ». */
export function statementTemplateLabel(name: string): string {
  let label = name.trim();
  for (const locale of LOCALES) {
    const prefix = text(locale, "templateName", { name: "" }).trim();
    if (label.toLowerCase().startsWith(prefix.toLowerCase())) label = label.slice(prefix.length).trim();
  }
  return label || name.trim();
}

type StatementNameInput = { sequence: number | null; invoiceNumber: string; templateName: string };

/** « Décompte n° 3 – FAC-2026-012 – EG Dupont »; a draft has no number yet: « Décompte n° 3 – EG Dupont ». */
export function filledStatementName(locale: TranslationLocale, input: StatementNameInput): string {
  const label = statementTemplateLabel(input.templateName);
  const number = input.invoiceNumber.startsWith("DRAFT-") ? null : formatInvoiceDisplayNumber(locale, input.invoiceNumber);
  const name = number ? `${number} – ${label}` : label;
  return (input.sequence ? text(locale, "filledName", { n: input.sequence, name }) : text(locale, "filledNameNoNumber", { name })).slice(0, 190);
}

/** Every name the application gave to the statement of this invoice (as a draft, before 28 Dec 2026, in the other language). */
export function formerStatementNames(input: StatementNameInput): string[] {
  const names = LOCALES.flatMap((locale) => [
    filledStatementName(locale, input),
    filledStatementName(locale, { ...input, invoiceNumber: "DRAFT-" }),
    text(locale, "filledName", { n: input.sequence ?? "", name: input.templateName }),
    text(locale, "filledName", { n: input.sequence ?? "", name: input.templateName }).replace(/\s+/g, " "),
  ]);
  return [...new Set(names.map((name) => name.trim()))];
}
