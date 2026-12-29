/**
 * M04/B3: deterministic classification of extracted lines (lib/tenders/extract/*) into tender rows, keeping the
 * source order and the source text (whitespace normalised only). Pure.
 *
 * Per line: numbering (column, or the start of the text), description, unit (verbatim + normalised code) and
 * quantity (French / English formats). Kinds:
 *   subtotal  description starts with "Sous-total", "Total" or "Report";
 *   item      a quantity parses (unit present; without a unit the row is still an item, flagged unit_unknown,
 *             M04-D10), or a unit is present without a readable quantity (flagged qty_unparsed);
 *   section   numbered, no quantity, no unit;
 *   note      unnumbered text without quantity — or, for PHYSICAL lines (PDF, OCR) only, a wrapped continuation
 *             merged into the previous row when it has no number, the previous row has no quantity yet and it
 *             starts at the previous row's description x (the first line's sourceRef is kept).
 * Level = numbering depth; an unnumbered row sits one level below the section it follows.
 * Issues: numbering_gap (1.1 then 1.3), unit_unknown, qty_unparsed, low_ocr_confidence (< 0.75).
 */
import { randomUUID } from "crypto";

import type { TenderRowRecord } from "@/db/repository/tender";
import type { TenderIssueCode, TenderRowKind } from "@/lib/tenders/constants";
import { normalizeSpaces, type RawLine, type SourceRef } from "@/lib/tenders/extract/types";
import { isNumberingGap, lotNumberOf, numberingLevel, numberingParts, splitNumbering } from "@/lib/tenders/numbering";
import { isIncludedToken, isMemoToken, isNumberToken, isPlaceholderToken, parseMoney, parsePercent, parseQuantity, parseSignedMoney } from "@/lib/tenders/parse-number";
import { findOpenPositions, FOLLOW_UP_PATTERN, type OpenPosition } from "@/lib/tenders/positions";
import { DATASHEET_PATTERN, isDottedField, PRICE_IN_WORDS_PATTERN, productText, PROPOSED_PRODUCT_PATTERN, subtotalKindOf, type TenderSubtotalKind } from "@/lib/tenders/zones";
import { isAcceptedUnit, isUnitToken, normalizeUnit } from "@/lib/tenders/units";

export const LOW_OCR_CONFIDENCE = 0.75;
/** Horizontal tolerance (page units) for a wrapped continuation line to align with the description. */
export const WRAP_X_TOLERANCE = 6;

// Client spec 21 Dec 2026 §2.3: « À REPORTER » (bottom of a page) is a carry-over too, like « REPORT ».
const SUBTOTAL_PATTERN = /^(sous[- ]?total|total|report|[àa]\s+reporter)\b/i;

/**
 * Client spec 21 Dec 2026 §2.3: « Le prix comprend : … » under a position (often several paragraphs): it belongs to
 * that position and is never a line of its own.
 */
export const PRICE_CLAUSE_PATTERN = /^(?:(?:le|ce)\s+prix\s+(?:unitaire\s+)?comprend|prix\s+comprenant|y\s+compris\b|comprenant\s*:)/iu;
/** Client report B3/B4: a footnote of the BOQ ("(1) …", "* …", "Nota : …"). */
export const FOOTNOTE_PATTERN = /^(?:\(\d{1,2}\)|\d{1,2}\)|\*{1,3})\s|^(?:nota|n\.\s?b\.?)\s*[:.]/iu;
/** Client report B4: a lot title ("LOT 03 — FAÇADES") even when it runs across the columns. */
export const LOT_TITLE_PATTERN = /^lot\s*[0-9A-Z]{1,3}\b/i;
/** Client report B3: options and variants are read but kept out of the total. */
export const OPTION_NUMBER_PATTERN = /^(?:opt(?:ion)?|var(?:iante)?|pse)[\s.\-]*\d*$/i;
export const OPTION_TEXT_PATTERN = /^(?:option|variante|pse\b|prestation suppl[ée]mentaire [ée]ventuelle|plus[- ]value optionnelle)/iu;
export const OPTION_SECTION_PATTERN = /\boptions?\b|\bvariantes?\b|non compris|\bpse\b|prestations? suppl[ée]mentaires? [ée]ventuelles?/iu;

export type DraftRow = {
  kind: TenderRowKind;
  number: string | null;
  level: number;
  description: string;
  unit: string | null;
  unitNormalized: string | null;
  quantity: number | null;
  sourceRef: SourceRef;
  confidence: number;
  issues: TenderIssueCode[];
  /** Indexes (in the engine's line list) of the lines this row was built from, ascending. */
  sourceLineIndexes: number[];
  /** Description x and page of the last merged line (wrapping), physical lines only. */
  wrapX: number | null;
  page: number | null;
  lastLine: number | null;
  /** Top and height of the last merged physical line (bbox), to tell a wrapped line from the next paragraph. */
  lastTop?: number | null;
  lastHeight?: number | null;
  physical: boolean;
  quantityText: string | null;
  /** The quantity could be read several ways (thousands groups) and no total confirmed one: flagged. */
  ambiguousQuantity: boolean;
  /** v3 C11: unit price excl. VAT in euros (column, or total ÷ quantity, or a consistent "qty price total" tail). */
  unitPrice: number | null;
  /** v3 C11: VAT rate in percent when the source gives one per line. */
  vatRate: number | null;
  /** Client report B3: « PM » line (pour mémoire): quantity 1 at 0 €, never flagged. */
  memo?: boolean;
  /**
   * Client report 18 Dec 2026 B3: what the document prints instead of a price: « PM » (pour mémoire) or « Inclus ».
   * The line is a valid article at 0 € that shows that word, never a line « without price ».
   */
  mention?: TenderLineMention;
  /** Client report B3: option / variant, out of the total (becomes a text line of the quote). */
  option?: boolean;
  /** Client spec 21 Dec 2026 §2.3: « Marque et produit proposé » (text typed in the document, if any). */
  proposedProduct?: string | null;
  requiresDatasheet?: boolean;
  /** §2.3: « À reporter » / « Report » / « TOTAL » row. */
  subtotalKind?: TenderSubtotalKind | null;
  /** §2.3: lines kept for the zones of this position only (« P.u.e.t.l. », « Marque et produit proposé »). */
  zoneLines?: Array<{ index: number; kind: "price_in_words" | "proposed_product" }>;
  /** §2.3: every fill-in line this position consumed (zone lines + the wrapped end of « … à joindre) »): never text. */
  consumedLines?: number[];
  /** §2.3: a « Le prix comprend » clause is being read into this position. */
  clauseOpen?: boolean;
  /** Client report 24 Dec 2026 P1-02 / P1-03: the line that prints the unit and the quantity (the place of the prices). */
  quantityLineIndex?: number;
  /** §2.3: « Marque et produit proposé : …… (fiche technique à » whose end wraps to the next line. */
  openProductText?: string | null;
};

export type TenderLineMention = "pm" | "included";

type Fields = {
  number: string | null;
  description: string;
  unit: string | null;
  quantity: number | null;
  quantityText: string | null;
  descriptionX: number | null;
  ambiguousQuantity?: boolean;
  unitPrice?: number | null;
  vatRate?: number | null;
  memo?: boolean;
  mention?: TenderLineMention;
  /** The line only fills the description column (a wrapped designation, a title, a note). */
  descriptionOnly?: boolean;
  /** The line carries an amount (price or total column) without a quantity: a total, a recap row. */
  amountOnly?: boolean;
};

/** Every way to read number tokens as values, joining "1" + "234,50" into a thousands group "1 234,50". */
function numberReadings(tokens: readonly string[]): string[][] {
  if (tokens.length === 0) return [[]];
  const readings: string[][] = [];
  for (const rest of numberReadings(tokens.slice(1))) readings.push([tokens[0], ...rest]);
  if (tokens.length > 1 && /^\d{1,3}$/.test(tokens[0])) {
    // Thousands groups: "1 234 567,50" = tokens joined while each next token is exactly 3 digits.
    let joined = tokens[0];
    for (let index = 1; index < tokens.length && /^\d{3}([.,]\d+)?$/.test(tokens[index]); index += 1) {
      joined = `${joined} ${tokens[index]}`;
      for (const rest of numberReadings(tokens.slice(index + 1))) readings.push([joined, ...rest]);
      if (!/^\d{3}$/.test(tokens[index])) break;
    }
  }
  return readings;
}

function consistent(values: number[]): boolean {
  if (values.length < 3) return false;
  const [quantity, price, total] = values;
  return Math.abs(quantity * price - total) <= Math.max(0.011, Math.abs(total) * 0.0005);
}

/**
 * "… m² 125,50 18,40 2 309,20" → trailing unit + quantity (the first value after the unit). When the numbers can
 * be read several ways ("3 250,00 750,00"), the reading where quantity × unit price = total wins; otherwise the
 * reading with the fewest values (largest thousands groups) is used and `ambiguous` is set (flagged qty_unparsed).
 * null when the text does not end with "<unit> <numbers>" after some description.
 */
export function splitTrailingUnitQuantity(text: string): { description: string; unit: string; quantityText: string; unitPrice?: number; ambiguous?: true } | null {
  const tokens = text.split(" ").filter(Boolean);
  let end = tokens.length;
  const numbers: string[] = [];
  // Currency marks between the amounts ("18,40 € 2 309,20 €", "850€") are skipped, never kept as text.
  while (end > 0) {
    const token = tokens[end - 1];
    if (CURRENCY_TOKEN.test(token)) {
      end -= 1;
      continue;
    }
    const bare = token.replace(/€$/, "");
    if (!isNumberToken(bare)) break;
    numbers.unshift(bare);
    end -= 1;
  }
  if (numbers.length === 0 || end <= 1 || !isUnitToken(tokens[end - 1])) return null;
  const readings = numberReadings(numbers).filter((reading) => reading.every((value) => parseQuantity(value) !== null));
  const matching = readings.filter((reading) => consistent(reading.map((value) => parseQuantity(value) as number)));
  const chosen = matching.length > 0 ? matching[0] : [...readings].sort((a, b) => a.length - b.length)[0];
  const ambiguous = matching.length === 0 && new Set(readings.map((reading) => reading[0])).size > 1;
  // v3 C11: the unit price is only taken when quantity × price = total confirms the reading.
  const unitPrice = matching.length > 0 ? parseMoney(chosen[1]) : null;
  return {
    description: tokens.slice(0, end - 1).join(" "),
    unit: tokens[end - 1],
    quantityText: chosen[0],
    ...(unitPrice !== null ? { unitPrice } : {}),
    ...(ambiguous ? { ambiguous: true as const } : {}),
  };
}

const CURRENCY_TOKEN = /^(€|eur|euros?|chf|ht|h\.t\.|ttc)$/i;

const OCR_NOISE_TOKEN = /^[,;:'‘’`"|.…°_\-–—]+$/;
const OCR_EDGE_NOISE = /^[,;:'‘’`"|.…°_\-–—\s]+|[,;:'‘’`"|.…°_\-–—\s]+$/g;

/**
 * OCR sources only (M04-D12): scanners and phone photos add punctuation specks around cells (", m3", "38,20 i",
 * "96.", "Le 412,00", "‘ 1.4"). Numbers / units lose their edge punctuation, quantity cells keep only their numeric
 * tokens, descriptions lose standalone punctuation tokens. Letters inside words are never changed.
 */
export function cleanOcrNumber(text: string | null): string | null {
  if (!text) return text;
  const cleaned = text.replace(OCR_EDGE_NOISE, "").replace(/°$/, "");
  return cleaned || null;
}

export function cleanOcrUnit(text: string | null): string | null {
  if (!text) return text;
  const tokens = normalizeSpaces(text).split(" ").map((token) => token.replace(OCR_EDGE_NOISE, "")).filter(Boolean);
  return tokens.length ? tokens.join(" ") : null;
}

export function cleanOcrQuantity(text: string | null): string | null {
  if (!text) return text;
  const tokens = normalizeSpaces(text)
    .split(" ")
    .map((token) => token.replace(/^[^\d]+|[^\d]+$/g, ""))
    .filter((token) => /^\d[\d.,]*$/.test(token));
  return tokens.length ? tokens.join(" ") : null;
}

export function cleanOcrDescription(text: string): string {
  return normalizeSpaces(
    normalizeSpaces(text)
      .split(" ")
      .filter((token) => !OCR_NOISE_TOKEN.test(token))
      .join(" ")
  );
}

function readFields(line: RawLine, hasNumberColumn: boolean, inTable: boolean): Fields {
  const fields = readRawFields(line, hasNumberColumn, inTable);
  if (typeof line.ocrConfidence !== "number") return fields;
  const quantityText = cleanOcrQuantity(fields.quantityText);
  return {
    ...fields,
    number: cleanOcrNumber(fields.number),
    unit: cleanOcrUnit(fields.unit),
    description: cleanOcrDescription(fields.description),
    quantityText,
    quantity: fields.quantity ?? parseQuantity(quantityText),
  };
}

function readRawFields(line: RawLine, hasNumberColumn: boolean, inTable: boolean): Fields {
  if (line.columns) {
    const columns = line.columns;
    let number = columns.number ? normalizeSpaces(columns.number) : null;
    let description = columns.description ? normalizeSpaces(columns.description) : "";
    if (!number && description && LOT_TITLE_PATTERN.test(description)) {
      // Client report B4: a lot title running from the number column across the table.
      const split = splitNumbering(description);
      if (split && split.rest) {
        number = split.number;
        description = split.rest;
      }
    }
    if (number && !description) {
      // "LOT 01 - GROS OEUVRE" in the number column (merged title cell).
      const split = splitNumbering(number);
      if (split && split.rest) {
        number = split.number;
        description = split.rest;
      } else if (!split) {
        description = number;
        number = null;
      }
    } else if (!number && !hasNumberColumn && description) {
      const split = splitNumbering(description);
      if (split && split.rest) {
        number = split.number;
        description = split.rest;
      }
    }
    // "LOT 01 | — INSTALLATION" in two cells: the dash between the number and the title is not part of the title.
    if (number) description = description.replace(/^[—–-]\s+/, "");
    // Client report 18 Dec 2026 B3: a cell that only holds a dash (« — ») is empty.
    const cellText = (value: string | undefined): string | null => {
      const clean = value ? normalizeSpaces(value) : "";
      return clean && !isPlaceholderToken(clean) ? clean : null;
    };
    const quantityText = cellText(columns.quantity);
    const unit = cellText(columns.unit);
    const priceText = cellText(columns.unitPrice);
    const totalText = cellText(columns.total);
    // Client report B3 + 18 Dec 2026 B3: « PM » (pour mémoire) or « Inclus », in the quantity, price or total cell of
    // an article (a number, a unit or a quantity), is a valid line at 0 €: quantity as written (else 1), price 0.
    const valueCells = [quantityText, priceText, totalText];
    const numericQuantity = typeof line.quantityValue === "number" ? parseQuantity(line.quantityValue) : parseQuantity(quantityText);
    const article = Boolean(number || unit || numericQuantity !== null);
    const mention: TenderLineMention | null = !article ? null : valueCells.some(isMemoToken) ? "pm" : valueCells.some(isIncludedToken) ? "included" : null;
    const quantity = mention ? numericQuantity ?? 1 : numericQuantity;
    const prices = priceFields(line, quantity);
    return {
      number,
      description,
      unit,
      quantity,
      quantityText: mention && numericQuantity === null ? null : quantityText,
      descriptionX: line.x ?? null,
      ...prices,
      ...(mention ? { mention, unitPrice: 0, ...(mention === "pm" ? { memo: true } : {}) } : {}),
      // Only a designation: nothing in the number, unit, quantity and price cells (a text that sat in the number
      // column without being a numbering is a designation too).
      descriptionOnly: Boolean(description) && !number && !unit && !quantityText && !priceText && !totalText && !columns.vat,
      amountOnly: !quantityText && !unit && Boolean(totalText || priceText),
    };
  }

  const text = normalizeSpaces(line.text);
  // Client report 18 Dec 2026 B3/B4: « Lot 01 — … » in mixed case is a lot inside the table; above the table it is
  // the title of the document (text), as before.
  const split = splitNumbering(text, { upperCaseLotOnly: !inTable });
  let rest = split ? split.rest : text;
  const number = split ? split.number : null;
  let unit: string | null = null;
  let quantityText: string | null = null;
  const trailing = splitTrailingUnitQuantity(rest);
  if (trailing) {
    rest = trailing.description;
    unit = trailing.unit;
    quantityText = trailing.quantityText;
  }
  let descriptionX = line.x ?? null;
  if (line.cellX && line.cells && split) {
    // The description starts at the first cell that is not just the number.
    const index = line.cells.findIndex((cell) => normalizeSpaces(cell) !== split.number);
    if (index > 0) descriptionX = line.cellX[index] ?? descriptionX;
  }
  return {
    number,
    description: rest,
    unit,
    quantity: parseQuantity(quantityText),
    quantityText,
    descriptionX,
    ...(trailing?.ambiguous ? { ambiguousQuantity: true } : {}),
    ...(trailing?.unitPrice !== undefined ? { unitPrice: trailing.unitPrice } : {}),
  };
}

/**
 * v3 C11: unit price (euros) and VAT rate of a column-mapped line. The price column wins; otherwise the total
 * divided by the quantity (rounded to the cent). XLSX numbers are read from the cell values.
 */
export function priceFields(line: RawLine, quantity: number | null): { unitPrice: number | null; vatRate: number | null } {
  const columns = line.columns ?? {};
  const priceText = columns.unitPrice ? normalizeSpaces(columns.unitPrice) : null;
  const totalText = columns.total ? normalizeSpaces(columns.total) : null;
  // Client report B3: « Inclus » is a free line (0 €); a « moins-value » has a negative price.
  const included = isIncludedToken(priceText) || (!priceText && isIncludedToken(totalText));
  const unitPrice = included ? 0 : typeof line.unitPriceValue === "number" ? parseSignedMoney(line.unitPriceValue) : parseSignedMoney(priceText);
  const total = isIncludedToken(totalText) ? 0 : typeof line.totalValue === "number" ? parseSignedMoney(line.totalValue) : parseSignedMoney(totalText);
  const vatRate = typeof line.vatValue === "number" ? parsePercent(line.vatValue) : parsePercent(columns.vat ? normalizeSpaces(columns.vat) : null);
  const derived = unitPrice === null && total !== null && quantity !== null && quantity > 0 ? Math.round((total / quantity) * 100) / 100 : null;
  return { unitPrice: unitPrice ?? derived, vatRate };
}

/**
 * Client report 17 Dec 2026 B4: a line with a unit cell but no quantity and no price is an article only when it is
 * numbered and its unit is a real unit (« 4 | Item à chiffrer | ens »): a date or a signature printed under the Unité
 * column (« Fait à …, le … ») is text.
 */
function kindOf(fields: Fields): TenderRowKind {
  if (SUBTOTAL_PATTERN.test(fields.description)) return "subtotal";
  if (fields.mention) return "item";
  if (fields.quantity !== null) return "item";
  if (fields.unit) {
    const valued = Boolean(fields.quantityText) || typeof fields.unitPrice === "number" || Boolean(fields.memo);
    if (valued || (fields.number && normalizeUnit(fields.unit))) return "item";
  }
  return fields.number ? "section" : "note";
}

/** Client report 17 Dec 2026 B4: a date / signature block line (« Fait à …, le … », « Signature et cachet »). */
export const SIGNATURE_PATTERN = /^(?:fait [àa]\b|le soussign[ée]|cachet|signature|lu et approuv[ée]|bon pour accord|date et signature|le\s*[….]{2,}|date\s*[:.…])/iu;

/** A title that reads as finished: parentheses closed, no dangling comma, dash or linking word at its end. */
function isClosedTitle(title: string): boolean {
  const text = title.trim();
  if (!text) return false;
  if ((text.match(/\(/g) ?? []).length !== (text.match(/\)/g) ?? []).length) return false;
  if (/[,;:(\-–—/&]$/.test(text)) return false;
  return !/(?:^|[\s'’])(?:de|du|des|d|et|ou|à|au|aux|en|pour|sur|sous|avec|par|la|le|les|l|un|une|of|and|the|for|with)$/iu.test(text);
}

/**
 * Client report 18 Dec 2026 B4: a remark printed under a lot / section title (« Surface de toiture mesurée sur
 * plans : 865,40 m². … » under « LOT 02 — ÉTANCHÉITÉ TOITURE-TERRASSE ») is not the end of that title: the title is
 * a finished heading in capitals and the line starts a sentence of its own.
 */
function startsRemarkUnderTitle(previous: DraftRow, description: string, fields: Fields): boolean {
  if (previous.kind !== "section" || fields.quantity !== null || fields.unit) return false;
  const heading = Boolean(lotNumberOf(previous.number)) || !/\p{Ll}/u.test(previous.description);
  return heading && isClosedTitle(previous.description) && /^\p{Lu}[\p{Ll}'’]/u.test(description);
}

/**
 * Client spec 21 Dec 2026 §2.3: what a « Marque et produit proposé » line says (a product already typed, the
 * « fiche technique à joindre » flag). A parenthesis left open waits for the end of the sentence on the next line.
 */
function readProposedProduct(row: DraftRow, text: string): void {
  const open = (text.match(/\(/g) ?? []).length > (text.match(/\)/g) ?? []).length;
  row.openProductText = open ? text : null;
  const typed = text
    .replace(PROPOSED_PRODUCT_PATTERN, "")
    .replace(/\(\s*fiches?\s+techniques?[^)]*\)?/iu, "")
    .replace(/[.…_·]{3,}/g, " ")
    .trim();
  // Client report 27 Dec 2026: « … (fiche technique à joindre) : » left its « : » as if it were a product.
  row.proposedProduct = productText(typed)?.slice(0, 300) ?? null;
  row.requiresDatasheet = DATASHEET_PATTERN.test(text) || /fiches?\s+techniques?/iu.test(text);
}

/** Client spec 21 Dec 2026 §2.3: « À reporter » / « Report » (page carry-overs of a bordereau). */
export function isCarryOver(text: string): boolean {
  const kind = subtotalKindOf(text);
  return kind === "carry_forward" || kind === "carried";
}

/** The row of a position that ends with its quantity line (lib/tenders/positions.ts), from its first line. */
function openPosition(line: RawLine, fields: Fields, position: OpenPosition, index: number): DraftRow {
  return {
    kind: "item",
    number: fields.number,
    level: 0,
    description: fields.description,
    unit: position.unit,
    unitNormalized: null,
    quantity: position.quantity,
    sourceRef: line.sourceRef,
    confidence: typeof line.ocrConfidence === "number" ? Math.max(0, Math.min(1, line.ocrConfidence)) : 1,
    issues: [],
    sourceLineIndexes: position.end === index ? [index] : [index, position.end],
    quantityLineIndex: position.end,
    wrapX: null,
    page: line.sourceRef.page ?? null,
    // Nothing printed under the quantity line continues the designation, except the fill-in lines and clauses.
    lastLine: null,
    physical: Boolean(line.physical),
    quantityText: position.quantityText,
    ambiguousQuantity: false,
    unitPrice: null,
    vatRate: null,
  };
}

/** One more line of an open position: a fill-in line, or text of its description. */
function addToPosition(row: DraftRow, line: RawLine, index: number): void {
  const text = normalizeSpaces(line.text);
  const consume = () => (row.consumedLines ??= []).push(index);
  if (typeof line.ocrConfidence === "number") row.confidence = Math.min(row.confidence, Math.max(0, line.ocrConfidence));
  if (row.openProductText && !PRICE_IN_WORDS_PATTERN.test(text) && text.length <= 60) {
    readProposedProduct(row, `${row.openProductText} ${text}`);
    consume();
    return;
  }
  row.openProductText = null;
  if (PRICE_IN_WORDS_PATTERN.test(text) || PROPOSED_PRODUCT_PATTERN.test(text)) {
    const product = PROPOSED_PRODUCT_PATTERN.test(text);
    (row.zoneLines ??= []).push({ index, kind: product ? "proposed_product" : "price_in_words" });
    consume();
    if (product) readProposedProduct(row, text);
    return;
  }
  if (isDottedField(text) || FOLLOW_UP_PATTERN.test(text)) {
    consume();
    return;
  }
  row.description = normalizeSpaces(`${row.description} ${typeof line.ocrConfidence === "number" ? cleanOcrDescription(text) : text}`);
  row.sourceLineIndexes.splice(-1, 0, index);
}

/** Raw lines → draft rows (no ids yet). `hasNumberColumn`: the source maps a numbering column. */
export function classifyLines(lines: readonly RawLine[], options: { hasNumberColumn?: boolean } = {}): DraftRow[] {
  const rows: DraftRow[] = [];
  let inTable = false;
  const read = lines.map((line) => {
    if (line.columns) inTable = true;
    return readFields(line, Boolean(options.hasNumberColumn), inTable);
  });
  // Client report 24 Dec 2026 P1-02: positions that end with their unit and quantity are read as a whole.
  const positions = findOpenPositions(lines, (index) => read[index]);
  let openUntil = -1;
  let current: DraftRow | null = null;
  lines.forEach((line, index) => {
    const fields = read[index];
    const position = positions.get(index);
    if (position) {
      current = openPosition(line, fields, position, index);
      rows.push(current);
      openUntil = position.end;
      return;
    }
    if (current && index <= openUntil && !isCarryOver(normalizeSpaces(line.text))) {
      if (index < openUntil) addToPosition(current, line, index);
      return;
    }
    // Fill-in dots alone are never a line, nor the « Suivi pos. 8.2 » of a page.
    if (isDottedField(line.text) || FOLLOW_UP_PATTERN.test(normalizeSpaces(line.text))) return;
    const fallback = normalizeSpaces(line.text);
    // Client spec 21 Dec 2026 §2.3: « À REPORTER : …… » / « TOTAL HT : …… »: the dots are the fill-in field, not text.
    const description = fields.description || (SUBTOTAL_PATTERN.test(fallback) ? normalizeSpaces(fallback.replace(/(^|\s)[.…_·]{2,}(?=\s|$)/gu, " ")) : fallback);
    const previous = rows[rows.length - 1];
    const page = line.sourceRef.page ?? null;
    const lineNumber = line.sourceRef.line ?? null;
    const confidence = typeof line.ocrConfidence === "number" ? Math.max(0, Math.min(1, line.ocrConfidence)) : 1;

    // Client spec 21 Dec 2026 §2.3 (« Bordereau de soumission »): lines that belong to the position above.
    // Client report 24 Dec 2026 P1-03: « P.u.e.t.l. » printed under the quantity line of a position that crossed a page
    // comes after the carry-overs of that page.
    let owner = previous;
    if (PRICE_IN_WORDS_PATTERN.test(normalizeSpaces(line.text)) || PROPOSED_PRODUCT_PATTERN.test(normalizeSpaces(line.text)))
      for (let back = rows.length - 1; owner?.subtotalKind && back >= 0; back -= 1) owner = rows[back];
    const lastItem = owner && owner.kind === "item" ? owner : undefined;
    const wholeText = normalizeSpaces(line.text);
    if (lastItem?.openProductText && !fields.number && fields.quantity === null && !PRICE_IN_WORDS_PATTERN.test(wholeText) && wholeText.length <= 60) {
      // The end of a wrapped « Marque et produit proposé … (fiche technique à » line: « joindre) ».
      readProposedProduct(lastItem, `${lastItem.openProductText} ${wholeText}`);
      (lastItem.consumedLines ??= []).push(index);
      return;
    }
    if (lastItem) lastItem.openProductText = null;
    if (lastItem && !fields.number && fields.quantity === null && PRICE_IN_WORDS_PATTERN.test(wholeText)) {
      // « P.u.e.t.l. : …… »: the place of the unit price in words. Not text of the designation.
      (lastItem.zoneLines ??= []).push({ index, kind: "price_in_words" });
      (lastItem.consumedLines ??= []).push(index);
      lastItem.clauseOpen = false;
      return;
    }
    if (lastItem && !fields.number && fields.quantity === null && PROPOSED_PRODUCT_PATTERN.test(wholeText)) {
      // « Marque et produit proposé : …… (fiche technique à joindre) »: what the company proposes, typed later.
      (lastItem.zoneLines ??= []).push({ index, kind: "proposed_product" });
      (lastItem.consumedLines ??= []).push(index);
      lastItem.clauseOpen = false;
      readProposedProduct(lastItem, wholeText);
      return;
    }
    const clauseLine = !fields.number && fields.quantity === null && !fields.unit && !fields.amountOnly && !SUBTOTAL_PATTERN.test(description) && !LOT_TITLE_PATTERN.test(description);
    if (lastItem && clauseLine && (PRICE_CLAUSE_PATTERN.test(description) || (lastItem.clauseOpen && !isDottedField(description)))) {
      // « Le prix comprend : … » and its following paragraphs (no number, unit or quantity) complete the position.
      lastItem.description = normalizeSpaces(`${lastItem.description} ${description}`);
      lastItem.sourceLineIndexes.push(index);
      lastItem.lastLine = lineNumber;
      lastItem.page = page;
      lastItem.lastTop = line.sourceRef.bbox?.[1] ?? null;
      lastItem.lastHeight = line.sourceRef.bbox?.[3] ?? null;
      lastItem.clauseOpen = true;
      return;
    }
    if (lastItem) lastItem.clauseOpen = false;

    const top = line.sourceRef.bbox?.[1] ?? null;
    const height = line.sourceRef.bbox?.[3] ?? null;
    const nextLine =
      previous !== undefined &&
      previous.page === page &&
      previous.lastLine !== null &&
      lineNumber === previous.lastLine + 1 &&
      // A blank space between the two lines makes them two paragraphs.
      (top === null || previous.lastTop == null || !previous.lastHeight || top - previous.lastTop <= previous.lastHeight * 1.9);
    // Client report B4: a designation that wraps over a page break continues on the first line of the next page.
    const nextPage =
      previous !== undefined &&
      previous.page !== null &&
      page === previous.page + 1 &&
      index > 0 &&
      lines[index - 1].sourceRef.page === previous.page &&
      previous.sourceLineIndexes[previous.sourceLineIndexes.length - 1] === index - 1;
    const aligned =
      Boolean(line.physical) &&
      previous !== undefined &&
      previous.physical &&
      !fields.number &&
      previous.kind !== "subtotal" &&
      !SUBTOTAL_PATTERN.test(description) &&
      !FOOTNOTE_PATTERN.test(description) &&
      !LOT_TITLE_PATTERN.test(description) &&
      (nextLine || nextPage) &&
      previous.wrapX !== null &&
      fields.descriptionX !== null &&
      Math.abs(fields.descriptionX - previous.wrapX) <= WRAP_X_TOLERANCE;
    // Wrapped designation printed with its quantity on the LAST line (the row has no quantity yet). Outside a table
    // (no columns) two text lines are two paragraphs, and an amount alone (a recap row) is never a continuation.
    const wrapsBeforeQuantity =
      aligned &&
      previous !== undefined &&
      previous.quantity === null &&
      !fields.amountOnly &&
      (line.columns !== undefined || previous.kind !== "note") &&
      !startsRemarkUnderTitle(previous, description, fields);
    // Client report B4: wrapped designation printed with its quantity on the FIRST line: the next lines only fill the
    // description column and continue the sentence.
    // Client report 17 Dec 2026 B4: a line that only fills the description column, right under an article (same x,
    // within the line gap), continues its designation even when it starts with a capital.
    const wrapsAfterQuantity =
      aligned && previous !== undefined && previous.kind === "item" && previous.quantity !== null && Boolean(fields.descriptionOnly) && !SIGNATURE_PATTERN.test(description);
    const isContinuation = wrapsBeforeQuantity || wrapsAfterQuantity;

    if (isContinuation && previous) {
      previous.description = normalizeSpaces(`${previous.description} ${description}`);
      previous.sourceLineIndexes.push(index);
      previous.lastLine = lineNumber;
      previous.page = page;
      previous.lastTop = top;
      previous.lastHeight = height;
      previous.confidence = Math.min(previous.confidence, confidence);
      if (fields.unit && !previous.unit) previous.unit = fields.unit;
      if (fields.quantity !== null) previous.quantity = fields.quantity;
      if (fields.quantityText) previous.quantityText = fields.quantityText;
      if (fields.ambiguousQuantity) previous.ambiguousQuantity = true;
      if (fields.unitPrice != null && previous.unitPrice === null) previous.unitPrice = fields.unitPrice;
      if (fields.vatRate != null && previous.vatRate === null) previous.vatRate = fields.vatRate;
      if (previous.quantity !== null || previous.unit) previous.kind = "item";
      return;
    }

    rows.push({
      kind: kindOf({ ...fields, description }),
      number: fields.number,
      level: 0,
      description,
      unit: fields.unit,
      unitNormalized: null,
      quantity: fields.quantity,
      sourceRef: line.sourceRef,
      confidence,
      issues: [],
      sourceLineIndexes: [index],
      wrapX: fields.descriptionX,
      page,
      lastLine: lineNumber,
      lastTop: top,
      lastHeight: height,
      physical: Boolean(line.physical),
      quantityText: fields.quantityText,
      ambiguousQuantity: Boolean(fields.ambiguousQuantity),
      unitPrice: fields.unitPrice ?? null,
      vatRate: fields.vatRate ?? null,
      ...(fields.memo ? { memo: true } : {}),
      ...(fields.mention ? { mention: fields.mention } : {}),
      // Only the carry-overs are marked: a « Sous-total » / « Total » row keeps its meaning (a quote subtotal).
      ...(isCarryOver(description) ? { subtotalKind: subtotalKindOf(description) } : {}),
    });
  });

  normalizeLotTitles(rows);
  markMissingQuantities(rows);
  assignLevelsAndIssues(rows);
  markOptions(rows);
  return rows;
}

/**
 * Client report 24 Dec 2026 P1-02: a numbered line without unit and quantity among the articles of the same group
 * (« 8.7 » after « 8.6 ») is a position whose quantity could not be read, not a title: it stays an article and is
 * flagged. A title has rows of its own (« 8.7.1 », or articles without a number under it). Mutates `rows`.
 */
export function markMissingQuantities(rows: DraftRow[]): void {
  const parentOf = (number: string | null) => (number ? numberingParts(number)?.parent || null : null);
  const itemParents = new Set(rows.filter((row) => row.kind === "item" && row.number).map((row) => parentOf(row.number)));
  rows.forEach((row, index) => {
    const parent = parentOf(row.number);
    if (row.kind !== "section" || !row.number || !parent || lotNumberOf(row.number) || !itemParents.has(parent)) return;
    const own = row.number.replace(/\.$/, "");
    if (rows.some((other) => other !== row && other.number && (other.number.startsWith(`${own}.`) || other.number.startsWith(`${own}-`)))) return;
    for (let next = index + 1; next < rows.length && !rows[next].number; next += 1) if (rows[next].kind === "item") return;
    row.kind = "item";
  });
}

/**
 * Client report 17 Dec 2026 B3/B4: a lot title is a section numbered from its title (« LOT 03 — FAÇADES » → number
 * « LOT 03 », title « FAÇADES »), also when the number column (or the AI) gave no number; the dash between the
 * number and the title is not part of the title. Mutates `rows`.
 */
export function normalizeLotTitles(rows: DraftRow[]): void {
  for (const row of rows) {
    if (row.kind !== "section" && row.kind !== "note") continue;
    if (!row.number && LOT_TITLE_PATTERN.test(row.description)) {
      // A text line « Lot 03 - … » (mixed case) stays the text it was read as; a section title is a lot in any case.
      const split = splitNumbering(row.description, { upperCaseLotOnly: row.kind === "note" });
      if (!split || !split.rest) continue;
      row.number = split.number;
      row.description = split.rest;
      row.kind = "section";
    }
    if (row.kind === "section" && lotNumberOf(row.number)) row.description = row.description.replace(/^[—–-]\s*/, "");
  }
}

/** First group of a numbering, numbers without their leading zeros ("02.3" → "2", "A.1" → "A"). */
function numberRoot(number: string): string {
  const group = number.trim().replace(/^lot\s*/i, "").split(/[.\-\s]/)[0] ?? "";
  return /^\d+$/.test(group) ? String(Number(group)) : group.toUpperCase();
}

/** Levels from numbering (unnumbered rows: one below the open section) and the per-row issues. Mutates `rows`. */
export function assignLevelsAndIssues(rows: DraftRow[]): void {
  let sectionLevel: number | null = null;
  // Client report 17 Dec 2026 B3/B4: the open lot (« LOT 02 » → "2"). Its rows numbered « 02.x » nest by their
  // numbering; rows numbered on their own (« 1 », « 1.1 ») sit one level below the lot.
  let lot: string | null = null;
  const lastSibling = new Map<string, string>();
  for (const row of rows) {
    if (row.number) {
      const lotNumber = row.kind === "section" ? lotNumberOf(row.number) : null;
      if (lotNumber) lot = numberRoot(lotNumber);
      row.level = numberingLevel(row.number);
      if (!lotNumber && lot !== null && numberRoot(row.number) !== lot) row.level = Math.min(6, row.level + 1);
      if (row.kind === "section") sectionLevel = row.level;
    } else {
      row.level = sectionLevel === null ? 0 : Math.min(6, sectionLevel + 1);
    }

    const issues = new Set<TenderIssueCode>();
    if (row.number) {
      const parts = numberingParts(row.number);
      if (parts) {
        const key = `${numberingLevel(row.number)}|${parts.parent}`;
        const previous = lastSibling.get(key);
        if (previous && isNumberingGap(previous, row.number)) issues.add("numbering_gap");
        lastSibling.set(key, row.number);
      }
    }
    row.unitNormalized = normalizeUnit(row.unit);
    // Client report 18 Dec 2026 B3: « m².sem » (a known unit per period) is a valid unit; a « PM » / « Inclus » line
    // needs neither a unit nor a quantity, so it is never flagged for them.
    const acceptedUnit = isAcceptedUnit(row.unit);
    if (row.kind === "item") {
      if (!row.mention) {
        if (!row.unit || !acceptedUnit) issues.add("unit_unknown");
        if (row.quantity === null) issues.add("qty_unparsed");
      }
    } else if (row.unit && !acceptedUnit) {
      issues.add("unit_unknown");
    }
    if ((row.quantityText && row.quantity === null) || row.ambiguousQuantity) issues.add("qty_unparsed");
    if (row.confidence < LOW_OCR_CONFIDENCE) issues.add("low_ocr_confidence");
    row.issues = [...issues];
  }
}

/**
 * Client report B3: options and variants (« non comprises dans le total »): an article numbered OPT-/VAR-/PSE, one
 * whose text starts with « Option », « Variante », one under a section titled so (until the next section of the same
 * or a higher level), and a « moins-value » (negative price, a quote line cannot hold one). Mutates `rows`.
 */
export function markOptions(rows: DraftRow[]): void {
  let optionLevel: number | null = null;
  for (const row of rows) {
    if (row.kind === "section") {
      if (optionLevel !== null && row.level <= optionLevel) optionLevel = null;
      if (OPTION_SECTION_PATTERN.test(row.description)) optionLevel = row.level;
      continue;
    }
    if (row.kind !== "item") continue;
    const option =
      optionLevel !== null ||
      OPTION_NUMBER_PATTERN.test(row.number ?? "") ||
      OPTION_TEXT_PATTERN.test(row.description) ||
      (typeof row.unitPrice === "number" && row.unitPrice < 0);
    if (option) row.option = true;
  }
}

/** Final rows: stable ids, original order, parents from levels (innermost open section). */
export function finalizeRows(drafts: readonly DraftRow[], makeId: () => string = randomUUID): TenderRowRecord[] {
  const open: Array<{ level: number; rowId: string }> = [];
  return drafts.map((draft, index) => {
    const rowId = makeId();
    while (open.length > 0 && open[open.length - 1].level >= draft.level) open.pop();
    const parentRowId = open.length > 0 ? open[open.length - 1].rowId : null;
    if (draft.kind === "section") open.push({ level: draft.level, rowId });
    const sourceRef: TenderRowRecord["sourceRef"] = {
      page: draft.sourceRef.page ?? null,
      sheet: draft.sourceRef.sheet ?? null,
      cell: draft.sourceRef.cell ?? null,
      line: draft.sourceRef.line ?? null,
      ...(draft.sourceRef.bbox ? { bbox: draft.sourceRef.bbox } : {}),
    };
    return {
      rowId,
      order: index,
      originalOrder: index,
      kind: draft.kind,
      number: draft.number,
      level: draft.level,
      parentRowId,
      description: draft.description.slice(0, 4000),
      unit: draft.unit ? draft.unit.slice(0, 20) : null,
      unitNormalized: draft.unitNormalized,
      quantity: draft.kind === "item" ? draft.quantity : null,
      // v3 C11: prices are stored in cents like quote lines; VAT in percent.
      unitPriceExcludingTax: draft.kind === "item" && typeof draft.unitPrice === "number" ? Math.round(draft.unitPrice * 100) : null,
      vatRate: draft.kind === "item" && typeof draft.vatRate === "number" ? draft.vatRate : null,
      ...(draft.kind === "item" && draft.option ? { option: true } : {}),
      ...(draft.kind === "item" && draft.mention ? { mention: draft.mention } : {}),
      // Client spec 21 Dec 2026 §2.3.
      ...(draft.kind === "item" && draft.proposedProduct ? { proposedProduct: draft.proposedProduct } : {}),
      ...(draft.kind === "item" && draft.requiresDatasheet ? { requiresDatasheet: true } : {}),
      ...(draft.kind === "subtotal" && draft.subtotalKind ? { subtotalKind: draft.subtotalKind } : {}),
      sourceRef,
      confidence: Math.round(draft.confidence * 1000) / 1000,
      issues: draft.issues,
      editedByUser: false,
      hidden: false,
    };
  });
}
