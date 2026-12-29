/**
 * M04/B3: positioned text (PDF text items, OCR words) → physical lines → cell segments → columns. Shared by
 * pdf-text.ts and ocr.ts. Pure. Coordinates are top-left based (y grows downwards) in page units.
 *
 *  1. Items of a page are grouped into lines by their top (tolerance LINE_TOLERANCE units), top to bottom.
 *  2. Inside a line, items closer than a column gap form one segment (a cell); a larger gap starts a new one.
 *  3. A line whose segments read as a table header (lib/tenders/extract/header.ts) defines the column spans
 *     used for the following lines (and pages) until another header appears. The header line itself is not
 *     emitted (it is the column map, not a BOQ line).
 *  4. Lines repeated at the same height on ≥ 60 % of the pages (page headers / footers, "Page 1 / 3") are
 *     removed and reported once in `removedHeaders`.
 */
import { detectHeaderRow } from "@/lib/tenders/extract/header";
import { normalizeSpaces, type ColumnRole, type RawLine } from "@/lib/tenders/extract/types";
import { splitNumbering } from "@/lib/tenders/numbering";
import { quantityLineOf } from "@/lib/tenders/positions";
import { isDottedField, PRICE_IN_WORDS_PATTERN, PROPOSED_PRODUCT_PATTERN, subtotalKindOf } from "@/lib/tenders/zones";

export const LINE_TOLERANCE = 2;
export const REPEATED_HEADER_RATIO = 0.6;

export type PositionedItem = { text: string; x: number; y: number; width: number; height: number; confidence?: number };
export type PageItems = { page: number; items: PositionedItem[]; width?: number; height?: number };

type Segment = { text: string; x: number; right: number; top: number; bottom: number; confidence: number | null };
type PhysicalLine = { page: number; top: number; bottom: number; segments: Segment[]; text: string };
/** `textRight`: right edge of the printed heading, to write a price inside its column (the last one is open-ended). */
type ColumnSpan = { role: ColumnRole; left: number; right: number; textRight?: number };

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function toSegments(items: PositionedItem[]): Segment[] {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const height = median(sorted.map((item) => item.height)) || 10;
  const columnGap = Math.max(6, height * 0.9);
  const segments: Array<Segment & { confidences: number[] }> = [];
  for (const item of sorted) {
    const text = item.text;
    if (!text.trim()) continue;
    const last = segments[segments.length - 1];
    const gap = last ? item.x - last.right : Number.POSITIVE_INFINITY;
    if (last && gap < columnGap) {
      last.text = `${last.text}${gap > height * 0.15 && !last.text.endsWith(" ") && !text.startsWith(" ") ? " " : ""}${text}`;
      last.right = Math.max(last.right, item.x + item.width);
      last.top = Math.min(last.top, item.y);
      last.bottom = Math.max(last.bottom, item.y + item.height);
      if (typeof item.confidence === "number") last.confidences.push(item.confidence);
    } else {
      segments.push({
        text,
        x: item.x,
        right: item.x + item.width,
        top: item.y,
        bottom: item.y + item.height,
        confidence: null,
        confidences: typeof item.confidence === "number" ? [item.confidence] : [],
      });
    }
  }
  return segments
    .map((segment) => ({
      text: normalizeSpaces(segment.text),
      x: segment.x,
      right: segment.right,
      top: segment.top,
      bottom: segment.bottom,
      confidence: segment.confidences.length ? segment.confidences.reduce((sum, value) => sum + value, 0) / segment.confidences.length : null,
    }))
    .filter((segment) => segment.text !== "");
}

/** Lines of one page, top to bottom. */
export function groupLines(page: PageItems): PhysicalLine[] {
  const items = page.items.filter((item) => item.text.trim() !== "").sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: PositionedItem[][] = [];
  let currentTop = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const group = groups[groups.length - 1];
    if (group && Math.abs(item.y - currentTop) <= LINE_TOLERANCE) {
      group.push(item);
    } else {
      groups.push([item]);
      currentTop = item.y;
    }
  }
  return groups
    .map((group) => {
      const segments = toSegments(group);
      return {
        page: page.page,
        top: Math.min(...group.map((item) => item.y)),
        bottom: Math.max(...group.map((item) => item.y + item.height)),
        segments,
        text: normalizeSpaces(segments.map((segment) => segment.text).join(" ")),
      };
    })
    .filter((line) => line.text !== "");
}

function repeatKey(line: PhysicalLine): string {
  const text = line.text.toLowerCase();
  // "Page 2 / 5" style footers differ only by their digits.
  const normalized = /\bpage\b/.test(text) && text.length <= 40 ? text.replace(/\d+/g, "#") : text;
  return `${Math.round(line.top / 4)}|${normalized}`;
}

function columnSpans(header: Segment[], roles: Partial<Record<ColumnRole, number>>): ColumnSpan[] {
  const spans: ColumnSpan[] = [];
  const byIndex = new Map<number, ColumnRole>();
  for (const [role, index] of Object.entries(roles) as Array<[ColumnRole, number]>) byIndex.set(index, role);
  header.forEach((segment, index) => {
    const role = byIndex.get(index);
    const next = header[index + 1];
    const previous = header[index - 1];
    if (!role) return;
    spans.push({ role, left: previous ? (previous.right + segment.x) / 2 : Number.NEGATIVE_INFINITY, right: next ? (segment.right + next.x) / 2 : Number.POSITIVE_INFINITY, textRight: Math.round(segment.right * 10) / 10 });
  });
  return spans;
}

/**
 * Client report 18 Dec 2026 B4: a header cell centred over a wide column (« Désignation » as Word exports it) sits far
 * right of the text below it, so the midpoint between « N° » and « Désignation » cuts through the designations: a
 * short wrapped line (« électricité », « mm », « 2 couches de finition) ») fell into the number column. The rows of
 * the table tell where the designations really start: the left edge of the text right after a numbering (« 01.1 »),
 * seen on at least two rows. The number column ends just before it. Pure.
 */
function refineNumberColumn(spans: ColumnSpan[], rows: readonly PhysicalLine[]): ColumnSpan[] {
  if (spans.length < 2 || spans[0].role !== "number" || spans[1].role !== "description") return spans;
  const starts = new Map<number, number>();
  for (const row of rows) {
    const [first, second] = row.segments;
    if (!first || !second || row.segments.length < 3) continue;
    const numbering = splitNumbering(first.text);
    if (!numbering || numbering.rest) continue;
    const x = Math.round(second.x);
    starts.set(x, (starts.get(x) ?? 0) + 1);
  }
  let best: { x: number; count: number } | null = null;
  for (const [x, count] of starts) if (!best || count > best.count) best = { x, count };
  if (!best || best.count < 2) return spans;
  const boundary = best.x - 1;
  if (boundary >= spans[1].left) return spans;
  return spans.map((span, index) => (index === 0 ? { ...span, right: boundary } : index === 1 ? { ...span, left: boundary } : span));
}

/** Same header printed again (next page): the spans start and end at the same places. */
function sameSpans(a: readonly ColumnSpan[], b: readonly ColumnSpan[]): boolean {
  const close = (x: number, y: number) => x === y || Math.abs(x - y) <= 3;
  return a.length === b.length && a.every((span, index) => span.role === b[index].role && close(span.left, b[index].left) && close(span.right, b[index].right));
}

function roleOf(segment: Segment, spans: ColumnSpan[]): ColumnRole | null {
  let best: { role: ColumnRole; overlap: number } | null = null;
  for (const span of spans) {
    const overlap = Math.min(segment.right, span.right) - Math.max(segment.x, span.left);
    if (overlap > 0 && (!best || overlap > best.overlap)) best = { role: span.role, overlap };
  }
  return best?.role ?? null;
}

/** Client report 17 Dec 2026 B4: the vocabulary of what follows a price table (recap, conditions, signature). */
export const TABLE_END_PATTERN =
  /^(?:r[ée]capitulatif|r[ée]sum[ée] financier|synth[eè]se|conditions?\b|modalit[ée]s\b|fait [àa]\b|le soussign[ée]|signature|cachet|lu et approuv[ée]|bon pour accord|date et signature|[□☐❏■▢])/iu;

/** A line with no number in its quantity / price / total columns whose text opens the recap, the conditions or the signature. */
function endsTable(segments: readonly Segment[], spans: ColumnSpan[]): boolean {
  const text = normalizeSpaces(segments.map((segment) => segment.text).join(" "));
  if (!TABLE_END_PATTERN.test(text)) return false;
  return !segments.some((segment) => {
    const role = roleOf(segment, spans);
    return (role === "quantity" || role === "unitPrice" || role === "total") && /\d/.test(segment.text);
  });
}

/** Client spec 21 Dec 2026 §2.3: a carry-over or a fill-in line of a bordereau (kept even when repeated). */
export function isFillInLine(text: string): boolean {
  const kind = subtotalKindOf(text);
  // Client report 27 Dec 2026: « m2  40  ……  …… » printed at the same height on most pages closes a position: never a page header.
  return kind === "carry_forward" || kind === "carried" || PRICE_IN_WORDS_PATTERN.test(text) || PROPOSED_PRODUCT_PATTERN.test(text) || isDottedField(text) || quantityLineOf(text) !== null;
}

export type LayoutResult = { lines: RawLine[]; removedHeaders: string[]; headerDetected: boolean; columns: ColumnSpan[] | null };

export function layoutPages(pages: PageItems[]): LayoutResult {
  const pageLines = pages.map(groupLines);
  const removedHeaders: string[] = [];
  const pageCount = pages.length;
  const repeated = new Set<string>();
  if (pageCount >= 2) {
    const pagesWith = new Map<string, Set<number>>();
    pageLines.forEach((lines, pageIndex) => {
      for (const line of lines) {
        const key = repeatKey(line);
        if (!pagesWith.has(key)) pagesWith.set(key, new Set());
        pagesWith.get(key)!.add(pageIndex);
      }
    });
    for (const [key, set] of pagesWith) {
      if (set.size >= Math.max(2, Math.ceil(pageCount * REPEATED_HEADER_RATIO))) repeated.add(key);
    }
  }

  const lines: RawLine[] = [];
  const reported = new Set<string>();
  let spans: ColumnSpan[] | null = null;
  let firstSpans: ColumnSpan[] | null = null;
  let headerDetected = false;
  // The lines that follow each header, up to the next one (over the page breaks), to place the number column.
  const allLines = pageLines.flat();
  const headerFlags = allLines.map((line) => detectHeaderRow(line.segments.map((segment) => segment.text)) !== null);
  let position = -1;
  let lastRefined: { base: ColumnSpan[]; refined: ColumnSpan[] } | null = null;
  pageLines.forEach((physicalLines) => {
    let lineNumber = 0;
    for (const line of physicalLines) {
      lineNumber += 1;
      position += 1;
      const headerRoles = detectHeaderRow(line.segments.map((segment) => segment.text));
      if (headerRoles) {
        const base = columnSpans(line.segments, headerRoles);
        let next = position + 1;
        while (next < allLines.length && !headerFlags[next]) next += 1;
        let refined = refineNumberColumn(base, allLines.slice(position + 1, next));
        if (refined === base && lastRefined && sameSpans(base, lastRefined.base)) refined = lastRefined.refined;
        lastRefined = { base, refined };
        spans = refined;
        firstSpans = firstSpans ?? spans;
        headerDetected = true;
        continue;
      }
      const key = repeatKey(line);
      // Client spec 21 Dec 2026 §2.3: « À REPORTER » / « REPORT » sit at the same place on every page, and the fill-in
      // lines (« P.u.e.t.l. », « Marque et produit proposé ») repeat word for word: never page headers / footers.
      if (repeated.has(key) && !isFillInLine(line.text)) {
        if (!reported.has(key)) {
          reported.add(key);
          removedHeaders.push(line.text);
        }
        continue;
      }
      const confidences = line.segments.map((segment) => segment.confidence).filter((value): value is number => value !== null);
      const raw: RawLine = {
        text: line.text,
        cells: line.segments.map((segment) => segment.text),
        cellX: line.segments.map((segment) => Math.round(segment.x * 10) / 10),
        cellBoxes: line.segments.map((segment) => [segment.x, segment.top, segment.right - segment.x, segment.bottom - segment.top].map((value) => Math.round(value * 10) / 10)),
        x: line.segments[0]?.x ?? null,
        physical: true,
        sourceRef: {
          page: line.page,
          line: lineNumber,
          bbox: [
            Math.min(...line.segments.map((segment) => segment.x)),
            line.top,
            Math.max(...line.segments.map((segment) => segment.right)) - Math.min(...line.segments.map((segment) => segment.x)),
            line.bottom - line.top,
          ].map((value) => Math.round(value * 10) / 10),
        },
        ...(confidences.length ? { ocrConfidence: confidences.reduce((sum, value) => sum + value, 0) / confidences.length } : {}),
      };
      // Client report 17 Dec 2026 B4: the table ends at the recap, the conditions or the signature block: from there
      // on the lines are text again (a « Fait à …, le … » printed under the Unité column is not an article).
      if (spans && endsTable(line.segments, spans)) spans = null;
      if (spans) {
        const columns: Partial<Record<ColumnRole, string>> = {};
        let descriptionX: number | null = null;
        for (const segment of line.segments) {
          const role = roleOf(segment, spans) ?? "description";
          columns[role] = columns[role] ? `${columns[role]} ${segment.text}` : segment.text;
          if (role === "description" && descriptionX === null) descriptionX = segment.x;
        }
        raw.columns = columns;
        if (descriptionX !== null) raw.x = descriptionX;
        const roleSpans: Partial<Record<ColumnRole, [number, number | null]>> = {};
        for (const span of spans) {
          if (span.role === "unitPrice" || span.role === "total" || span.role === "quantity") {
            roleSpans[span.role] = [Number.isFinite(span.left) ? Math.round(span.left * 10) / 10 : 0, Number.isFinite(span.right) ? Math.round(span.right * 10) / 10 : null];
          }
        }
        raw.roleSpans = roleSpans;
        raw.roleTextRights = Object.fromEntries(spans.flatMap((span) => (typeof span.textRight === "number" ? [[span.role, span.textRight]] : [])));
      }
      lines.push(raw);
    }
  });
  return { lines, removedHeaders, headerDetected, columns: firstSpans };
}
