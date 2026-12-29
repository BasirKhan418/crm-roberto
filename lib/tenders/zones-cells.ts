/** Cells of a physical line with their box, shared by the detection of the price zones (zones-detect.ts, zones-labels.ts). Pure. */
import type { RawLine } from "@/lib/tenders/extract/types";
import { isDottedField } from "@/lib/tenders/zones";

export type Box = [number, number, number, number];
export type Cell = { text: string; box: Box };

/** Relative width of the characters of a sans-serif text: dots and spaces are half a digit, capitals and « m » wide. */
function charWidth(char: string): number {
  if (/[.,:;'’|!iljt·\s]/.test(char)) return 0.28;
  if (char === "…" || /[mwMW@%]/.test(char)) return 0.9;
  return /[\p{Lu}]/u.test(char) ? 0.68 : 0.55;
}
const textWidth = (text: string) => Array.from(text).reduce((sum, char) => sum + charWidth(char), 0);

/** The part [from, to) of a cell, placed from the widths of its characters. */
export function partOf(cell: Cell, from: number, to: number): Cell {
  const unit = cell.box[2] / Math.max(0.1, textWidth(cell.text));
  const x = cell.box[0] + textWidth(cell.text.slice(0, from)) * unit;
  return { text: cell.text.slice(from, to), box: [x, cell.box[1], Math.max(textWidth(cell.text.slice(from, to)) * unit, 12), cell.box[3]] };
}

/**
 * Cells of a line with their box (physical PDF lines only). Client report 24 Dec 2026 P1-03: the fill-in dots printed
 * in the same text run as their neighbours (« m2 36 ……… ……… ») are cells of their own.
 */
export function cellsOf(line: RawLine): Cell[] {
  const cells = line.cells ?? [];
  const boxes = line.cellBoxes ?? [];
  return cells.flatMap((text, index): Cell[] => {
    const box = boxes[index] as Box | undefined;
    if (!box) return [];
    const cell = { text, box };
    // Client report 27 Dec 2026 P1-03: also « . . . . » and the dots glued to the colon of their label.
    const runs = [...text.matchAll(/(?<=^|[\s:])(?:[.…_·]{3,}|(?:[.…_·]\s+){2,}[.…_·])(?=$|[\s(])/gu)];
    if (runs.length === 0 || isDottedField(text) && runs.length === 1) return [cell];
    const parts: Cell[] = [];
    let from = 0;
    for (const run of runs) {
      if (text.slice(from, run.index).trim()) parts.push(partOf(cell, from, run.index));
      parts.push(partOf(cell, run.index, run.index + run[0].length));
      from = run.index + run[0].length;
    }
    if (text.slice(from).trim()) parts.push(partOf(cell, from, text.length));
    return parts;
  });
}

