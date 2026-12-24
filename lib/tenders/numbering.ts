/**
 * M04/B3: BOQ numbering ("1", "1.1", "2.3.1", "A.1", "LOT 02", "1-2", "1.") read VERBATIM from the start of a
 * line. Level = number of separators between groups (a LOT prefix adds nothing: lots are top level), clamped to
 * 0–6 (M04 §4.1).
 * A numbering token must contain a digit, or be a single letter followed by a separator group ("A.1") or by a
 * dash/space and text ("A - Gros oeuvre"); "MUR …" is text, not a number (M04-D9). Pure.
 */
// Client report 18 Dec 2026 B3/B4: « Lot 01 » / « lot 01 » is a lot like « LOT 01 » (kept as written), and the dash
// after a number may be an em dash (« LOT 01 — INSTALLATION »).
const NUMBER_PATTERN = /^((?:(?:LOT|Lot|lot)\s*)?[0-9A-Z]{1,3}(?:[.\-][0-9A-Z]{1,3}){0,5})(\.?)(?=\s|$|[)\-–—:])/;

const POSTAL_CODE_START = /^[A-Z]{1,2}\s?-\s?\d{4,5}(?=\s|$|,)/;

export type NumberingMatch = { number: string; rest: string };

function hasDigit(text: string): boolean {
  return /\d/.test(text);
}

/** One-letter words that start a sentence or a carry-over in French. */
const WORD_START = /^(?:a\s+reporter\b|y\s+(?:compris|inclus)\b|[ay]\s+\p{Ll})/iu;

/**
 * Leading numbering of a text line and the text after it (leading separators "- . : )" removed).
 * `upperCaseLotOnly`: « Lot 03 - Menuiseries » is text, only « LOT 03 » is a lot (a title paragraph printed above
 * the table names the document, it is not a section of the table).
 */
export function splitNumbering(text: string, options: { upperCaseLotOnly?: boolean } = {}): NumberingMatch | null {
  const trimmed = text.trimStart();
  if (options.upperCaseLotOnly && /^(?:Lot|lot)\b/.test(trimmed)) return null;
  // Client report 17 Dec 2026 B3/B4: a postal code ("L-9999 Exempleville", "F-75001 Paris", "CH-1200") is not a
  // numbering, not even its letter alone.
  if (POSTAL_CODE_START.test(trimmed)) return null;
  // Client report 24 Dec 2026 P1-02: « A REPORTER » is a carry-over and « Y compris … » a sentence, not sections A and Y.
  if (WORD_START.test(trimmed)) return null;
  const match = NUMBER_PATTERN.exec(trimmed);
  if (!match) return null;
  const core = match[1];
  const isLot = /^LOT/i.test(core);
  const withoutLot = core.replace(/^LOT\s*/i, "");
  // "LOT" alone (followed by a word) is text: a LOT number needs its own group ("LOT 02", "LOT A").
  if (isLot && !withoutLot) return null;
  const groups = withoutLot.split(/[.\-]/);
  if (!isLot && !hasDigit(core)) {
    // Letters only: "A.1"-like already contains a digit; accept a single letter "A" / "B.C" only as section labels.
    const singleLetters = groups.every((group) => /^[A-Z]$/.test(group));
    if (!singleLetters) return null;
  }
  if (isLot && !hasDigit(core) && groups.every((group) => /^[A-Z]{2,3}$/.test(group))) return null;
  const number = `${core}${match[2]}`;
  const rest = trimmed.slice(number.length).replace(/^\s*[-–—:)]?\s*/, "");
  return { number, rest };
}

/**
 * Depth of a numbering: separators between groups, 0–6. A trailing dot does not count. Client report 17 Dec 2026
 * B3/B4: a lot is top level ("LOT 02" = 0, the same as "02"), so its sub-sections "02.3" (level 1) nest under it.
 */
export function numberingLevel(number: string | null | undefined): number {
  if (!number) return 0;
  const text = number.trim().replace(/\.$/, "");
  const separators = (text.replace(/^LOT\s*/i, "").match(/[.\-]/g) ?? []).length;
  return Math.min(6, Math.max(0, separators));
}

/** Client report 17 Dec 2026 B3/B4: "LOT 02" → "02" (the lot's own number), null for any other numbering. */
export function lotNumberOf(number: string | null | undefined): string | null {
  const match = /^LOT\s*([0-9A-Z]{1,3})\.?$/i.exec((number ?? "").trim());
  return match ? match[1] : null;
}

/** "1.2.3" → { parent: "1.2", last: "3" }; null when there is no group. */
export function numberingParts(number: string): { parent: string; last: string } | null {
  const text = number.trim().replace(/\.$/, "").replace(/^LOT\s*/i, "");
  if (!text) return null;
  const index = Math.max(text.lastIndexOf("."), text.lastIndexOf("-"));
  return index < 0 ? { parent: "", last: text } : { parent: text.slice(0, index), last: text.slice(index + 1) };
}

function successorOf(previous: string): string | null {
  if (/^\d+$/.test(previous)) return String(Number(previous) + 1).padStart(previous.length, "0");
  if (/^[A-Z]$/.test(previous)) return previous === "Z" ? null : String.fromCharCode(previous.charCodeAt(0) + 1);
  if (/^[a-z]$/.test(previous)) return previous === "z" ? null : String.fromCharCode(previous.charCodeAt(0) + 1);
  return null;
}

/**
 * True when `current` skips a sibling of `previous` (same parent, same depth): "1.1" then "1.3", "A" then "C".
 * Leading zeros are compared numerically ("01" → "02" is fine).
 */
export function isNumberingGap(previous: string, current: string): boolean {
  const a = numberingParts(previous);
  const b = numberingParts(current);
  if (!a || !b || a.parent !== b.parent) return false;
  const expected = successorOf(a.last);
  if (expected === null) return false;
  if (/^\d+$/.test(a.last) && /^\d+$/.test(b.last)) return Number(b.last) > Number(a.last) + 1;
  if (/^[A-Za-z]$/.test(a.last) && /^[A-Za-z]$/.test(b.last)) return b.last.charCodeAt(0) > expected.charCodeAt(0);
  return false;
}
