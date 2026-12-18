/**
 * M04/B3: DOCX engine. mammoth converts the document to HTML; paragraphs and headings become lines, every table
 * is a grid (header detection per table), all in document order. sourceRef {line: index of the block}.
 * Server only (mammoth).
 */
import mammoth from "mammoth";

import { gridToLines, type GridRow } from "@/lib/tenders/extract/grid";
import { normalizeSpaces, type EngineResult, type RawLine } from "@/lib/tenders/extract/types";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (whole, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function textOf(html: string): string {
  return normalizeSpaces(decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<\/p>\s*<p[^>]*>/gi, " ").replace(/<[^>]+>/g, " ")));
}

type Block = { kind: "text"; text: string } | { kind: "table"; rows: string[][] };

/** Top-level blocks of mammoth's HTML (paragraphs, headings, list items, tables) in order. */
export function htmlBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  const pattern = /<table[\s\S]*?<\/table>|<(p|h[1-6]|li)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    if (match[0].toLowerCase().startsWith("<table")) {
      const rows: string[][] = [];
      for (const row of match[0].match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
        // Client report 18 Dec 2026 B3: a merged cell (« TOTAL LOT 01 HT » over five columns, a lot title over the whole
        // table) fills its first column and leaves the others empty, so the cells after it stay under their header.
        const cells: string[] = [];
        for (const cell of row.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? []) {
          const span = Number(/^<t[dh][^>]*\scolspan\s*=\s*["']?(\d+)/i.exec(cell)?.[1] ?? 1);
          cells.push(textOf(cell));
          for (let extra = 1; extra < Math.min(Math.max(1, span), 50); extra += 1) cells.push("");
        }
        rows.push(cells);
      }
      blocks.push({ kind: "table", rows });
    } else {
      const text = textOf(match[2]);
      if (text) blocks.push({ kind: "text", text });
    }
  }
  return blocks;
}

export async function extractDocx(bytes: Uint8Array): Promise<EngineResult> {
  const { value: html } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
  const lines: RawLine[] = [];
  const tables: unknown[] = [];
  let headerDetected = false;
  let index = 0;
  for (const block of htmlBlocks(html)) {
    if (block.kind === "text") {
      index += 1;
      lines.push({ text: block.text, cells: [block.text], sourceRef: { line: index }, physical: false });
      continue;
    }
    const rows: GridRow[] = block.rows.map((cells) => {
      index += 1;
      return { cells: cells.map((text) => ({ text })), sourceRef: { line: index } };
    });
    const grid = gridToLines(rows);
    if (grid.header) {
      headerDetected = true;
      tables.push(grid.header.columns);
    }
    lines.push(...grid.lines);
  }
  return { lines, columnMap: tables.length ? { tables } : null, removedHeaders: [], headerDetected, ocrMeanConfidence: null, method: ["docx"] };
}
