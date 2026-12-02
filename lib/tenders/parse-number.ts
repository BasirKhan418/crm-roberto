/**
 * M04/B3: quantities as written in French and English bills of quantities. Pure.
 *   "12,5" → 12.5          "1 234,50" → 1234.5 (space, no-break space U+00A0 or narrow no-break space U+202F)
 *   "1.234,5" → 1234.5     "1,234.50" → 1234.5     "1234.567" → 1234.567     "1 234,567" → 1234.567
 *   "1'234.5" → 1234.5 (Swiss)
 * Ambiguous single separators follow the French reading of a BOQ (M04-D8): a lone comma is ALWAYS decimal
 * ("1,234" → 1.234); a lone dot is decimal ("1.234" → 1.234), except a dot followed by exactly 3 digits repeated
 * as thousand groups ("1.234.567" → 1234567). Negative values, ranges and text are rejected (null): a BOQ
 * quantity is never negative. Results are rounded to 3 decimals.
 */
import { roundQty } from "@/lib/money";

const SPACES = /[\s   ']/g;

export function parseQuantity(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) && input >= 0 ? roundQty(input) : null;
  if (typeof input !== "string") return null;
  let text = input.trim();
  if (!text) return null;
  if (/^[-−–]/.test(text)) return null;
  text = text.replace(/^\+/, "");
  // Grouping spaces must separate groups of exactly 3 digits ("1 234"), otherwise it is two numbers ("12 5").
  if (/[\s   ']/.test(text) && !/^\d{1,3}([\s   ']\d{3})+([.,]\d+)?$/.test(text)) return null;
  text = text.replace(SPACES, "");
  if (!/^\d[\d.,]*$/.test(text) && !/^[.,]\d+$/.test(text)) return null;

  const commas = (text.match(/,/g) ?? []).length;
  const dots = (text.match(/\./g) ?? []).length;
  let normalized: string;

  if (commas > 0 && dots > 0) {
    const lastComma = text.lastIndexOf(",");
    const lastDot = text.lastIndexOf(".");
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    if (text.indexOf(decimal) !== text.lastIndexOf(decimal)) return null;
    const [integerPart, fraction] = text.split(decimal);
    if (!/^\d{1,3}(\D\d{3})*$/.test(integerPart) || integerPart.replace(/\d/g, "").replace(new RegExp(`\\${thousands}`, "g"), "") !== "") return null;
    normalized = `${integerPart.split(thousands).join("")}.${fraction}`;
  } else if (commas > 0) {
    if (commas > 1) {
      // "1,234,567": English thousands only.
      if (!/^\d{1,3}(,\d{3})+$/.test(text)) return null;
      normalized = text.replace(/,/g, "");
    } else {
      normalized = text.replace(",", ".");
    }
  } else if (dots > 1) {
    if (!/^\d{1,3}(\.\d{3})+$/.test(text)) return null;
    normalized = text.replace(/\./g, "");
  } else {
    normalized = text;
  }

  if (normalized.startsWith(".")) normalized = `0${normalized}`;
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? roundQty(value) : null;
}

/** True when the text is a number token (used to split "m² 125,50" style text lines). */
export function isNumberToken(token: string): boolean {
  return parseQuantity(token) !== null;
}
