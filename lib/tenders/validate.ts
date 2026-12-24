/**
 * M04/B4: deterministic guard of the AI structuring step. ALWAYS runs after the AI; the thresholds are not to be
 * relaxed to pass tests (M04 §9). Pure.
 *
 *  (a) a chunk whose rows reference line indexes that are not ascending inside a row, or that go backwards from
 *      one row to the next, is rejected as a whole (its lines use the deterministic rows);
 *  (b) a row's description must match the text of the lines it references, minus its number / unit / quantity /
 *      price tokens: token-set similarity ≥ 0.97 AND every word of the description present in those lines —
 *      otherwise the row falls back to the deterministic row(s), flagged "text_mismatch";
 *  (c) the number must appear verbatim in the referenced lines;  (d) the quantity (and the unit) must appear there;
 *  (e) v3 C11: a unit price must appear there too (as written, or as total ÷ quantity of the deterministic row);
 *      an AI row without a price takes the price / VAT the deterministic pass read on the same lines;
 *  every source line is covered by exactly one row (rows overlapping an accepted row are dropped, overlap chunks are
 *  deduplicated); a line covered by nothing becomes a "note" flagged "unassigned".
 * Confidence of an AI row = min(OCR confidence of its lines, its token agreement).
 */
import { FOLLOW_UP_PATTERN } from "@/lib/tenders/positions";
import { isDottedField } from "@/lib/tenders/zones";
import { assignLevelsAndIssues, markOptions, normalizeLotTitles, type DraftRow } from "@/lib/tenders/classify";
import type { TenderIssueCode, TenderRowKind } from "@/lib/tenders/constants";
import { normalizeSpaces, type RawLine } from "@/lib/tenders/extract/types";
import { isIncludedToken, isMemoToken, parseQuantity } from "@/lib/tenders/parse-number";

export const MIN_TOKEN_SIMILARITY = 0.97;

export type AiRow = {
  sourceLineIndexes: number[];
  kind: TenderRowKind;
  number: string | null;
  description: string;
  unit: string | null;
  quantity: number | null;
  /** v3 C11: unit price excl. VAT in euros, or null. */
  unitPrice?: number | null;
};

export type AiChunk = { start: number; end: number; rows: AiRow[] };

export type ValidationReport = { acceptedRows: number; rejectedChunks: number; mismatchedRows: number; unassignedLines: number };

/** Lower-case word tokens (letters and digits, accents kept). */
export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(Boolean);
}

function isNumeric(token: string): boolean {
  return /^\d+$/.test(token);
}

/** Every quantity a source text could contain (single tokens and "1 234,50" groups), parsed. */
export function quantitiesIn(text: string): number[] {
  const parts = normalizeSpaces(text).split(" ");
  const values: number[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const single = parseQuantity(parts[index]);
    if (single !== null) values.push(single);
    let joined = parts[index];
    for (let next = index + 1; next < parts.length && /^\d{1,3}$/.test(parts[index]) && /^\d{3}([.,]\d+)?$/.test(parts[next]); next += 1) {
      joined = `${joined} ${parts[next]}`;
      const grouped = parseQuantity(joined);
      if (grouped !== null) values.push(grouped);
    }
  }
  return values;
}

/** Token agreement of a description with its source text (b). */
export function descriptionAgreement(row: Pick<AiRow, "description" | "number" | "unit">, sourceText: string): { similarity: number; allWordsInSource: boolean } {
  const descriptionTokens = new Set(tokens(row.description));
  const sourceTokenList = tokens(sourceText);
  const removable = new Set([...tokens(row.number ?? ""), ...tokens(row.unit ?? "")]);
  // Client report 17 Dec 2026 B3: « PM » / « Inclus » in the price columns are values, not designation words.
  const source = new Set(
    sourceTokenList
      .filter((token) => !removable.has(token) || descriptionTokens.has(token))
      .filter((token) => !isNumeric(token) || descriptionTokens.has(token))
      .filter((token) => !(isMemoToken(token) || isIncludedToken(token)) || descriptionTokens.has(token))
  );
  const allWordsInSource = [...descriptionTokens].every((token) => sourceTokenList.includes(token));
  let intersection = 0;
  for (const token of descriptionTokens) if (source.has(token)) intersection += 1;
  const union = new Set([...descriptionTokens, ...source]).size;
  return { similarity: union === 0 ? 1 : intersection / union, allWordsInSource };
}

function sourceTextOf(lines: readonly RawLine[], indexes: readonly number[]): string {
  return normalizeSpaces(indexes.map((index) => lines[index]?.text ?? "").join(" "));
}

function chunkIsOrdered(rows: readonly AiRow[], lineCount: number): boolean {
  let last = -1;
  for (const row of rows) {
    const indexes = row.sourceLineIndexes;
    if (indexes.length === 0) return false;
    for (let index = 0; index < indexes.length; index += 1) {
      const value = indexes[index];
      if (!Number.isInteger(value) || value < 0 || value >= lineCount) return false;
      if (index > 0 && value <= indexes[index - 1]) return false;
    }
    if (indexes[0] < last) return false;
    last = indexes[indexes.length - 1];
  }
  return true;
}

type RowCheck = { ok: true; agreement: number } | { ok: false };

/**
 * Client report 17 Dec 2026 B3: `allowNegativePrice` when the deterministic pass read the same lines as an option /
 * variant (a « moins-value » has a negative price, compared without its sign).
 */
export function checkAiRow(row: AiRow, lines: readonly RawLine[], options: { allowNegativePrice?: boolean } = {}): RowCheck {
  const source = sourceTextOf(lines, row.sourceLineIndexes);
  if (!normalizeSpaces(row.description)) return { ok: false };
  const { similarity, allWordsInSource } = descriptionAgreement(row, source);
  if (similarity < MIN_TOKEN_SIMILARITY || !allWordsInSource) return { ok: false };
  if (row.number && !source.includes(row.number.trim())) return { ok: false };
  if (row.unit && !source.includes(row.unit.trim())) return { ok: false };
  if (row.quantity !== null && row.quantity !== undefined) {
    if (!Number.isFinite(row.quantity) || row.quantity < 0) return { ok: false };
    if (!quantitiesIn(source).some((value) => Math.abs(value - row.quantity!) < 1e-9)) return { ok: false };
  }
  if (row.unitPrice !== null && row.unitPrice !== undefined) {
    if (!Number.isFinite(row.unitPrice) || (row.unitPrice < 0 && !options.allowNegativePrice)) return { ok: false };
    const amounts = quantitiesIn(source.replace(/€/g, " ").replace(/(^|\s)[-−–](?=\d)/g, "$1"));
    const price = Math.abs(row.unitPrice);
    // « Inclus » / « PM » is a price of 0 €.
    const free = price === 0 && tokens(source).some((token) => isMemoToken(token) || isIncludedToken(token));
    if (!free && !amounts.some((value) => Math.abs(value - price) < 0.005)) return { ok: false };
  }
  return { ok: true, agreement: similarity };
}

function aiDraft(row: AiRow, lines: readonly RawLine[], agreement: number): DraftRow {
  const first = lines[row.sourceLineIndexes[0]];
  const ocr = row.sourceLineIndexes.map((index) => lines[index]?.ocrConfidence).filter((value): value is number => typeof value === "number");
  const confidence = Math.min(agreement, ...(ocr.length ? ocr : [1]));
  const kind: TenderRowKind = row.kind === "item" || row.kind === "section" || row.kind === "note" || row.kind === "subtotal" ? row.kind : "note";
  return {
    kind,
    number: row.number ? row.number.trim() : null,
    level: 0,
    description: normalizeSpaces(row.description),
    unit: row.unit ? row.unit.trim() : null,
    unitNormalized: null,
    quantity: kind === "item" ? row.quantity : null,
    sourceRef: first?.sourceRef ?? {},
    confidence,
    issues: [],
    sourceLineIndexes: [...row.sourceLineIndexes],
    wrapX: null,
    page: first?.sourceRef.page ?? null,
    lastLine: null,
    physical: Boolean(first?.physical),
    quantityText: null,
    ambiguousQuantity: false,
    unitPrice: kind === "item" && typeof row.unitPrice === "number" ? Math.round(row.unitPrice * 100) / 100 : null,
    vatRate: null,
  };
}

function unassignedDraft(line: RawLine, index: number): DraftRow {
  return {
    kind: "note",
    number: null,
    level: 0,
    description: normalizeSpaces(line.text),
    unit: null,
    unitNormalized: null,
    quantity: null,
    sourceRef: line.sourceRef,
    confidence: typeof line.ocrConfidence === "number" ? line.ocrConfidence : 1,
    issues: [],
    sourceLineIndexes: [index],
    wrapX: null,
    page: line.sourceRef.page ?? null,
    lastLine: null,
    physical: Boolean(line.physical),
    quantityText: null,
    ambiguousQuantity: false,
    unitPrice: null,
    vatRate: null,
  };
}

/**
 * Merges the AI chunks with the deterministic rows: accepted AI rows where they pass every check, deterministic
 * rows elsewhere (flagged text_mismatch when they replace a refused AI row), "unassigned" notes for lines covered
 * by nothing. Output in source order with levels and issues recomputed.
 */
export function mergeAiRows(params: { lines: readonly RawLine[]; deterministic: readonly DraftRow[]; chunks: readonly AiChunk[] }): { rows: DraftRow[]; report: ValidationReport } {
  const { lines, deterministic, chunks } = params;
  const report: ValidationReport = { acceptedRows: 0, rejectedChunks: 0, mismatchedRows: 0, unassignedLines: 0 };
  const covered = new Map<number, DraftRow>();
  const mismatchedLines = new Set<number>();
  const seenKeys = new Set<string>();
  const deterministicByLine = new Map<number, DraftRow>();
  for (const draft of deterministic) for (const index of draft.sourceLineIndexes) deterministicByLine.set(index, draft);
  // Client spec 21 Dec 2026 §2.3: the fill-in lines of a « Bordereau de soumission » (« P.u.e.t.l. », « Marque et
  // produit proposé … à joindre) ») belong to their position's zones, and « À reporter » / « Report » are carry-overs:
  // the rule-based reading decides them, the AI never turns them into text lines.
  const fillInLines = new Set<number>();
  for (const draft of deterministic) for (const index of draft.consumedLines ?? []) fillInLines.add(index);
  // Client report 24 Dec 2026 P1-02: a position closed by its quantity line is read by its shape; the AI never cuts it.
  const ruledLines = new Set<number>(fillInLines);
  for (const draft of deterministic) if (draft.quantityLineIndex !== undefined) for (const index of draft.sourceLineIndexes) ruledLines.add(index);

  for (const chunk of chunks) {
    if (!chunkIsOrdered(chunk.rows, lines.length)) {
      report.rejectedChunks += 1;
      continue;
    }
    for (const row of chunk.rows) {
      const key = row.sourceLineIndexes.join(",");
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      if (row.sourceLineIndexes.some((index) => covered.has(index))) continue;
      const sources = row.sourceLineIndexes.map((index) => deterministicByLine.get(index)).filter((source): source is DraftRow => Boolean(source));
      if (row.sourceLineIndexes.some((index) => ruledLines.has(index)) || sources.some((source) => source.subtotalKind)) continue;
      const check = checkAiRow(row, lines, { allowNegativePrice: sources.some((source) => source.option || (typeof source.unitPrice === "number" && source.unitPrice < 0)) });
      if (!check.ok) {
        report.mismatchedRows += 1;
        for (const index of row.sourceLineIndexes) mismatchedLines.add(index);
        continue;
      }
      const draft = aiDraft(row, lines, check.agreement);
      // Client report 18 Dec 2026 B3/B4: in a table whose columns were mapped, the rule-based reading decides the
      // structure (kind, number, unit, quantity, price, « PM » / « Inclus », option); the AI only tells which
      // wrapped lines belong together. It never merges two articles / titles the columns keep apart.
      const lineSet = new Set(row.sourceLineIndexes);
      const columnMapped = row.sourceLineIndexes.every((index) => lines[index]?.columns !== undefined);
      const inside = [...new Set(sources)].filter((source) => source.sourceLineIndexes.every((index) => lineSet.has(index)));
      if (columnMapped && inside.filter((source) => source.kind !== "note").length > 1) continue;
      const main = columnMapped ? inside.find((source) => source.sourceLineIndexes[0] === row.sourceLineIndexes[0]) : undefined;
      if (main) {
        draft.kind = main.kind;
        draft.number = main.number;
        draft.unit = main.unit;
        draft.quantity = main.quantity;
        draft.quantityText = main.quantityText;
        draft.ambiguousQuantity = main.ambiguousQuantity;
        draft.unitPrice = main.unitPrice;
        draft.vatRate = main.vatRate;
        if (main.memo) draft.memo = true;
        if (main.mention) draft.mention = main.mention;
        if (main.option) draft.option = true;
        if (inside.length === 1 && main.sourceLineIndexes.length === row.sourceLineIndexes.length) draft.description = main.description;
      }
      if (draft.kind === "item") {
        // v3 C11: prices the deterministic pass read on these lines are kept when the AI gave none.
        const priced = sources.find((source) => source.unitPrice !== null || source.vatRate !== null);
        if (priced) {
          if (draft.unitPrice === null) draft.unitPrice = priced.unitPrice;
          draft.vatRate = priced.vatRate;
        }
        // Client report 17 Dec 2026 B3: the deterministic « PM » (quantity 1 at 0 €) and option / variant flags stay.
        const memo = sources.find((source) => source.memo && source.kind === "item");
        if (memo) {
          draft.memo = true;
          if (draft.quantity === null) draft.quantity = memo.quantity ?? 1;
          if (draft.unitPrice === null) draft.unitPrice = 0;
        }
        // Client report 18 Dec 2026 B3: « PM » / « Inclus » stays a mention at 0 €.
        const mentioned = sources.find((source) => source.mention && source.kind === "item");
        if (mentioned && !draft.mention && !(typeof draft.unitPrice === "number" && draft.unitPrice !== 0)) {
          draft.mention = mentioned.mention;
          if (draft.quantity === null) draft.quantity = mentioned.quantity ?? 1;
          draft.unitPrice = 0;
        }
        if (sources.some((source) => source.option)) draft.option = true;
        // Client spec 21 Dec 2026 §2.3: the position keeps its fill-in fields (zones, proposed product, datasheet).
        const filled = sources.find((source) => source.kind === "item" && (source.zoneLines?.length || source.consumedLines?.length || source.proposedProduct || source.requiresDatasheet));
        if (filled) {
          draft.zoneLines = [...(filled.zoneLines ?? [])];
          draft.consumedLines = [...(filled.consumedLines ?? [])];
          if (filled.proposedProduct) draft.proposedProduct = filled.proposedProduct;
          if (filled.requiresDatasheet) draft.requiresDatasheet = true;
        }
      }
      for (const index of row.sourceLineIndexes) covered.set(index, draft);
      report.acceptedRows += 1;
    }
  }

  const output: Array<{ first: number; row: DraftRow; extraIssues: TenderIssueCode[] }> = [];
  const emitted = new Set<DraftRow>();
  const usedLines = new Set<number>();
  for (const [index, row] of covered) {
    if (emitted.has(row)) continue;
    emitted.add(row);
    output.push({ first: Math.min(...row.sourceLineIndexes), row, extraIssues: [] });
    void index;
  }
  for (const index of covered.keys()) usedLines.add(index);
  for (const index of fillInLines) usedLines.add(index);

  for (const draft of deterministic) {
    if (draft.sourceLineIndexes.some((index) => covered.has(index))) continue;
    const flagged = draft.sourceLineIndexes.some((index) => mismatchedLines.has(index));
    output.push({ first: draft.sourceLineIndexes[0], row: { ...draft, sourceLineIndexes: [...draft.sourceLineIndexes], issues: [...draft.issues] }, extraIssues: flagged ? ["text_mismatch"] : [] });
    for (const index of draft.sourceLineIndexes) usedLines.add(index);
  }

  lines.forEach((line, index) => {
    if (usedLines.has(index) || !normalizeSpaces(line.text)) return;
    // Fill-in dots and « Suivi pos. 8.2 » reminders are not text (classifyLines leaves them out).
    if (isDottedField(line.text) || FOLLOW_UP_PATTERN.test(normalizeSpaces(line.text))) return;
    report.unassignedLines += 1;
    output.push({ first: index, row: unassignedDraft(line, index), extraIssues: ["unassigned"] });
  });

  output.sort((a, b) => a.first - b.first);
  const rows = output.map((entry) => entry.row);
  // Client report 17 Dec 2026 B3/B4: lot titles numbered from their title (the AI often gives no number), levels,
  // then the options again (an article under « OPTIONS ET VARIANTES » is out of the total, positive or negative).
  normalizeLotTitles(rows);
  assignLevelsAndIssues(rows);
  markOptions(rows);
  output.forEach((entry) => {
    for (const issue of entry.extraIssues) if (!entry.row.issues.includes(issue)) entry.row.issues.push(issue);
  });
  return { rows, report };
}
