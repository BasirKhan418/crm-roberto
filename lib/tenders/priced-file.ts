/**
 * Client spec 21 Dec 2026 §2.4: the priced bordereau, built from a COPY of the original document (the original stays
 * untouched in storage):
 *  - PDF: each zone's value is drawn at its place on the page (pdf-lib). Zones the extraction found on dotted fields
 *    are first covered with white (the dots), zones the user placed are not (they may overlap printed text). Amounts
 *    are right-aligned, words and products left-aligned; the text shrinks to fit the zone.
 *  - Image (photo / scan sent as JPG / PNG): a PDF page of the image's size, then the same stamping.
 *  - Excel (.xlsx / .xlsm): the unit price and the line total are written into the cells of the price columns, by
 *    editing the sheet XML (styles, formulas, merged cells and the other sheets are kept). .xls / .csv: rewritten
 *    through SheetJS in the same format.
 *  - Word (.docx): the empty / dotted price cells of the tables are filled, rows matched by their position number.
 * Server only.
 */
import JSZip from "jszip";
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import * as XLSX from "xlsx";

import { readPdfTextItems } from "@/lib/tenders/extract/pdf-text";
import { uprightImage } from "@/lib/tenders/original-image";
import { computeTenderPricing, formatEuros, zoneText, type PricingRow, type PricingSettings } from "@/lib/tenders/pricing";
import { isDottedField, USER_DELETED, ZONE_TEXT_MAX, ZONE_TEXT_RATIO, type TenderZone } from "@/lib/tenders/zones";
import { pageUnit } from "@/lib/tenders/zones-fill";

export type PricedFileInput = {
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
  rows: readonly (PricingRow & { sourceRef?: { page?: number | null; sheet?: string | null; cell?: string | null; line?: number | null } | null })[];
  zones: readonly TenderZone[];
  settings?: PricingSettings;
  columnMap?: unknown;
  /** Articles whose price is already printed on the original (priced options): nothing to write for them. */
  printedRowIds?: ReadonlySet<string>;
  /** Client report 24 Dec 2026 §3: the lines ([page, x, y, width, height]) of each row taken out of the offer. */
  strikeBoxes?: ReadonlyMap<string, ReadonlyArray<readonly number[]>>;
};

const deletedRow = (row: Pick<PricingRow, "hidden" | "hiddenReason">) => Boolean(row.hidden) && row.hiddenReason === USER_DELETED;
const STRIKE_RED = rgb(0.78, 0.09, 0.09);

/** `writtenRowIds`: the articles whose price is really in the file (client list 23 Dec 2026 §1). */
export type PricedFile = { bytes: Buffer; mimeType: string; fileName: string; written: number; skipped: number; writtenRowIds: Set<string> };

/** Articles with a price typed (or changed) that the exported file must show, and those it does not. */
export function pricedCoverage(input: Pick<PricedFileInput, "rows" | "printedRowIds">, writtenRowIds: ReadonlySet<string>): { pricedCount: number; missing: PricingRow[] } {
  const priced = input.rows.filter((row) => row.kind === "item" && !row.hidden && !row.mention && typeof row.unitPriceExcludingTax === "number" && !input.printedRowIds?.has(row.rowId));
  return { pricedCount: priced.length, missing: priced.filter((row) => !writtenRowIds.has(row.rowId)) };
}

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const NUMERIC_ZONES = new Set(["unit_price", "line_total", "carry_forward", "carried", "total"]);

export function pricedFileName(fileName: string, extension?: string): string {
  const dot = fileName.lastIndexOf(".");
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = extension ?? (dot > 0 ? fileName.slice(dot + 1) : "pdf");
  return `${base} - chiffré.${ext}`;
}

function extensionOf(fileName: string): string {
  return fileName.toLowerCase().split(".").pop() ?? "";
}

export async function buildPricedFile(input: PricedFileInput): Promise<PricedFile> {
  const ext = extensionOf(input.fileName);
  if (input.mimeType === "application/pdf" || ext === "pdf") return stampPdf(input);
  if (input.mimeType.startsWith("image/")) return stampImage(input);
  if (ext === "xlsx" || ext === "xlsm" || input.mimeType === XLSX_MIME) return fillXlsx(input);
  if (ext === "xls" || ext === "csv" || input.mimeType === "text/csv" || input.mimeType === "application/vnd.ms-excel") return fillSheetJs(input, ext === "csv" ? "csv" : "xls");
  if (ext === "docx" || input.mimeType === DOCX_MIME) return fillDocx(input);
  throw new Error("unsupported_priced_format");
}

// ── PDF ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Characters the standard font cannot draw are replaced (no crash on « ≥ », emoji, narrow spaces…). */
export function safeText(font: PDFFont, text: string): string {
  const supported = new Set(font.getCharacterSet());
  return Array.from(text.replace(/[\u00a0\u202f\u2009]/g, " "))
    .map((char) => (supported.has(char.codePointAt(0) ?? 0) ? char : "?"))
    .join("");
}

/** The font size that fits the text in the zone (from the zone's own size, at most 10 pt, at least 4 pt; `unit`: photos). */
export function fitFontSize(font: PDFFont, text: string, width: number, height: number, preferred?: number | null, unit = 1): number {
  let size = Math.min(preferred ?? ZONE_TEXT_MAX * unit, Math.max(4, height * ZONE_TEXT_RATIO), 14 * unit);
  while (size > 4 && font.widthOfTextAtSize(text, size) > width - 2) size -= 0.25;
  return Math.max(4, size);
}

type Placement = { pageIndex: number; zone: TenderZone; text: string };

function zonePlacements(input: PricedFileInput): { placements: Placement[]; skipped: number } {
  const pricing = computeTenderPricing(input.rows, input.zones, input.settings);
  const rowById = new Map(input.rows.map((row) => [row.rowId, row] as const));
  const placements: Placement[] = [];
  let skipped = 0;
  for (const zone of input.zones) {
    const text = zoneText(zone, rowById, pricing);
    if (!text) {
      skipped += 1;
      continue;
    }
    placements.push({ pageIndex: zone.page - 1, zone, text });
  }
  return { placements, skipped };
}

/**
 * Visible place on the page (top-left origin, rotation applied) → the page's own space. A page shown rotated keeps its
 * text upright for the reader.
 */
function pagePlacer(page: PDFPage) {
  const crop = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const height = angle % 180 === 90 ? crop.width : crop.height;
  const width = angle % 180 === 90 ? crop.height : crop.width;
  const point = (x: number, up: number): { x: number; y: number } => {
    if (angle === 90) return { x: crop.x + crop.width - up, y: crop.y + x };
    if (angle === 180) return { x: crop.x + crop.width - x, y: crop.y + crop.height - up };
    if (angle === 270) return { x: crop.x + up, y: crop.y + crop.height - x };
    return { x: crop.x + x, y: crop.y + up };
  };
  /** Client list 23 Dec 2026 §1: more paper on the right for the two price columns of a bordereau that has none. */
  const widen = (extra: number) => {
    const box = { ...crop };
    if (angle === 90) box.height += extra;
    else if (angle === 180) [box.x, box.width] = [box.x - extra, box.width + extra];
    else if (angle === 270) [box.y, box.height] = [box.y - extra, box.height + extra];
    else box.width += extra;
    const media = page.getMediaBox();
    const left = Math.min(media.x, box.x);
    const bottom = Math.min(media.y, box.y);
    page.setMediaBox(left, bottom, Math.max(media.x + media.width, box.x + box.width) - left, Math.max(media.y + media.height, box.y + box.height) - bottom);
    page.setCropBox(box.x, box.y, box.width, box.height);
    page.setBleedBox(box.x, box.y, box.width, box.height);
    page.setTrimBox(box.x, box.y, box.width, box.height);
    page.setArtBox(box.x, box.y, box.width, box.height);
  };
  return { angle, width, height, point, widen };
}

type Stamped = { written: number; skipped: number; texts: Array<{ page: number; text: string; rowId: string | null }> };

async function stampDocument(document: PDFDocument, input: PricedFileInput): Promise<Stamped> {
  const font = await document.embedFont(StandardFonts.Helvetica);
  const pages = document.getPages();
  const { placements, skipped } = zonePlacements(input);
  let written = 0;
  let outside = 0;
  const texts: Stamped["texts"] = [];
  const placers = pages.map((page) => pagePlacer(page));
  placers.forEach((placer, index) => {
    const right = Math.max(0, ...placements.filter((entry) => entry.pageIndex === index).map((entry) => entry.zone.bbox[0] + entry.zone.bbox[2]));
    if (right > placer.width) placer.widen(right - placer.width + 10);
  });
  // Client report 24 Dec 2026 §3: what is not priced is struck in red, so the general contractor sees it is not an oversight.
  for (const boxes of input.strikeBoxes?.values() ?? []) {
    for (const [pageNumber, left, top, width, height] of boxes) {
      const page = pages[pageNumber - 1];
      const placer = placers[pageNumber - 1];
      if (!page || !placer) continue;
      const y = placer.height - top - height * 0.65;
      page.drawLine({ start: placer.point(left, y), end: placer.point(left + width, y), thickness: Math.max(0.8, height * 0.09), color: STRIKE_RED });
      written += 1;
    }
  }
  for (const { pageIndex, zone, text } of placements) {
    const page = pages[pageIndex];
    if (!page) {
      outside += 1;
      continue;
    }
    const placer = placers[pageIndex];
    const [left, top, width, height] = zone.bbox;
    // The zone is measured from the top-left corner of the visible page; pdf-lib draws from the bottom-left.
    const bottom = placer.height - top - height;
    if (!zone.userPlaced) {
      const [a, b] = [placer.point(left, bottom), placer.point(left + width, bottom + height)];
      page.drawRectangle({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), color: rgb(1, 1, 1) });
    }
    const clean = safeText(font, text);
    const size = fitFontSize(font, clean, width, height, zone.fontSize, pageUnit(placer.width, input.mimeType.startsWith("image/") ? "image" : "pdf"));
    const textWidth = font.widthOfTextAtSize(clean, size);
    const drawX = NUMERIC_ZONES.has(zone.kind) || zone.numeric ? left + Math.max(1, width - textWidth - 1) : left + 1;
    // Detected fields and boxes as high as one: on the printed baseline (the bottom of the box). Higher boxes: centred.
    const drawY = bottom + (height <= size * 1.2 ? height * 0.05 : (height - size * 0.72) / 2);
    page.drawText(clean, { ...placer.point(drawX, drawY), size, font, color: rgb(0.05, 0.1, 0.35), rotate: degrees(placer.angle) });
    if (zone.kind !== "free_text" || zone.userPlaced) written += 1;
    texts.push({ page: pageIndex + 1, text: clean, rowId: zone.kind === "unit_price" || zone.kind === "line_total" ? zone.rowId : null });
  }
  return { written, skipped: skipped + outside, texts };
}

/** Reads the finished PDF again: an article counts as written only when each of its amounts is found on its page. */
async function confirmWritten(bytes: Uint8Array, texts: Stamped["texts"]): Promise<Set<string>> {
  const compact = (value: string) => value.replace(/\s+/g, "");
  const pages = new Map((await readPdfTextItems(new Uint8Array(bytes))).map((page) => [page.page, compact(page.items.map((item) => item.text).join(""))]));
  const found = new Set<string>();
  const lost = new Set<string>();
  for (const { page, text, rowId } of texts) if (rowId) (pages.get(page)?.includes(compact(text)) ? found : lost).add(rowId);
  for (const rowId of lost) found.delete(rowId);
  return found;
}

async function stampPdf(input: PricedFileInput): Promise<PricedFile> {
  const document = await PDFDocument.load(input.bytes, { ignoreEncryption: true, updateMetadata: false });
  return finishPdf(document, input);
}

async function finishPdf(document: PDFDocument, input: PricedFileInput): Promise<PricedFile> {
  const { written, skipped, texts } = await stampDocument(document, input);
  const bytes = Buffer.from(await document.save());
  return { bytes, mimeType: "application/pdf", fileName: pricedFileName(input.fileName, "pdf"), written, skipped, writtenRowIds: await confirmWritten(bytes, texts) };
}

async function stampImage(input: PricedFileInput): Promise<PricedFile> {
  const document = await PDFDocument.create();
  const upright = await uprightImage(input.bytes, input.mimeType);
  const image = upright.mimeType === "image/png" ? await document.embedPng(upright.bytes) : await document.embedJpg(upright.bytes);
  const page = document.addPage([image.width, image.height]);
  page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  return finishPdf(document, input);
}

// ── Excel ────────────────────────────────────────────────────────────────────────────────────────────────────────

type CellWrite = { sheet: string; cell: string; value: number | string; rowId?: string };

function columnLetters(index: number): string {
  let letters = "";
  for (let rest = index; rest > 0; rest = Math.floor((rest - 1) / 26)) letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  return letters;
}

function sheetColumns(columnMap: unknown, sheet: string): { unitPrice?: string; total?: string; headerLine?: number; added?: boolean } {
  if (!columnMap || typeof columnMap !== "object") return {};
  const entry = (columnMap as Record<string, unknown>)[sheet];
  if (!entry || typeof entry !== "object") return {};
  const map = entry as Record<string, unknown>;
  const unitPrice = typeof map.unitPrice === "string" ? map.unitPrice : undefined;
  const total = typeof map.total === "string" ? map.total : undefined;
  // A quantities-only sheet (no price column): the prices go in the two columns after the last one, with a header.
  if (!unitPrice && !total && typeof map.lastColumn === "string") {
    const last = columnIndex(map.lastColumn);
    return { unitPrice: columnLetters(last + 1), total: columnLetters(last + 2), headerLine: typeof map.headerLine === "number" ? map.headerLine : undefined, added: true };
  }
  return { unitPrice, total };
}

/** The cells to write: unit price and line total of every priced article, in the columns the extraction found. */
const NOT_PRICED = "Non chiffré";

export function sheetCellWrites(input: PricedFileInput, options: { markDeleted?: boolean } = {}): { writes: CellWrite[]; skipped: number } {
  const pricing = computeTenderPricing(input.rows, input.zones, input.settings);
  const writes: CellWrite[] = [];
  const headed = new Set<string>();
  let skipped = 0;
  for (const row of input.rows) {
    // .xls and .csv keep no styles here: a row taken out of the offer says so in its price cell.
    if (row.kind === "item" && deletedRow(row) && options.markDeleted && row.sourceRef?.sheet && row.sourceRef.line) {
      const target = sheetColumns(input.columnMap, row.sourceRef.sheet);
      if (target.unitPrice ?? target.total) writes.push({ sheet: row.sourceRef.sheet, cell: `${target.unitPrice ?? target.total}${row.sourceRef.line}`, value: NOT_PRICED });
      continue;
    }
    if (row.kind !== "item" || row.hidden || row.addedByUser) continue;
    const sheet = row.sourceRef?.sheet;
    const line = row.sourceRef?.line;
    if (!sheet || !line) {
      skipped += 1;
      continue;
    }
    const columns = sheetColumns(input.columnMap, sheet);
    const mention = row.mention === "pm" ? "PM" : row.mention === "included" ? "Inclus" : null;
    const unit = mention ?? (typeof row.unitPriceExcludingTax === "number" ? row.unitPriceExcludingTax / 100 : null);
    const total = mention ?? (typeof pricing.lineTotals[row.rowId] === "number" ? (pricing.lineTotals[row.rowId] as number) / 100 : null);
    if (unit === null || (!columns.unitPrice && !columns.total)) {
      skipped += 1;
      continue;
    }
    if (columns.unitPrice) writes.push({ sheet, cell: `${columns.unitPrice}${line}`, value: unit, rowId: row.rowId });
    if (columns.total && total !== null) writes.push({ sheet, cell: `${columns.total}${line}`, value: total, rowId: row.rowId });
    if (columns.added && columns.headerLine && !headed.has(sheet)) {
      headed.add(sheet);
      writes.push({ sheet, cell: `${columns.unitPrice}${columns.headerLine}`, value: PRICE_HEADERS[0] }, { sheet, cell: `${columns.total}${columns.headerLine}`, value: PRICE_HEADERS[1] });
    }
  }
  return { writes, skipped };
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function columnIndex(cell: string): number {
  const letters = /^[A-Z]+/.exec(cell)?.[0] ?? "A";
  return Array.from(letters).reduce((total, char) => total * 26 + (char.charCodeAt(0) - 64), 0);
}

function cellXml(ref: string, value: number | string, style: string | null): string {
  const s = style ? ` s="${style}"` : "";
  return typeof value === "number"
    ? `<c r="${ref}"${s}><v>${Math.round(value * 100) / 100}</v></c>`
    : `<c r="${ref}"${s} t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
}

/** Writes one value into a sheet's XML: replaces the cell (keeping its style) or inserts it in column order. */
export function writeSheetCell(xml: string, ref: string, value: number | string): string {
  const rowNumber = /\d+$/.exec(ref)?.[0] ?? "1";
  const cellPattern = new RegExp(`<c r="${ref}"(\\s[^>]*)?(/>|>[\\s\\S]*?</c>)`);
  const existing = cellPattern.exec(xml);
  if (existing) {
    const style = /\ss="(\d+)"/.exec(existing[1] ?? "")?.[1] ?? null;
    return xml.replace(cellPattern, cellXml(ref, value, style));
  }
  const rowPattern = new RegExp(`<row r="${rowNumber}"(\\s[^>]*)?(/>|>([\\s\\S]*?)</row>)`);
  const row = rowPattern.exec(xml);
  if (!row) {
    // No row element yet: insert one before the first row with a higher number (or at the end of sheetData).
    const rows = [...xml.matchAll(/<row r="(\d+)"/g)];
    const next = rows.find((match) => Number(match[1]) > Number(rowNumber));
    const element = `<row r="${rowNumber}">${cellXml(ref, value, null)}</row>`;
    if (next?.index !== undefined) return xml.slice(0, next.index) + element + xml.slice(next.index);
    return xml.replace(/<\/sheetData>/, `${element}</sheetData>`).replace(/<sheetData\/>/, `<sheetData>${element}</sheetData>`);
  }
  const attributes = row[1] ?? "";
  const inner = row[3] ?? "";
  const cells = [...inner.matchAll(/<c r="([A-Z]+)\d+"/g)];
  const after = cells.find((match) => columnIndex(match[1]) > columnIndex(ref));
  const insertion = cellXml(ref, value, null);
  const newInner = after?.index !== undefined ? inner.slice(0, after.index) + insertion + inner.slice(after.index) : inner + insertion;
  return xml.replace(rowPattern, `<row r="${rowNumber}"${attributes}>${newInner}</row>`);
}

/**
 * Client report 24 Dec 2026 §3: the styles of a workbook with a struck red copy of the styles asked for. Returns the
 * new styles.xml and the index of the copy of each style.
 */
export function strikeStyles(xml: string, styles: ReadonlySet<number>): { xml: string; copies: Map<number, number> } {
  const copies = new Map<number, number>();
  const fonts = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(xml);
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  if (!fonts || !cellXfs) return { xml, copies };
  const fontList = fonts[1].match(/<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/g) ?? [];
  const xfList = cellXfs[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g) ?? [];
  const newFonts = [...fontList];
  const newXfs = [...xfList];
  for (const style of styles) {
    const xf = xfList[style] ?? xfList[0];
    if (!xf) continue;
    const font = fontList[Number(/\sfontId="(\d+)"/.exec(xf)?.[1] ?? 0)] ?? "<font/>";
    const inner = font.replace(/^<font\b[^>]*?(?:\/>|>)/, "").replace(/<\/font>$/, "").replace(/<strike\b[^>]*\/>|<color\b[^>]*\/>/g, "");
    newFonts.push(`<font><strike/>${inner.replace(/(<sz\b[^>]*\/>)/, '$1<color rgb="FFC71717"/>')}${/<sz\b/.test(inner) ? "" : '<color rgb="FFC71717"/>'}</font>`);
    const attributes = xf.replace(/\sapplyFont="[^"]*"/, "").replace(/\sfontId="\d+"/, "");
    newXfs.push(attributes.replace(/^<xf\b/, `<xf fontId="${newFonts.length - 1}" applyFont="1"`));
    copies.set(style, newXfs.length - 1);
  }
  const next = xml
    .replace(fonts[0], `<fonts count="${newFonts.length}">${newFonts.join("")}</fonts>`)
    .replace(cellXfs[0], `<cellXfs count="${newXfs.length}">${newXfs.join("")}</cellXfs>`);
  return { xml: next, copies };
}

const rowXml = (xml: string, line: number) => new RegExp(`<row r="${line}"(?:\\s[^>]*)?>[\\s\\S]*?</row>`).exec(xml)?.[0] ?? null;
const cellStyle = (attributes: string) => Number(/\ss="(\d+)"/.exec(attributes)?.[1] ?? 0);

async function fillXlsx(input: PricedFileInput): Promise<PricedFile> {
  const zip = await JSZip.loadAsync(input.bytes);
  const workbook = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "";
  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\s[^>]*>/g)) {
    const id = /\sId="([^"]+)"/.exec(match[0])?.[1];
    const target = /\sTarget="([^"]+)"/.exec(match[0])?.[1];
    if (id && target) targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const sheetPaths = new Map<string, string>();
  for (const match of workbook.matchAll(/<sheet\s[^>]*>/g)) {
    const name = /\sname="([^"]+)"/.exec(match[0])?.[1];
    const id = /\sr:id="([^"]+)"/.exec(match[0])?.[1];
    const path = id ? targets.get(id) : undefined;
    if (name && path) sheetPaths.set(name.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'), path);
  }
  const { writes, skipped } = sheetCellWrites(input);
  const bySheet = new Map<string, CellWrite[]>();
  for (const write of writes) bySheet.set(write.sheet, [...(bySheet.get(write.sheet) ?? []), write]);
  let written = 0;
  const writtenRowIds = new Set<string>();
  for (const [sheet, sheetWrites] of bySheet) {
    const path = sheetPaths.get(sheet);
    const file = path ? zip.file(path) : null;
    if (!path || !file) continue;
    let xml = await file.async("string");
    for (const write of sheetWrites) {
      xml = writeSheetCell(xml, write.cell, write.value);
      written += 1;
      if (write.rowId) writtenRowIds.add(write.rowId);
    }
    zip.file(path, xml);
  }
  // The rows taken out of the offer: every cell in a struck red copy of its style.
  const struck = input.rows.flatMap((row) => (deletedRow(row) && row.sourceRef?.sheet && row.sourceRef.line ? [{ sheet: row.sourceRef.sheet, line: row.sourceRef.line }] : []));
  const stylesXml = struck.length ? await zip.file("xl/styles.xml")?.async("string") : undefined;
  if (stylesXml) {
    const sheets = new Map<string, string>();
    const used = new Set<number>();
    for (const { sheet, line } of struck) {
      const path = sheetPaths.get(sheet);
      const file = path ? zip.file(path) : null;
      if (!path || !file) continue;
      if (!sheets.has(path)) sheets.set(path, await file.async("string"));
      for (const cell of (rowXml(sheets.get(path)!, line) ?? "").matchAll(/<c\b([^>]*)>/g)) used.add(cellStyle(cell[1]));
    }
    const { xml, copies } = strikeStyles(stylesXml, used);
    for (const { sheet, line } of struck) {
      const path = sheetPaths.get(sheet);
      const sheetXml = path ? sheets.get(path) : undefined;
      const row = sheetXml ? rowXml(sheetXml, line) : null;
      if (!path || !sheetXml || !row) continue;
      const next = row.replace(/<c\b([^>]*?)(\/?)>/g, (_match, attributes: string, close: string) => `<c${attributes.replace(/\ss="\d+"/, "")} s="${copies.get(cellStyle(attributes)) ?? 0}"${close}>`);
      sheets.set(path, sheetXml.replace(row, next));
      written += 1;
    }
    for (const [path, value] of sheets) zip.file(path, value);
    zip.file("xl/styles.xml", xml);
  }
  // Formulas depending on the new values are recalculated when the file is opened.
  const calc = await zip.file("xl/workbook.xml")?.async("string");
  if (calc && !/fullCalcOnLoad/.test(calc)) {
    zip.file("xl/workbook.xml", /<calcPr\b/.test(calc) ? calc.replace(/<calcPr\b/, '<calcPr fullCalcOnLoad="1"') : calc.replace(/<\/workbook>/, '<calcPr fullCalcOnLoad="1"/></workbook>'));
  }
  const bytes = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { bytes, mimeType: input.mimeType === "application/octet-stream" ? XLSX_MIME : input.mimeType, fileName: pricedFileName(input.fileName), written, skipped, writtenRowIds };
}

async function fillSheetJs(input: PricedFileInput, bookType: "xls" | "csv"): Promise<PricedFile> {
  const workbook = XLSX.read(input.bytes, { type: "array", cellStyles: true });
  const { writes, skipped } = sheetCellWrites(input, { markDeleted: true });
  let written = 0;
  const writtenRowIds = new Set<string>();
  for (const write of writes) {
    const sheet = workbook.Sheets[write.sheet];
    if (!sheet) continue;
    XLSX.utils.sheet_add_aoa(sheet, [[write.value]], { origin: write.cell });
    written += 1;
    if (write.rowId) writtenRowIds.add(write.rowId);
  }
  const bytes = Buffer.from(XLSX.write(workbook, { type: "buffer", bookType }) as Buffer);
  return { bytes, mimeType: bookType === "csv" ? "text/csv" : "application/vnd.ms-excel", fileName: pricedFileName(input.fileName), written, skipped, writtenRowIds };
}

// ── Word ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function cellText(cellXmlValue: string): string {
  return [...cellXmlValue.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
    .map((match) => match[1])
    .join("")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function setCellText(cellXmlValue: string, value: string): string {
  const paragraph = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>|<w:p\s*\/>/.exec(cellXmlValue);
  const run = `<w:r><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
  if (!paragraph) return cellXmlValue.replace(/<\/w:tc>$/, `<w:p>${run}</w:p></w:tc>`);
  const pPr = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(paragraph[0])?.[0] ?? "";
  const open = /^<w:p(?:\s[^>/]*)?/.exec(paragraph[0])?.[0] ?? "<w:p";
  const rPr = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(paragraph[0].replace(pPr, ""))?.[0] ?? "";
  const runWithStyle = `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
  return cellXmlValue.replace(paragraph[0], `${open}>${pPr}${rPr ? runWithStyle : run}</w:p>`);
}

const EMPTY_OR_DOTS = (text: string) => text === "" || isDottedField(text) || /^[.…\s_€]+$/.test(text);
/** A price cell that may be (re)written: empty, dotted, or holding an amount / « PM » / « Inclus » from an earlier export. */
const WRITABLE_PRICE_CELL = (text: string) => EMPTY_OR_DOTS(text) || /^-?[\d\s\u00a0\u202f.,]+\s*€?$/.test(text) || /^(pm|inclus)$/i.test(text);
const PRICE_HEADERS = ["P.U. HT", "Montant HT"] as const;
const PRICE_COLUMN_WIDTH = 1400;
const PRICE_GRID_COLUMN = `<w:gridCol w:w="${PRICE_COLUMN_WIDTH}"/>`;
const priceCell = (value: string) =>
  `<w:tc><w:tcPr><w:tcW w:w="${PRICE_COLUMN_WIDTH}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr>${value ? `<w:r><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>` : ""}</w:p></w:tc>`;

/** Every run of a table row struck in red (client report 24 Dec 2026 §3). */
function strikeWordRow(row: string): string {
  const mark = '<w:strike/><w:color w:val="C71717"/>';
  return row.replace(/<w:r(\s[^>]*)?>(?:<w:rPr>([\s\S]*?)<\/w:rPr>|<w:rPr\s*\/>)?/g, (_match, attributes: string | undefined, properties: string | undefined) => {
    const kept = (properties ?? "").replace(/<w:(?:strike|color)\b[^>]*\/>/g, "");
    // The schema wants the font and the weight before, the size after.
    const at = kept.search(/<w:(?:spacing|w|kern|position|sz|szCs|highlight|u|effect|shd|vertAlign|lang)\b/);
    return `<w:r${attributes ?? ""}><w:rPr>${at < 0 ? kept + mark : kept.slice(0, at) + mark + kept.slice(at)}</w:rPr>`;
  });
}

/** Fills the price cells of the Word tables: rows found by their position number (first cells of the row). */
export function fillDocumentXml(xml: string, input: PricedFileInput): { xml: string; written: number; writtenRowIds: Set<string> } {
  const pricing = computeTenderPricing(input.rows, input.zones, input.settings);
  // The same number may come back in another lot: the rows are taken in the order of the document.
  const byNumber = new Map<string, PricingRow[]>();
  for (const row of input.rows) {
    // Rows taken out of the offer keep their place among the rows of the same number; they are struck, not priced.
    if ((row.kind !== "item" && !deletedRow(row)) || (row.hidden && !deletedRow(row)) || !row.number) continue;
    const key = row.number.trim().replace(/\.$/, "");
    byNumber.set(key, [...(byNumber.get(key) ?? []), row]);
  }
  const seen = new Map<string, number>();
  const nextRow = (number: string): PricingRow | undefined => {
    const candidates = byNumber.get(number) ?? [];
    const index = seen.get(number) ?? 0;
    seen.set(number, index + 1);
    return candidates[Math.min(index, candidates.length - 1)];
  };
  let written = 0;
  const writtenRowIds = new Set<string>();
  const numberOf = (texts: string[]) => texts.slice(0, 2).find((text) => byNumber.has(text.replace(/\.$/, "")));
  const result = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (table) => {
    const rows = [...table.matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>/g)].map((match) => match[0]);
    const cellsOf = (row: string) => [...row.matchAll(/<w:tc[\s>][\s\S]*?<\/w:tc>/g)].map((cell) => cell[0]);
    const firstItem = rows.findIndex((row) => numberOf(cellsOf(row).map(cellText)) !== undefined);
    if (firstItem < 0) return table;
    // Header row: the columns named « P.U. / Prix unitaire » and « Montant / Prix total / Total », searched ABOVE the
    // first position only, among short label cells — browser re-test 22 Dec: « … comprise dans les prix unitaires »
    // and « Sous-total lot 03 » further down were read as headers and the prices overwrote the descriptions.
    let unitColumn = -1;
    let totalColumn = -1;
    let headerRow = -1;
    for (let index = 0; index < firstItem; index += 1) {
      const texts = cellsOf(rows[index]).map((cell) => cellText(cell).toLowerCase());
      const unit = texts.findIndex((text) => text.length <= 40 && /^(p\.?\s?u\.?\b|prix\s+unit)/.test(text));
      const total = texts.findIndex((text, column) => column !== unit && text.length <= 40 && /^(montant|prix\s+total|total)\b/.test(text));
      if (texts.filter(Boolean).length >= 2 && headerRow < 0) headerRow = index;
      if (unit >= 0 || total >= 0) {
        unitColumn = unit;
        totalColumn = total;
        headerRow = index;
        break;
      }
    }
    const itemRows = rows.filter((row) => numberOf(cellsOf(row).map(cellText)) !== undefined);
    const hasEmptyPriceCells = itemRows.some((row) => cellsOf(row).map(cellText).some((text, column) => column > 1 && EMPTY_OR_DOTS(text)));
    // No price column at all (a quantities-only DPGF): two columns are added on the right, so the same file goes back.
    const appendColumns = unitColumn < 0 && totalColumn < 0 && !hasEmptyPriceCells;
    let newTable = table;
    for (const [index, row] of rows.entries()) {
      const cells = cellsOf(row);
      const texts = cells.map(cellText);
      const numberCell = numberOf(texts);
      const tenderRow = numberCell ? nextRow(numberCell.replace(/\.$/, "")) : undefined;
      if (tenderRow && deletedRow(tenderRow)) {
        const struckRow = strikeWordRow(row);
        newTable = newTable.replace(row, appendColumns ? struckRow.replace(/<\/w:tr>$/, `${["", ""].map(priceCell).join("")}</w:tr>`) : struckRow);
        written += 1;
        continue;
      }
      const mention = tenderRow?.mention === "pm" ? "PM" : tenderRow?.mention === "included" ? "Inclus" : null;
      const unitText = tenderRow ? (mention ?? (typeof tenderRow.unitPriceExcludingTax === "number" ? formatEuros(tenderRow.unitPriceExcludingTax) : null)) : null;
      const totalCents = tenderRow ? pricing.lineTotals[tenderRow.rowId] : undefined;
      const totalText = tenderRow ? (mention ?? (typeof totalCents === "number" ? formatEuros(totalCents) : null)) : null;
      if (appendColumns) {
        const values = index === headerRow ? [PRICE_HEADERS[0], PRICE_HEADERS[1]] : [unitText ?? "", totalText ?? ""];
        if (tenderRow && unitText) {
          written += totalText ? 2 : 1;
          writtenRowIds.add(tenderRow.rowId);
        }
        newTable = newTable.replace(row, row.replace(/<\/w:tr>$/, `${values.map(priceCell).join("")}</w:tr>`));
        continue;
      }
      if (!tenderRow || !unitText) continue;
      let targets: number[] = [];
      if (unitColumn >= 0 || totalColumn >= 0) targets = [unitColumn, totalColumn];
      else {
        const empty = texts.map((text, column) => (column > 1 && EMPTY_OR_DOTS(text) ? column : -1)).filter((column) => column >= 0);
        targets = empty.length >= 2 ? empty.slice(-2) : [-1, empty[0] ?? -1];
      }
      let newRow = row;
      const values = [unitText, totalText];
      targets.forEach((column, position) => {
        const value = values[position];
        // Never overwrite text: only an empty / dotted cell, or a price written by an earlier export.
        if (column < 0 || !value || !cells[column] || !WRITABLE_PRICE_CELL(texts[column])) return;
        newRow = newRow.replace(cells[column], setCellText(cells[column], value));
        written += 1;
        writtenRowIds.add(tenderRow.rowId);
      });
      newTable = newTable.replace(row, newRow);
    }
    if (appendColumns) newTable = newTable.replace(/<\/w:tblGrid>/, `${PRICE_GRID_COLUMN}${PRICE_GRID_COLUMN}</w:tblGrid>`);
    return newTable;
  });
  return { xml: result, written, writtenRowIds };
}

async function fillDocx(input: PricedFileInput): Promise<PricedFile> {
  const zip = await JSZip.loadAsync(input.bytes);
  const document = await zip.file("word/document.xml")?.async("string");
  if (!document) throw new Error("unsupported_priced_format");
  const { xml, written, writtenRowIds } = fillDocumentXml(document, input);
  zip.file("word/document.xml", xml);
  const bytes = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  const items = input.rows.filter((row) => row.kind === "item" && !row.hidden && !row.addedByUser).length;
  return { bytes, mimeType: DOCX_MIME, fileName: pricedFileName(input.fileName), written, skipped: Math.max(0, items - Math.ceil(written / 2)), writtenRowIds };
}
