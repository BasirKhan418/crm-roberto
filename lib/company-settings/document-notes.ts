/**
 * Client report 27 Dec 2026: the company's default notes and conditions of a new quote, invoice or credit note.
 * Pure (shared by the server and the forms).
 */
export const DOCUMENT_NOTES_KINDS = ['quote', 'invoice', 'creditNote'] as const;
export type DocumentNotesKind = (typeof DOCUMENT_NOTES_KINDS)[number];

export const DOCUMENT_NOTES_FIELD = { quote: 'quoteNotes', invoice: 'invoiceNotes', creditNote: 'creditNoteNotes' } as const;

type Localized = { en?: string | null; fr?: string | null } | null | undefined;

/** The text in the user's language, else the other language: a company that filled in one language gets it everywhere. */
export function defaultNotesText(notes: Localized, locale: 'en' | 'fr'): string | null {
  const text = (locale === 'fr' ? [notes?.fr, notes?.en] : [notes?.en, notes?.fr]).find((value) => value?.trim());
  return text?.trim() ?? null;
}
