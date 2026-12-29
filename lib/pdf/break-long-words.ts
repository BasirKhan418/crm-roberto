/**
 * Client report 27 Dec 2026 BUG-04 (purchase order BC-2026-004): the supplier's long e-mail address ran over the site
 * manager's name in the next box. react-pdf only breaks a line between words (hyphenation is off, see
 * lib/pdf/pdfkit-sync-deflate.ts, and would print a « - » that is not part of the address). This puts a line break
 * inside a word wider than its box, after « @ . - _ / » when there is one, and adds no character. Pure.
 */

/** Helvetica advance widths (1/1000 em) of the characters 32 to 126. */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const OTHER_WIDTH = 667;
const BREAK_AFTER = new Set(["@", ".", "-", "_", "/", ",", ";", ":", "+", "&", "="]);

/** Width in points of a text in Helvetica (accented letters measured like their base letter). */
export function helveticaWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const char of text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) units += HELVETICA[char.charCodeAt(0) - 32] ?? OTHER_WIDTH;
  return (units * fontSize) / 1000;
}

function splitWord(word: string, maxWidth: number, fontSize: number): string[] {
  const parts: string[] = [];
  let part = "";
  for (const char of word) {
    if (part && helveticaWidth(part + char, fontSize) > maxWidth) {
      // The last separator of the part, unless it would leave a very short line.
      let cut = part.length;
      for (let index = part.length; index > part.length * 0.4; index -= 1) {
        if (BREAK_AFTER.has(part[index - 1])) {
          cut = index;
          break;
        }
      }
      parts.push(part.slice(0, cut));
      part = part.slice(cut);
    }
    part += char;
  }
  if (part) parts.push(part);
  return parts;
}

/** `text` with a line break inside each word wider than `maxWidth` points; other texts come back unchanged. */
export function breakLongWords(text: string, maxWidth: number, fontSize: number): string {
  return text
    .split(/(\s+)/)
    .map((word) => (!word.trim() || helveticaWidth(word, fontSize) <= maxWidth ? word : splitWord(word, maxWidth, fontSize).join("\n")))
    .join("");
}
