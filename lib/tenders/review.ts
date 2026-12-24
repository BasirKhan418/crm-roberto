/**
 * M04/B5: review of an extracted tender (pure, client-safe types). The client sends the WHOLE ordered row list
 * (PATCH /api/tenders/[id]/rows); the server checks the operations, then recomputes level, parentRowId, issues
 * and stats itself (never trusted from the client).
 *
 * Operations expressed by the list: edit (text, number, unit, quantity, kind, unit price, VAT), reorder, split
 * (a new rowId placed after its origin: it inherits the origin's sourceRef), merge (the first row keeps its
 * rowId with the joined description; a merged SOURCE row is sent back with hidden: true), delete (only rows the
 * user created, or source rows extracted as note / subtotal), hide / restore (hidden flag).
 * Source rows (those of the immutable extraction snapshot `rowsOriginal`) are never lost, so the original
 * structure can always be restored (POST /api/tenders/[id]/reset-row).
 *
 * Issues: structural codes (numbering_gap, unit_unknown, qty_unparsed of an item without quantity) are
 * recomputed on every save; extraction-only codes (text_mismatch, low_ocr_confidence, unassigned, an ambiguous
 * qty_unparsed) stay until a person edits the row's content (M04-D21).
 */
import type { TenderRowRecord } from "@/db/repository/tender";
import { assignLevelsAndIssues, type DraftRow } from "@/lib/tenders/classify";
import type { TenderIssueCode, TenderRowKind } from "@/lib/tenders/constants";
import { MAX_TENDER_ROWS } from "@/lib/tenders/constants";
import { normalizeUnit } from "@/lib/tenders/units";
import { USER_DELETED } from "@/lib/tenders/zones";

/** Issue codes that only the extraction can detect: kept until the row's content is edited. */
export const EXTRACTION_ONLY_ISSUES: ReadonlySet<string> = new Set<TenderIssueCode>(["text_mismatch", "low_ocr_confidence", "unassigned", "qty_unparsed"]);

/** Snapshot kinds whose source rows may be deleted (the rest are hidden instead). */
const DELETABLE_SOURCE_KINDS: ReadonlySet<string> = new Set<TenderRowKind>(["note", "subtotal"]);

export type TenderRowEdit = {
  rowId: string;
  kind: TenderRowKind;
  number?: string | null;
  description: string;
  unit?: string | null;
  quantity?: number | null;
  unitPriceExcludingTax?: number | null;
  vatRate?: number | null;
  hidden?: boolean;
  /** Client report 24 Dec 2026 §3: hidden because the user took it out of the offer; omitted = unchanged. */
  deleted?: boolean;
  /** v3 I24: the row's alerts were checked by a person. */
  verified?: boolean;
  /** Client report B3: option / variant, out of the total. */
  option?: boolean;
  /** Client report 18 Dec 2026 B3: « PM » / « Inclus » instead of a price; omitted = unchanged, null = removed. */
  mention?: "pm" | "included" | null;
  /** Client spec 21 Dec 2026 §2.4: an option printed « Variante » (always an option: out of the total). */
  variant?: boolean;
  /** §2.3 / §2.4: « Marque et produit proposé »; omitted = unchanged, null = removed. */
  proposedProduct?: string | null;
};

export type RowEditFailureCode = "duplicateRowId" | "sourceRowDeleted" | "rowIdReserved" | "tooManyRows";

export type RowEditSummary = { rowCount: number; edited: number; added: number; removed: number; hidden: number };

export type RowEditResult =
  | { ok: true; rows: TenderRowRecord[]; summary: RowEditSummary }
  | { ok: false; code: RowEditFailureCode; rowIds: string[] };

const nullable = <T>(value: T | null | undefined): T | null => (value === undefined ? null : value);

function contentChanged(before: TenderRowRecord, after: TenderRowEdit): boolean {
  return (
    before.kind !== after.kind ||
    (before.number ?? null) !== nullable(after.number) ||
    before.description !== after.description ||
    (before.unit ?? null) !== nullable(after.unit) ||
    (before.quantity ?? null) !== (after.kind === "item" ? nullable(after.quantity) : null)
  );
}

function pricingChanged(before: TenderRowRecord, after: TenderRowEdit): boolean {
  const item = after.kind === "item";
  return (
    (before.unitPriceExcludingTax ?? null) !== (item ? nullable(after.unitPriceExcludingTax) : null) ||
    (before.vatRate ?? null) !== (item ? nullable(after.vatRate) : null)
  );
}

/** Applies an edit to a stored row (or builds a new row). Non-item rows never carry quantity or prices. */
function editedRow(base: TenderRowRecord, edit: TenderRowEdit, isNew: boolean): { row: TenderRowRecord; changed: boolean } {
  const item = edit.kind === "item";
  const content = isNew || contentChanged(base, edit);
  const verified = edit.verified === undefined ? Boolean(base.verified) : Boolean(edit.verified);
  const variant = item && (edit.variant === undefined ? Boolean(base.variant) : Boolean(edit.variant));
  const option = item && (variant || (edit.option === undefined ? Boolean(base.option) : Boolean(edit.option)));
  const proposedProduct = item ? (edit.proposedProduct === undefined ? (base.proposedProduct ?? null) : edit.proposedProduct?.trim() || null) : null;
  // Client report 18 Dec 2026 B3: « PM » / « Inclus » stays on the article until a price is typed on it.
  const price = item ? nullable(edit.unitPriceExcludingTax) : null;
  const requestedMention = edit.mention === undefined ? (base.mention ?? null) : edit.mention;
  const mention = item && requestedMention && !(typeof price === "number" && price !== 0) ? requestedMention : null;
  const changed =
    content ||
    pricingChanged(base, edit) ||
    Boolean(base.hidden) !== Boolean(edit.hidden) ||
    (edit.deleted !== undefined && (base.hiddenReason === USER_DELETED) !== edit.deleted) ||
    Boolean(base.verified) !== verified ||
    Boolean(base.option) !== option ||
    Boolean(base.variant) !== variant ||
    (base.proposedProduct ?? null) !== proposedProduct ||
    (base.mention ?? null) !== mention;
  const { mention: _previousMention, ...rest } = base;
  void _previousMention;
  const row: TenderRowRecord = {
    ...rest,
    rowId: edit.rowId,
    kind: edit.kind,
    number: nullable(edit.number),
    description: edit.description,
    unit: nullable(edit.unit),
    unitNormalized: normalizeUnit(nullable(edit.unit)),
    quantity: item ? nullable(edit.quantity) : null,
    unitPriceExcludingTax: item ? nullable(edit.unitPriceExcludingTax) : null,
    vatRate: item ? nullable(edit.vatRate) : null,
    hidden: Boolean(edit.hidden),
    // v3 I14: the extraction's reason stays while the row is hidden; a restored row has none.
    // Client report 24 Dec 2026 §3: « Supprimer » and « Masquer » are told apart by the reason.
    hiddenReason: !edit.hidden ? null : edit.deleted ? USER_DELETED : edit.deleted === false && base.hiddenReason === USER_DELETED ? null : (base.hiddenReason ?? null),
    verified,
    option,
    variant,
    proposedProduct,
    ...(mention ? { mention } : {}),
    editedByUser: base.editedByUser || changed,
  };
  if (content) {
    // A person checked this row: the extraction doubts no longer apply (structural issues are recomputed).
    row.confidence = 1;
    row.issues = row.issues.filter((code) => !EXTRACTION_ONLY_ISSUES.has(code));
  }
  return { row, changed };
}

function emptySourceRef(): TenderRowRecord["sourceRef"] {
  return { page: null, sheet: null, cell: null, line: null };
}

/**
 * Validates the submitted ordered list against the stored rows and the extraction snapshot, and returns the
 * new rows (not yet recomputed: call `recomputeTenderRows`).
 */
export function applyRowEdits(params: {
  current: readonly TenderRowRecord[];
  snapshot: readonly TenderRowRecord[];
  edits: readonly TenderRowEdit[];
}): RowEditResult {
  if (params.edits.length > MAX_TENDER_ROWS) return { ok: false, code: "tooManyRows", rowIds: [] };
  const current = new Map(params.current.map((row) => [row.rowId, row]));
  const snapshot = new Map(params.snapshot.map((row) => [row.rowId, row]));

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const edit of params.edits) {
    if (seen.has(edit.rowId)) duplicates.add(edit.rowId);
    seen.add(edit.rowId);
  }
  if (duplicates.size > 0) return { ok: false, code: "duplicateRowId", rowIds: [...duplicates] };

  const reserved = params.edits.filter((edit) => !current.has(edit.rowId) && snapshot.has(edit.rowId)).map((edit) => edit.rowId);
  if (reserved.length > 0) return { ok: false, code: "rowIdReserved", rowIds: reserved };

  const removed = params.current.filter((row) => !seen.has(row.rowId));
  const forbidden = removed.filter((row) => {
    const source = snapshot.get(row.rowId);
    return source !== undefined && !DELETABLE_SOURCE_KINDS.has(source.kind);
  });
  if (forbidden.length > 0) return { ok: false, code: "sourceRowDeleted", rowIds: forbidden.map((row) => row.rowId) };

  const summary: RowEditSummary = { rowCount: params.edits.length, edited: 0, added: 0, removed: removed.length, hidden: 0 };
  const rows: TenderRowRecord[] = [];
  let previousExisting: TenderRowRecord | null = null;
  params.edits.forEach((edit, index) => {
    const stored = current.get(edit.rowId);
    if (stored) {
      const { row, changed } = editedRow(stored, edit, false);
      if (changed) summary.edited += 1;
      row.order = index;
      rows.push(row);
      previousExisting = stored;
    } else {
      // New row (split or added): placed after its origin, it inherits the origin's source location.
      const origin: TenderRowRecord | null = previousExisting ?? params.current.find((row) => seen.has(row.rowId)) ?? null;
      const base: TenderRowRecord = {
        rowId: edit.rowId,
        order: index,
        originalOrder: origin?.originalOrder ?? index,
        kind: edit.kind,
        number: null,
        level: 0,
        parentRowId: null,
        description: edit.description,
        unit: null,
        unitNormalized: null,
        quantity: null,
        unitPriceExcludingTax: null,
        vatRate: null,
        sourceRef: origin ? { ...origin.sourceRef } : emptySourceRef(),
        confidence: 1,
        issues: [],
        editedByUser: true,
        hidden: false,
        // Client spec 21 Dec 2026 §2.4: a special line (Option / Variante / PM) not in the original document.
        addedByUser: true,
      };
      const { row } = editedRow(base, edit, true);
      row.order = index;
      summary.added += 1;
      rows.push(row);
    }
    if (edit.hidden) summary.hidden += 1;
  });
  return { ok: true, rows, summary };
}

/**
 * Levels (numbering depth; an unnumbered row sits one level below the open section), parents (innermost open
 * section) and structural issues of the VISIBLE rows, in list order. Hidden rows keep their stored values and
 * have no parent. Extraction-only issues already on a row are kept. Returns new row objects.
 */
export function recomputeTenderRows(rows: readonly TenderRowRecord[]): TenderRowRecord[] {
  // Client report 24 Dec 2026 §3: a line taken out of the offer keeps its number and place (no false « numbering gap »).
  const visible = rows.filter((row) => !row.hidden || row.hiddenReason === USER_DELETED);
  const drafts: DraftRow[] = visible.map((row) => ({
    kind: row.kind,
    number: row.number,
    level: 0,
    description: row.description,
    unit: row.unit,
    unitNormalized: null,
    quantity: row.kind === "item" ? row.quantity : null,
    sourceRef: {},
    confidence: 1,
    issues: [],
    sourceLineIndexes: [],
    wrapX: null,
    page: null,
    lastLine: null,
    physical: false,
    quantityText: null,
    ambiguousQuantity: false,
    unitPrice: null,
    vatRate: null,
    // Client report 18 Dec 2026 B3: a « PM » / « Inclus » article is never flagged for its unit or quantity.
    ...(row.kind === "item" && row.mention ? { mention: row.mention } : {}),
  }));
  assignLevelsAndIssues(drafts);

  const computed = new Map<string, { level: number; parentRowId: string | null; issues: string[] }>();
  const open: Array<{ level: number; rowId: string }> = [];
  visible.forEach((row, index) => {
    const draft = drafts[index];
    while (open.length > 0 && open[open.length - 1].level >= draft.level) open.pop();
    const parentRowId = open.length > 0 ? open[open.length - 1].rowId : null;
    if (draft.kind === "section") open.push({ level: draft.level, rowId: row.rowId });
    const kept = row.issues.filter((code) => EXTRACTION_ONLY_ISSUES.has(code));
    computed.set(row.rowId, { level: draft.level, parentRowId, issues: [...new Set<string>([...draft.issues, ...kept])] });
  });

  return rows.map((row, index) => {
    const next = computed.get(row.rowId);
    if (!next) return { ...row, order: index, parentRowId: null };
    return { ...row, order: index, level: next.level, parentRowId: next.parentRowId, issues: next.issues };
  });
}

/**
 * Restores one row from the extraction snapshot (text, number, unit, quantity, kind, source location, extraction
 * confidence and issues; prices cleared, visible again). A row that is no longer in the list (a deleted note or
 * subtotal) is re-inserted before the first source row that came after it in the original document.
 * Returns null when the row is not a source row.
 */
export function resetRowFromSnapshot(params: {
  current: readonly TenderRowRecord[];
  snapshot: readonly TenderRowRecord[];
  rowId: string;
}): TenderRowRecord[] | null {
  const source = params.snapshot.find((row) => row.rowId === params.rowId);
  if (!source) return null;
  const restored: TenderRowRecord = {
    ...source,
    sourceRef: { ...source.sourceRef },
    issues: [...source.issues],
    unitPriceExcludingTax: null,
    vatRate: null,
    editedByUser: false,
    hidden: false,
  };
  const index = params.current.findIndex((row) => row.rowId === params.rowId);
  if (index >= 0) {
    return params.current.map((row, position) => (position === index ? { ...restored, order: row.order } : row));
  }
  const sourceIds = new Set(params.snapshot.map((row) => row.rowId));
  const insertAt = params.current.findIndex((row) => sourceIds.has(row.rowId) && row.originalOrder > source.originalOrder);
  const next = [...params.current];
  next.splice(insertAt < 0 ? next.length : insertAt, 0, restored);
  return next;
}

/** An article that cannot become a quote line yet (quantity missing or 0); an option becomes a text line. */
export function lacksQuantity(row: Pick<TenderRowRecord, "hidden" | "kind" | "quantity" | "option" | "mention">): boolean {
  // Client report 18 Dec 2026 B3: a « PM » / « Inclus » article needs no quantity (the quote line takes 1).
  return !row.hidden && row.kind === "item" && !row.option && !row.mention && !(typeof row.quantity === "number" && row.quantity > 0);
}

/**
 * v3 I24: rowIds of the visible rows whose alerts nobody has checked yet (they block "Créer le devis").
 * Client report I9: an article without a quantity is never « checked », whatever its badge says.
 */
export function rowsToCheck(rows: readonly TenderRowRecord[]): string[] {
  return rows.filter((row) => !row.hidden && (((row.issues?.length ?? 0) > 0 && !row.verified) || lacksQuantity(row))).map((row) => row.rowId);
}

/** rowIds of the visible items that cannot become quote lines (quantity missing or 0). */
export function itemsMissingQuantity(rows: readonly TenderRowRecord[]): string[] {
  return rows.filter(lacksQuantity).map((row) => row.rowId);
}
