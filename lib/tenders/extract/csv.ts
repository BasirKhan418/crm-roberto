/**
 * M04/B3: CSV engine. UTF-8 (BOM removed; Windows-1252 bytes fall back to latin1), separator ";" "," or tab
 * detected on the first non-empty lines outside quotes, RFC 4180 quotes ("" escapes, line breaks inside quotes).
 * Pure. sourceRef {line} (1-based physical line of the row start).
 */
import { gridToLines, type GridRow } from "@/lib/tenders/extract/grid";
import type { EngineResult } from "@/lib/tenders/extract/types";

export function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const text = utf8.includes("�") ? new TextDecoder("latin1").decode(bytes) : utf8;
  return text.replace(/^﻿/, "");
}

function countOutsideQuotes(line: string, separator: string): number {
  let inQuotes = false;
  let count = 0;
  for (const char of line) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char === separator) count += 1;
  }
  return count;
}

export function detectSeparator(text: string): ";" | "," | "\t" {
  const sample = text.split(/\r?\n/).filter((line) => line.trim()).slice(0, 10);
  const scores = ([";", ",", "\t"] as const).map((separator) => ({
    separator,
    score: sample.reduce((sum, line) => sum + countOutsideQuotes(line, separator), 0),
  }));
  scores.sort((a, b) => b.score - a.score);
  return scores[0].score > 0 ? scores[0].separator : ";";
}

/** Rows of cells with the 1-based line where each row starts. */
export function parseCsv(text: string, separator: string): Array<{ line: number; cells: string[] }> {
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let rowStart = 1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === "\n") line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") {
      inQuotes = true;
    } else if (char === separator) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      cells.push(cell);
      rows.push({ line: rowStart, cells });
      cells = [];
      cell = "";
      line += 1;
      rowStart = line;
    } else {
      cell += char;
    }
  }
  if (cell !== "" || cells.length > 0) {
    cells.push(cell);
    rows.push({ line: rowStart, cells });
  }
  return rows;
}

export function extractCsv(bytes: Uint8Array): EngineResult {
  const text = decodeText(bytes);
  const separator = detectSeparator(text);
  const rows: GridRow[] = parseCsv(text, separator).map((row) => ({
    cells: row.cells.map((value) => ({ text: value })),
    sourceRef: { line: row.line },
  }));
  const grid = gridToLines(rows);
  return {
    lines: grid.lines,
    columnMap: grid.header ? { separator, columns: grid.header.columns } : null,
    removedHeaders: [],
    headerDetected: Boolean(grid.header),
    ocrMeanConfidence: null,
    method: ["csv"],
  };
}
