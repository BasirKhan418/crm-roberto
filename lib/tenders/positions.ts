/**
 * Client report 24 Dec 2026 P1-02: positions whose unit and quantity are printed at the END, after their texts
 * (« 8.2 Isolation … » / « Le prix comprend … » / « Marque et produit proposé : …… » / « P.u.e.t.l. …… » /
 * « m2   36   ……   …… »), sometimes on the next page (« *** Suivi pos. 8.2 *** »). Pure.
 *
 * A position opens on its number and closes on the line that only holds a unit and a quantity (and the dots of the
 * prices). Everything between the two belongs to it, whatever the page, except the carry-overs of the pages. The rule
 * only reads the shape of the lines: no position number, page or wording of one document.
 */
import type { RawLine } from "@/lib/tenders/extract/types";
import { normalizeSpaces } from "@/lib/tenders/extract/types";
import { lotNumberOf } from "@/lib/tenders/numbering";
import { isNumberToken, parseQuantity } from "@/lib/tenders/parse-number";
import { normalizeUnit } from "@/lib/tenders/units";
import { isDottedField, subtotalKindOf } from "@/lib/tenders/zones";

/** « *** Suivi pos. 8.2 *** », « Suite position 8.2 », « 8.2 (suite) »: a reminder at the top of a page, never text. */
export const FOLLOW_UP_PATTERN = /^[*\s]*(?:suivi|suite)\s+(?:de\s+la\s+)?pos(?:ition|\.)?\s*[\w.\-]*[*\s.:]*$|^[\w.\-]+\s*\(\s*suite\s*\)$/iu;

const NUMBER_X_TOLERANCE = 8;

/** Unit and quantity of a line that holds nothing else (its fill-in dots and currency marks apart); null otherwise. */
export function quantityLineOf(text: string, openNumber?: string | null): { unit: string; quantity: number; quantityText: string } | null {
  const tokens = normalizeSpaces(text)
    .split(" ")
    .filter((token) => token && !isDottedField(token) && !/^(?:€|eur|euros?)$/i.test(token));
  // « 8.2 m2 36 »: the number printed again in front of the quantity.
  if (openNumber && tokens[0]?.replace(/\.$/, "") === openNumber.replace(/\.$/, "")) tokens.shift();
  if (tokens.length < 2 || tokens.length > 4) return null;
  const read = (unit: string, numbers: string[]) => {
    if (!normalizeUnit(unit) || !numbers.every(isNumberToken)) return null;
    const quantityText = numbers.join(" ");
    const quantity = parseQuantity(quantityText);
    return quantity === null ? null : { unit, quantity, quantityText };
  };
  return read(tokens[0], tokens.slice(1)) ?? read(tokens[tokens.length - 1], tokens.slice(0, -1));
}

export type OpenPosition = {
  start: number;
  /** Index of the line with the unit and the quantity. */
  end: number;
  unit: string;
  quantity: number;
  quantityText: string;
};

type Start = { number: string | null; quantity: number | null; unit: string | null };

/**
 * The positions closed by a quantity line, by the index of their first line. `fieldsAt` reads the number, unit and
 * quantity of a line (lib/tenders/classify.ts).
 */
export function findOpenPositions(lines: readonly RawLine[], fieldsAt: (index: number) => Start): Map<number, OpenPosition> {
  const positions = new Map<number, OpenPosition>();
  let open: { index: number; number: string; x: number | null } | null = null;
  lines.forEach((line, index) => {
    const text = normalizeSpaces(line.text);
    if (subtotalKindOf(text) !== null || FOLLOW_UP_PATTERN.test(text)) return;
    const closing = quantityLineOf(text, open?.number);
    if (closing) {
      if (open) positions.set(open.index, { start: open.index, end: index, ...closing });
      open = null;
      return;
    }
    const fields = fieldsAt(index);
    if (!fields.number) {
      // An article read on one line ends whatever was open (a section title, a remark).
      if (fields.quantity !== null && fields.unit) open = null;
      return;
    }
    const x = line.physical ? (line.cellX?.[0] ?? line.x ?? null) : null;
    // « 2 couches de … » inside a text starts with a figure, further right than the numbers of the positions.
    if (open && open.x !== null && x !== null && x - open.x > NUMBER_X_TOLERANCE) return;
    open = fields.quantity === null && !lotNumberOf(fields.number) ? { index, number: fields.number, x } : null;
  });
  return positions;
}
