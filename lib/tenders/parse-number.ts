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

/** Currency marks and "HT"/"TTC" around an amount: "2 600 €", "€ 850,00", "850,00 EUR HT", "CHF 12.50". */
const MONEY_NOISE = /^(?:€|eur|euros?|chf|\$)\s*|\s*(?:€|eur|euros?|chf|\$)?\s*(?:h\.?\s?t\.?|t\.?t\.?c\.?)?\s*$/gi;

/**
 * M04 (v3 C11): an amount as written in a bill of quantities ("850 €", "2 600,00 €", "1.234,50 EUR HT") → euros
 * (2 decimals), or null when the text is not one amount. Negative amounts are refused like quantities.
 */
export function parseMoney(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) / 100 : null;
  if (typeof input !== "string") return null;
  const text = input.trim().replace(MONEY_NOISE, "").trim();
  if (!text) return null;
  const value = parseQuantity(text);
  return value === null ? null : Math.round(value * 100) / 100;
}

/**
 * Client report B3: a price that may be negative (a « moins-value » variant): "-12,00", "− 1 200,00 €", "(1 200,00)".
 * Euros (2 decimals), or null when the text is not one amount.
 */
export function parseSignedMoney(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input * 100) / 100 : null;
  if (typeof input !== "string") return null;
  const text = input.trim();
  const negative = /^[-−–]\s*/.exec(text) ?? (/^\((.*)\)$/.test(text) ? ["("] : null);
  if (!negative) return parseMoney(text);
  const body = negative[0] === "(" ? text.slice(1, -1) : text.slice(negative[0].length);
  const value = parseMoney(body);
  return value === null ? null : value === 0 ? 0 : -value;
}

/** Client report B3: « PM » (pour mémoire) in a quantity or price cell: a valid line at 0 €. */
export function isMemoToken(input: string | null | undefined): boolean {
  return typeof input === "string" && /^\(?\s*(?:p\.?\s?m\.?|pour m[ée]moire)\s*\)?$/iu.test(input.trim());
}

/**
 * Client report 18 Dec 2026 B3: a cell filled with a dash (« — », « – », « - », « / », « … ») holds nothing: the unit
 * of a « PM » line, the price of an « Inclus » line.
 */
export function isPlaceholderToken(input: string | null | undefined): boolean {
  return typeof input === "string" && /^[\s—–\-−/.…_]+$/u.test(input) && input.trim() !== "";
}

/** Client report B3: « Inclus », « compris », « offert » in a price cell: the line is free (0 €). */
export function isIncludedToken(input: string | null | undefined): boolean {
  return typeof input === "string" && /^\(?\s*(?:inclus|incluse?s?|compris(?:e|es)?|offerte?s?|included)\s*\)?$/iu.test(input.trim());
}

/**
 * M04 (v3 C11): a VAT rate as written ("17 %", "17%", "8,5", "0,17" → 17 / 8.5 / 17) in percent, or null when it is
 * not a rate between 0 and 100. A fraction below 1 without a % sign is read as a ratio (0,17 → 17 %).
 */
export function parsePercent(input: unknown): number | null {
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return null;
    const value = input > 0 && input < 1 ? input * 100 : input;
    return value <= 100 ? Math.round(value * 100) / 100 : null;
  }
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;
  const hasSign = raw.includes("%");
  const value = parseQuantity(raw.replace(/%/g, "").replace(/^(?:tva|vat)\s*/i, "").trim());
  if (value === null) return null;
  const percent = !hasSign && value > 0 && value < 1 ? value * 100 : value;
  return percent <= 100 ? Math.round(percent * 100) / 100 : null;
}
