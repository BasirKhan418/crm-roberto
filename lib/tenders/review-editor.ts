/**
 * M04/F2: pure, client-safe operations of the tender review editor. The editor keeps the WHOLE ordered row list in
 * local state, sends it with PATCH /api/tenders/[id]/rows (M04/B5) and lets the server recompute levels, parents,
 * issues and stats.
 *
 * M04-D30: the editor never deletes a source row. "Remove" deletes a row added in this editing session and hides
 * any other row (hidden rows stay restorable and never reach the quote); a merge hides the absorbed row unless it
 * was added in this session. The server accepts hiding for every row, so no extraction snapshot is needed here.
 */
import type { TenderRowKind } from "@/lib/tenders/constants";
import { lotNumberOf, splitNumbering } from "@/lib/tenders/numbering";
import { USER_DELETED } from "@/lib/tenders/zones";

export type EditorRow = {
  rowId: string;
  kind: TenderRowKind;
  number: string | null;
  level: number;
  parentRowId: string | null;
  description: string;
  unit: string | null;
  quantity: number | null;
  /** Integer cents (M04-D20). */
  unitPriceExcludingTax: number | null;
  vatRate: number | null;
  sourceRef: { page?: number | null; sheet?: string | null; cell?: string | null; line?: number | null; bbox?: number[]; boxes?: number[][]; quantityPage?: number | null };
  confidence: number;
  issues: string[];
  editedByUser: boolean;
  hidden: boolean;
  /** v3 I14: why the extraction hid the row (document header / totals / conditions). */
  hiddenReason?: string | null;
  /** v3 I24: the row's alerts were checked by a person. */
  verified?: boolean;
  /** Client report B3: option / variant « non comprise dans le total »: a text line of the quote, out of the total. */
  option?: boolean;
  /** Client report 18 Dec 2026 B3: « PM » / « Inclus » printed instead of a price (a valid article at 0 €). */
  mention?: "pm" | "included" | null;
  /** Client spec 21 Dec 2026 §2.4: « Variante » (an option), « Marque et produit proposé », special line. */
  variant?: boolean;
  proposedProduct?: string | null;
  requiresDatasheet?: boolean;
  subtotalKind?: string | null;
  addedByUser?: boolean;
};

/** The mention an article shows: « PM » / « Inclus » while it has no price of its own. */
export function rowMention(row: Pick<EditorRow, "kind" | "mention" | "unitPriceExcludingTax">): "pm" | "included" | null {
  if (row.kind !== "item" || !row.mention) return null;
  return typeof row.unitPriceExcludingTax === "number" && row.unitPriceExcludingTax !== 0 ? null : row.mention;
}

/** Body row of PATCH /api/tenders/[id]/rows. Non-item rows never carry quantity or prices. */
export type RowEditPayload = {
  rowId: string;
  kind: TenderRowKind;
  number: string | null;
  description: string;
  unit: string | null;
  quantity: number | null;
  unitPriceExcludingTax: number | null;
  vatRate: number | null;
  hidden: boolean;
  /** Sent for hidden rows only: taken out of the offer by the user (client report 24 Dec 2026 §3). */
  deleted?: boolean;
  verified: boolean;
  option: boolean;
  /** Sent only for rows that carry a mention field (null removes it). */
  mention?: "pm" | "included" | null;
  /** Client spec 21 Dec 2026 §2.4 (sent only when the row carries the field). */
  variant?: boolean;
  proposedProduct?: string | null;
};

/** Client report 24 Dec 2026 §3: a row the user took out of the offer: struck in red, restorable, never counted. */
export function isDeletedRow(row: Pick<EditorRow, "hidden" | "hiddenReason">): boolean {
  return row.hidden && row.hiddenReason === USER_DELETED;
}

/** The rows of a lot: its title and everything under it, up to the next title of the same or a higher level. */
export function lotRowIds(rows: readonly EditorRow[], sectionRowId: string): string[] {
  const start = rows.findIndex((row) => row.rowId === sectionRowId && row.kind === "section");
  if (start < 0) return [];
  const ids = [sectionRowId];
  for (let index = start + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.kind === "section" && row.level <= rows[start].level) break;
    ids.push(row.rowId);
  }
  return ids;
}

/** Takes the rows out of the offer. Rows the import already left out keep their own reason. */
export function deleteRows(rows: readonly EditorRow[], rowIds: ReadonlySet<string>): EditorRow[] {
  return rows.map((row) => (rowIds.has(row.rowId) && !row.hidden ? { ...row, hidden: true, hiddenReason: USER_DELETED } : row));
}

/** Puts them back with the quantity and the price they had. */
export function restoreRows(rows: readonly EditorRow[], rowIds: ReadonlySet<string>): EditorRow[] {
  return rows.map((row) => (rowIds.has(row.rowId) && isDeletedRow(row) ? { ...row, hidden: false, hiddenReason: null } : row));
}

/** Positions taken out of the offer (articles only: « 3 positions supprimées »). */
export function deletedItemCount(rows: readonly EditorRow[]): number {
  return rows.filter((row) => row.kind === "item" && isDeletedRow(row)).length;
}

export function toRowEdits(rows: readonly EditorRow[]): RowEditPayload[] {
  return rows.map((row) => {
    const item = row.kind === "item";
    return {
      rowId: row.rowId,
      kind: row.kind,
      number: row.number?.trim() ? row.number.trim() : null,
      description: row.description,
      unit: row.unit?.trim() ? row.unit.trim() : null,
      quantity: item ? row.quantity : null,
      unitPriceExcludingTax: item ? row.unitPriceExcludingTax : null,
      vatRate: item ? row.vatRate : null,
      hidden: row.hidden,
      ...(row.hidden ? { deleted: isDeletedRow(row) } : {}),
      verified: Boolean(row.verified),
      option: item && Boolean(row.option),
      ...(row.mention !== undefined ? { mention: rowMention(row) } : {}),
      ...(item && row.variant !== undefined ? { variant: Boolean(row.variant) } : {}),
      ...(item && row.proposedProduct !== undefined ? { proposedProduct: row.proposedProduct?.trim() || null } : {}),
    };
  });
}

/** rowIds of the visible items that cannot become quote lines (same rule as the server's itemsMissingQuantity). */
export function missingQuantityRowIds(rows: readonly EditorRow[]): string[] {
  // Client report 18 Dec 2026 B3: a « PM » / « Inclus » article needs no quantity.
  return rows.filter((row) => !row.hidden && row.kind === "item" && !row.option && !rowMention(row) && !(typeof row.quantity === "number" && row.quantity > 0)).map((row) => row.rowId);
}

export type EditorCounts = { items: number; sections: number; issues: number; hidden: number; deleted: number };

export function editorCounts(rows: readonly EditorRow[]): EditorCounts {
  const counts: EditorCounts = { items: 0, sections: 0, issues: 0, hidden: 0, deleted: deletedItemCount(rows) };
  for (const row of rows) {
    if (row.hidden) {
      if (!isDeletedRow(row)) counts.hidden += 1;
      continue;
    }
    if (row.kind === "item") counts.items += 1;
    if (row.kind === "section") counts.sections += 1;
    if (row.issues.length > 0 && !row.verified) counts.issues += 1;
  }
  return counts;
}

/** v3 I24: visible rows with alerts nobody checked (same rule as the server's rowsToCheck). */
export function uncheckedRowIds(rows: readonly EditorRow[]): string[] {
  const missing = new Set(missingQuantityRowIds(rows));
  // Client report I9: an article without a quantity is never « checked ».
  return rows.filter((row) => !row.hidden && ((row.issues.length > 0 && !row.verified) || missing.has(row.rowId))).map((row) => row.rowId);
}

/** Client report I9: the « Vérifié » badge only for a row that is complete (an article needs its quantity). */
export function isVerifiedComplete(row: EditorRow): boolean {
  return Boolean(row.verified) && !(row.kind === "item" && !row.option && !rowMention(row) && !(typeof row.quantity === "number" && row.quantity > 0));
}

/** v3 I15: total excl. VAT of an article in cents (quantity × unit price), null when either is missing. */
export function rowTotalCents(row: Pick<EditorRow, "kind" | "quantity" | "unitPriceExcludingTax" | "hidden">): number | null {
  if (row.kind !== "item" || row.hidden) return null;
  if (typeof row.quantity !== "number" || typeof row.unitPriceExcludingTax !== "number") return null;
  return Math.round(row.quantity * row.unitPriceExcludingTax);
}

/** v3 I15: imported total excl. VAT (cents) and the number of visible articles without a price. */
export function importedTotals(rows: readonly EditorRow[]): { totalCents: number; unpriced: number; withoutVat: number; optionsCents: number; options: number } {
  let totalCents = 0;
  let unpriced = 0;
  let withoutVat = 0;
  let optionsCents = 0;
  let options = 0;
  for (const row of rows) {
    if (row.hidden || row.kind !== "item") continue;
    const total = rowTotalCents(row);
    if (row.option) {
      // Client report B3: options and variants are never counted in the offer's total.
      options += 1;
      // A variant often has a price and no quantity (« moins-value : -12,00 € »): it counts once.
      optionsCents += total ?? (typeof row.unitPriceExcludingTax === "number" ? row.unitPriceExcludingTax : 0);
      continue;
    }
    // Client report 18 Dec 2026 B3: a « PM » / « Inclus » article is priced (0 €), with or without a quantity.
    if (total === null) unpriced += rowMention(row) ? 0 : 1;
    else totalCents += total;
    if (row.vatRate === null || row.vatRate === undefined) withoutVat += 1;
  }
  return { totalCents, unpriced, withoutVat, optionsCents, options };
}

/**
 * v3 I15: display numbers "1.1, 1.2…" for the visible rows that have none, from the open section's number
 * (or the section's position). Rows that carry a number keep it. Pure: the stored rows are not changed.
 */
export function autoNumbers(rows: readonly (Pick<EditorRow, "rowId" | "kind" | "number" | "hidden"> & { description?: string; hiddenReason?: string | null })[]): Map<string, string> {
  const numbers = new Map<string, string>();
  // Browser re-test 22 Dec: a special line added between 8.5 and 8.6 was numbered « 8.6 » too. An invented number
  // never repeats one the document already gives; such a line simply stays without number.
  const taken = new Set(rows.filter((row) => !row.hidden && row.number).map((row) => (row.number ?? "").trim().replace(/[.\s]+$/, "")));
  let sectionNumber: string | null = null;
  let sectionCount = 0;
  let itemCount = 0;
  for (const row of rows) {
    // A deleted row keeps its number, so the ones after it do not move (client report 24 Dec 2026 §3).
    if (row.hidden && row.hiddenReason !== USER_DELETED) continue;
    if (row.kind === "section") {
      sectionCount += 1;
      itemCount = 0;
      // Client report 17 Dec 2026 B3/B4: a lot gives its own number (« LOT 03 » / « LOT 03 — FAÇADES » → "03"),
      // never its position among the sections.
      const titleLot = !row.number && row.description ? splitNumbering(row.description) : null;
      const lot = lotNumberOf(row.number) ?? (titleLot && /^LOT/i.test(titleLot.number) ? lotNumberOf(titleLot.number) : null);
      sectionNumber = lot ?? ((row.number ?? "").replace(/[.\s]+$/, "") || String(sectionCount));
      if (!row.number) numbers.set(row.rowId, sectionNumber);
      continue;
    }
    if (row.kind !== "item") continue;
    itemCount += 1;
    const auto = sectionNumber ? `${sectionNumber}.${itemCount}` : String(itemCount);
    if (!row.number && !taken.has(auto)) numbers.set(row.rowId, auto);
  }
  return numbers;
}

export function updateRow(rows: readonly EditorRow[], rowId: string, patch: Partial<Omit<EditorRow, "rowId">>): EditorRow[] {
  return rows.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row));
}

/** Changing the kind of a row: only items keep a quantity and prices. */
export function setRowKind(rows: readonly EditorRow[], rowId: string, kind: TenderRowKind): EditorRow[] {
  return rows.map((row) => {
    if (row.rowId !== rowId || row.kind === kind) return row;
    return kind === "item" ? { ...row, kind } : { ...row, kind, quantity: null, unitPriceExcludingTax: null, vatRate: null, ...(row.mention !== undefined ? { mention: null } : {}) };
  });
}

/**
 * Where to split a description: at the caret when both parts keep text, otherwise at the whitespace closest to the
 * middle. null when the text cannot be split (a single word).
 */
export function splitPoint(description: string, caret?: number | null): number | null {
  const valid = (at: number) => at > 0 && at < description.length && description.slice(0, at).trim() !== "" && description.slice(at).trim() !== "";
  if (typeof caret === "number" && valid(caret)) return caret;
  const middle = description.length / 2;
  let best: number | null = null;
  for (let index = 0; index < description.length; index += 1) {
    if (/\s/.test(description[index]) && valid(index) && (best === null || Math.abs(index - middle) < Math.abs(best - middle))) best = index;
  }
  return best;
}

/**
 * Splits a row in two at `at`: the first part keeps the row (number, unit, quantity, prices); the second part is a
 * new note row placed right after it (the server gives it the origin's source location). null when not splittable.
 */
export function splitRow(rows: readonly EditorRow[], rowId: string, at: number, newRowId: string): EditorRow[] | null {
  const index = rows.findIndex((row) => row.rowId === rowId);
  if (index < 0) return null;
  const origin = rows[index];
  const first = origin.description.slice(0, at).trim();
  const second = origin.description.slice(at).trim();
  if (!first || !second) return null;
  const created: EditorRow = {
    rowId: newRowId,
    kind: "note",
    number: null,
    level: origin.level,
    parentRowId: origin.parentRowId,
    description: second,
    unit: null,
    quantity: null,
    unitPriceExcludingTax: null,
    vatRate: null,
    sourceRef: { ...origin.sourceRef },
    confidence: 1,
    issues: [],
    editedByUser: true,
    hidden: false,
  };
  const next = [...rows];
  next.splice(index, 1, { ...origin, description: first }, created);
  return next;
}

/** Index of the next visible row after `index`, or -1. */
function nextVisibleIndex(rows: readonly EditorRow[], index: number): number {
  for (let position = index + 1; position < rows.length; position += 1) {
    if (!rows[position].hidden) return position;
  }
  return -1;
}

export function canMergeWithNext(rows: readonly EditorRow[], rowId: string): boolean {
  const index = rows.findIndex((row) => row.rowId === rowId);
  return index >= 0 && !rows[index].hidden && nextVisibleIndex(rows, index) >= 0;
}

/**
 * Merges a row with the next visible row: the first keeps its rowId with both descriptions joined by a space; when
 * it has no quantity yet and the next row is an item, it takes the item's kind, unit, quantity and prices. The
 * absorbed row is removed if it was added in this session (`sessionRowIds`), otherwise hidden (M04-D30).
 */
export function mergeWithNext(rows: readonly EditorRow[], rowId: string, sessionRowIds: ReadonlySet<string>): EditorRow[] | null {
  const index = rows.findIndex((row) => row.rowId === rowId);
  if (index < 0 || rows[index].hidden) return null;
  const nextIndex = nextVisibleIndex(rows, index);
  if (nextIndex < 0) return null;
  const first = rows[index];
  const absorbed = rows[nextIndex];
  const takeItem = absorbed.kind === "item" && !(typeof first.quantity === "number" && first.quantity > 0);
  const merged: EditorRow = {
    ...first,
    description: `${first.description.trim()} ${absorbed.description.trim()}`.trim(),
    number: first.number ?? absorbed.number,
    ...(takeItem
      ? {
          kind: "item" as const,
          unit: first.unit ?? absorbed.unit,
          quantity: absorbed.quantity,
          unitPriceExcludingTax: first.unitPriceExcludingTax ?? absorbed.unitPriceExcludingTax,
          vatRate: first.vatRate ?? absorbed.vatRate,
          ...(absorbed.mention ? { mention: absorbed.mention } : {}),
        }
      : {}),
  };
  const next = rows.map((row, position) => (position === index ? merged : position === nextIndex ? { ...row, hidden: true } : row));
  return sessionRowIds.has(absorbed.rowId) ? next.filter((_, position) => position !== nextIndex) : next;
}

/** Removes a row added in this session, hides any other row (M04-D30). */
export function removeRow(rows: readonly EditorRow[], rowId: string, sessionRowIds: ReadonlySet<string>): EditorRow[] {
  if (sessionRowIds.has(rowId)) return rows.filter((row) => row.rowId !== rowId);
  return deleteRows(rows, new Set([rowId]));
}

/** Moves the row at `from` to position `to` (both clamped). */
export function moveRowTo(rows: readonly EditorRow[], from: number, to: number): EditorRow[] {
  if (from < 0 || from >= rows.length) return [...rows];
  const target = Math.max(0, Math.min(rows.length - 1, to));
  if (target === from) return [...rows];
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
}

/** Moves a row one step up (-1) or down (+1). */
export function moveRow(rows: readonly EditorRow[], rowId: string, delta: -1 | 1): EditorRow[] {
  const index = rows.findIndex((row) => row.rowId === rowId);
  return index < 0 ? [...rows] : moveRowTo(rows, index, index + delta);
}

/**
 * After a successful save: keep what the user typed meanwhile, take the server-computed fields (level, parent,
 * issues, confidence, editedByUser) of the rows the server returned.
 */
export function mergeServerRows(local: readonly EditorRow[], server: readonly EditorRow[]): EditorRow[] {
  const computed = new Map(server.map((row) => [row.rowId, row]));
  return local.map((row) => {
    const saved = computed.get(row.rowId);
    return saved
      ? { ...row, level: saved.level, parentRowId: saved.parentRowId, issues: saved.issues, confidence: saved.confidence, editedByUser: saved.editedByUser, hiddenReason: saved.hidden === row.hidden ? (saved.hiddenReason ?? null) : (row.hiddenReason ?? null) }
      : row;
  });
}

// ── number inputs (FR or EN typing) ──────────────────────────────────────────

/** "12,5" / "12.5" / "1 234,567" → number, with at most `decimals` decimals; "" → null; anything else → undefined (invalid). */
export function parseDecimalInput(text: string, decimals: number): number | null | undefined {
  const compact = text.replace(/[\s  ]/g, "").replace(",", ".");
  if (compact === "") return null;
  if (!/^\d+(\.\d+)?$/.test(compact)) return undefined;
  const [, fraction = ""] = compact.split(".");
  if (fraction.length > decimals) return undefined;
  return Number(compact);
}

export function parseQuantityInput(text: string): number | null | undefined {
  return parseDecimalInput(text, 3);
}

/** Euros typed by the user → integer cents (at most 2 decimals). */
export function parseEuroInputToCents(text: string): number | null | undefined {
  const euros = parseDecimalInput(text, 2);
  return euros === null || euros === undefined ? euros : Math.round(euros * 100);
}

export function parseVatInput(text: string): number | null | undefined {
  const value = parseDecimalInput(text, 2);
  return value === null || value === undefined ? value : value > 100 ? undefined : value;
}

export function formatDecimalInput(value: number | null | undefined, locale: "en" | "fr", decimals: number): string {
  if (value === null || value === undefined) return "";
  const text = Number(value.toFixed(decimals)).toString();
  return locale === "fr" ? text.replace(".", ",") : text;
}

export function formatCentsInput(cents: number | null | undefined, locale: "en" | "fr"): string {
  if (cents === null || cents === undefined) return "";
  const text = (cents / 100).toFixed(2);
  return locale === "fr" ? text.replace(".", ",") : text;
}

// ── undo / redo ──────────────────────────────────────────────────────────────

export type History = { past: EditorRow[][]; present: EditorRow[]; future: EditorRow[][]; lastGroup: string | null };

export const HISTORY_LIMIT = 100;

export function createHistory(rows: EditorRow[]): History {
  return { past: [], present: rows, future: [], lastGroup: null };
}

/**
 * New state. Consecutive changes with the same `group` (typing in one field of one row) replace the last step
 * instead of adding one, so one undo reverts the whole word, not one letter.
 */
export function pushHistory(history: History, next: EditorRow[], group: string | null = null): History {
  if (next === history.present) return history;
  if (group !== null && group === history.lastGroup) return { ...history, present: next, future: [] };
  const past = [...history.past, history.present].slice(-HISTORY_LIMIT);
  return { past, present: next, future: [], lastGroup: group };
}

export function undo(history: History): History {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future], lastGroup: null };
}

export function redo(history: History): History {
  if (history.future.length === 0) return history;
  const [next, ...future] = history.future;
  return { past: [...history.past, history.present], present: next, future, lastGroup: null };
}

/** Maps a 400 field path "rows.12.quantity" to the rowId at that index of the sent list. */
export function rowIdOfFieldPath(sent: readonly { rowId: string }[], field: string): string | null {
  const match = /^rows\.(\d+)\./.exec(field);
  return match ? (sent[Number(match[1])]?.rowId ?? null) : null;
}
