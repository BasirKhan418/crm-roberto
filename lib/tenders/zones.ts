/**
 * Client spec 21 Dec 2026 §2.3 / §2.4: price zones of a « Bordereau de soumission ». A zone is a place on a page of
 * the original PDF where a value is written when the priced copy is produced: the unit price, the line total, the
 * unit price in words (« P.u.e.t.l. »), the proposed product, the carry-overs (« À reporter » / « Report ») and the
 * TOTAL. Client-safe (no server imports).
 *
 * Coordinates: [x, y, width, height] in PDF points with the origin at the TOP-LEFT corner of the page (like the
 * screen and pdf.js viewports); the stamping code converts to the bottom-left origin of the PDF.
 */
export const TENDER_ZONE_KINDS = ["unit_price", "line_total", "price_in_words", "proposed_product", "carry_forward", "carried", "total", "free_text"] as const;
export type TenderZoneKind = (typeof TENDER_ZONE_KINDS)[number];

/** Kinds tied to one position (row). The others are tied to a page (carry-overs, total) or free. */
export const ROW_ZONE_KINDS: readonly TenderZoneKind[] = ["unit_price", "line_total", "price_in_words", "proposed_product"];

/** « À REPORTER » (bottom of a page) / « REPORT » (top of the next page) / « TOTAL » rows: never quote lines. */
export const TENDER_SUBTOTAL_KINDS = ["carry_forward", "carried", "total"] as const;
export type TenderSubtotalKind = (typeof TENDER_SUBTOTAL_KINDS)[number];

export type TenderZone = {
  zoneId: string;
  rowId: string | null;
  kind: TenderZoneKind;
  page: number;
  bbox: [number, number, number, number];
  userPlaced: boolean;
  fontSize: number | null;
  text: string | null;
  /** General contractor's statement only: the figure of the situation written here (« netToPay »…). */
  valueKey?: string | null;
  /** The text is an amount: right-aligned. */
  numeric?: boolean;
};

/** Text of a zone on the PDF and on the screen: 95 % of its height, at most 10 pt (client report 24 Dec 2026 P1-03: same size in both). */
export const ZONE_TEXT_RATIO = 0.95;
export const ZONE_TEXT_MAX = 10;

/** Client report 24 Dec 2026 §3: the reason of a row the user took out of the offer (red, struck, restorable). */
export const USER_DELETED = "user_deleted";

export const ZONE_MIN_WIDTH = 12;
export const ZONE_MIN_HEIGHT = 6;
export const TENDER_ZONES_MAX = 5000;
/** 2: fields placed from their label (lib/tenders/zones-labels.ts, client report 27 Dec 2026 P1-03). */
export const TENDER_ZONES_VERSION = 2;

/** Keeps a zone inside its page and above the minimum size (after a drag or a resize). */
export function clampZoneBox(bbox: readonly number[], page: { width: number; height: number }): [number, number, number, number] {
  const width = Math.min(Math.max(bbox[2] ?? ZONE_MIN_WIDTH, ZONE_MIN_WIDTH), page.width);
  const height = Math.min(Math.max(bbox[3] ?? ZONE_MIN_HEIGHT, ZONE_MIN_HEIGHT), page.height);
  const x = Math.min(Math.max(bbox[0] ?? 0, 0), page.width - width);
  const y = Math.min(Math.max(bbox[1] ?? 0, 0), page.height - height);
  const round = (value: number) => Math.round(value * 100) / 100;
  return [round(x), round(y), round(width), round(height)];
}

/** A dotted fill-in field: « …… », « ........ », « ______ » (at least 3 dots / underscores, nothing else). */
export function isDottedField(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (!/^[.…_·]+$/.test(compact)) return false;
  // « … » is three dots in one character.
  const weight = [...compact].reduce((sum, char) => sum + (char === "…" ? 3 : 1), 0);
  return weight >= 3;
}

/**
 * « P.u.e.t.l. » / « Pu en toutes lettres » / « Prix unitaire (en toutes lettres) » / « En toutes lettres ».
 */
export const PRICE_IN_WORDS_PATTERN =
  /^\s*(?:p\.?\s*u\.?\s*e\.?\s*t\.?\s*l\.?(?=$|[\s:(.…_])|(?:p\.?\s*u\.?|prix(?:\s+unitaire)?)\s*\(?\s*en\s+(?:toutes\s+)?lettres\)?|en\s+toutes\s+lettres)\s*:?/i;

const PRODUCT_WORD = "(?:marque|fabricant|produit|type|mod[èe]le|r[ée]f[ée]rence)";
/**
 * « Marque et produit proposé : …… (fiche technique à joindre) », and the other wordings of the same field (client
 * report 27 Dec 2026: the field of some positions was not found): « Marque et type proposés », « Produit proposé ».
 */
export const PROPOSED_PRODUCT_PATTERN = new RegExp(`^\\s*(?:[-•–]\\s*)?(?:${PRODUCT_WORD}(?:\\s*(?:,|/|&|et|ou)\\s*(?:de\\s+|le\\s+|la\\s+)?${PRODUCT_WORD})*\\s+propos[ée]e?s?|marque\\s*(?:et|/)\\s*(?:produit|type|mod[èe]le)(?=\\s*(?:$|[:(.…_])))\\s*:?`, "i");
export const DATASHEET_PATTERN = /fiches?\s+techniques?\s+(?:[àa]\s+joindre|jointes?)/i;

/** What is typed after « Marque et produit proposé »; punctuation alone (« : ») is not a product. */
export function productText(value: string | null | undefined): string | null {
  const text = (value ?? "").replace(/^[\s:.…_·\-–—]+/u, "").trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : null;
}

/** « À reporter » / « Report : » alone on their line (with their dots, or « de la page 29 »), not a sentence starting with « Report ». */
export function isCarryLabel(text: string): boolean {
  return /^(?:[àa]\s+reporter|report)(?:\s+(?:de\s+la\s+)?page\s*\d*)?[\s:.…_·€]*$/i.test(text.trim());
}

/** « TOTAL », « TOTAL HTVA », « TOTAL CHAPITRE 8 »; never « Sous-total », the VAT or a total incl. VAT. `general`: names no chapter. */
export function isTotalLabel(text: string, options: { general?: boolean } = {}): boolean {
  const value = text.replace(/[.…_·]{2,}/g, " ").replace(/\s+/g, " ").trim();
  if (!/^(?:montant\s+)?total\b/i.test(value) || value.split(" ").length > 9) return false;
  if (/\bttc\b|t\.\s*t\.\s*c|toutes\s+taxes|tva\s+(?:comprise|incluse)|^(?:montant\s+)?total\s+(?:de\s+la\s+)?t\.?\s*v\.?\s*a/i.test(value)) return false;
  if (!options.general) return true;
  return /^(?:montant\s+)?total(?:\s+(?:g[ée]n[ée]ral|h\.?\s*t\.?(?:\s*v\.?\s*a\.?)?|hors\s+(?:taxes?|t\.?\s*v\.?\s*a\.?)|(?:du|de\s+la|de\s+l['’])\s*(?:bordereau|soumission|offre)|€|eur(?:os?)?))*\s*:?$/i.test(value);
}

/** « À REPORTER », « REPORT : », « TOTAL » (also « Sous-total »). */
export function subtotalKindOf(text: string): TenderSubtotalKind | null {
  const value = text.trim();
  if (/^[àa]\s+reporter\b/i.test(value)) return "carry_forward";
  if (/^report\b\s*:?/i.test(value)) return "carried";
  if (/^(sous[- ]?)?total\b/i.test(value)) return "total";
  return null;
}
