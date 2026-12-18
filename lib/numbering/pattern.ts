/**
 * M02/B5: per-company document numbering patterns (pure, client-safe; the settings page renders its
 * live preview with this same code).
 *
 * Tokens: {YYYY} {YY} {MM} {SEQ:n} (n = 1..8). Literal characters: A-Z a-z 0-9 - _ / . and space.
 * Exactly one {SEQ:n}. With the "yearly" reset policy the pattern must contain {YYYY} or {YY},
 * otherwise numbers of two years would collide. Max 40 characters.
 *
 * Legal rule (invoices unique and continuous): the counter key depends ONLY on the document type and
 * the reset period, never on the pattern text, so changing the visual format continues the sequence.
 */

export const NUMBERING_DOC_TYPES = ["quote", "invoice"] as const;
export type NumberingDocType = (typeof NUMBERING_DOC_TYPES)[number];

export const RESET_POLICIES = ["yearly", "never"] as const;
export type ResetPolicy = (typeof RESET_POLICIES)[number];

export const DEFAULT_NUMBERING_PATTERNS: Record<NumberingDocType, string> = {
  quote: "DEV-{YYYY}-{SEQ:3}",
  invoice: "FAC-{YYYY}-{SEQ:3}",
};

/** M03 §4.6: default project number pattern (Counter key "project:<YYYY>"). */
export const DEFAULT_PROJECT_NUMBERING_PATTERN = "PRJ-{YYYY}-{SEQ:3}";

/** Garage QA report 18 Dec 2026 (G9): garages number their repair orders « OR-2026-001 », not « PRJ- ». */
export const GARAGE_PROJECT_NUMBERING_PATTERN = "OR-{YYYY}-{SEQ:3}";

export const MAX_PATTERN_LENGTH = 40;

export const PATTERN_TOKENS = ["{YYYY}", "{YY}", "{MM}", "{SEQ:3}"] as const;

export type PatternErrorCode =
  | "patternRequired"
  | "patternTooLong"
  | "invalidToken"
  | "invalidCharacter"
  | "sequenceMissing"
  | "sequenceDuplicate"
  | "sequenceWidth"
  | "yearRequired"
  | "invalidResetPolicy";

export type PatternValidation = { ok: true } | { ok: false; code: PatternErrorCode };

type Part =
  | { kind: "literal"; value: string }
  | { kind: "year4" }
  | { kind: "year2" }
  | { kind: "month" }
  | { kind: "seq"; width: number };

const LITERAL_CHAR = /^[A-Za-z0-9\-_/. ]$/;
const TOKEN = /^\{([A-Z]+)(?::(\d+))?\}$/;

type Tokenized = { ok: true; parts: Part[] } | { ok: false; code: PatternErrorCode };

function tokenize(pattern: string): Tokenized {
  const parts: Part[] = [];
  let index = 0;

  while (index < pattern.length) {
    const char = pattern[index];

    if (char === "{") {
      const end = pattern.indexOf("}", index);
      if (end === -1) return { ok: false, code: "invalidToken" };
      const raw = pattern.slice(index, end + 1);
      const match = TOKEN.exec(raw);
      if (!match) return { ok: false, code: "invalidToken" };
      const [, name, width] = match;

      if (name === "YYYY" && width === undefined) parts.push({ kind: "year4" });
      else if (name === "YY" && width === undefined) parts.push({ kind: "year2" });
      else if (name === "MM" && width === undefined) parts.push({ kind: "month" });
      else if (name === "SEQ" && width !== undefined) {
        const n = Number.parseInt(width, 10);
        if (!(n >= 1 && n <= 8)) return { ok: false, code: "sequenceWidth" };
        parts.push({ kind: "seq", width: n });
      } else if (name === "SEQ") {
        return { ok: false, code: "sequenceWidth" };
      } else {
        return { ok: false, code: "invalidToken" };
      }

      index = end + 1;
      continue;
    }

    if (char === "}") return { ok: false, code: "invalidToken" };
    if (!LITERAL_CHAR.test(char)) return { ok: false, code: "invalidCharacter" };

    const last = parts[parts.length - 1];
    if (last?.kind === "literal") last.value += char;
    else parts.push({ kind: "literal", value: char });
    index += 1;
  }

  return { ok: true, parts };
}

export function isResetPolicy(value: unknown): value is ResetPolicy {
  return typeof value === "string" && (RESET_POLICIES as readonly string[]).includes(value);
}

export function validatePattern(pattern: string, resetPolicy: ResetPolicy): PatternValidation {
  if (!isResetPolicy(resetPolicy)) return { ok: false, code: "invalidResetPolicy" };
  if (typeof pattern !== "string" || pattern.trim() === "") return { ok: false, code: "patternRequired" };
  if (pattern.length > MAX_PATTERN_LENGTH) return { ok: false, code: "patternTooLong" };

  const tokenized = tokenize(pattern);
  if (!tokenized.ok) return tokenized;

  const seqCount = tokenized.parts.filter((part) => part.kind === "seq").length;
  if (seqCount === 0) return { ok: false, code: "sequenceMissing" };
  if (seqCount > 1) return { ok: false, code: "sequenceDuplicate" };

  if (resetPolicy === "yearly" && !tokenized.parts.some((part) => part.kind === "year4" || part.kind === "year2")) {
    return { ok: false, code: "yearRequired" };
  }

  return { ok: true };
}

/**
 * Renders a number. The sequence is padded to the {SEQ:n} width; a longer sequence is kept whole
 * (never truncated). `year` overrides the year of `date` (the allocator passes the numbering year).
 * Throws on an invalid pattern: callers validate first.
 */
export function renderNumber(pattern: string, params: { date: Date; seq: number; year?: number }): string {
  const tokenized = tokenize(pattern);
  if (!tokenized.ok) throw new Error(`Invalid numbering pattern (${tokenized.code})`);

  const year = params.year ?? params.date.getFullYear();
  const month = params.date.getMonth() + 1;
  const seq = Math.max(1, Math.round(params.seq));

  return tokenized.parts
    .map((part) => {
      switch (part.kind) {
        case "literal":
          return part.value;
        case "year4":
          return String(year).padStart(4, "0");
        case "year2":
          return String(year % 100).padStart(2, "0");
        case "month":
          return String(month).padStart(2, "0");
        case "seq":
          return String(seq).padStart(part.width, "0");
      }
    })
    .join("");
}

/**
 * Counter key (db/repository/counter.ts) of a document type: "<docType>:<year>" for the yearly policy,
 * "<docType>:all" for never. The pattern is deliberately NOT part of the key (continuity).
 */
export function counterKey(docType: NumberingDocType, _pattern: string, resetPolicy: ResetPolicy, date: Date | number): string {
  if (resetPolicy === "never") return `${docType}:all`;
  const year = typeof date === "number" ? date : date.getFullYear();
  return `${docType}:${year}`;
}

/** Three sample numbers for a pattern (the sequences following `fromSeq`, default 1, 2, 3). */
export function previewExamples(
  pattern: string,
  resetPolicy: ResetPolicy,
  options: { date?: Date; fromSeq?: number } = {}
): string[] {
  if (!validatePattern(pattern, resetPolicy).ok) return [];
  const date = options.date ?? new Date();
  const from = Math.max(1, Math.round(options.fromSeq ?? 1));
  return [from, from + 1, from + 2].map((seq) => renderNumber(pattern, { date, seq }));
}
