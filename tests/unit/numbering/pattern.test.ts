/**
 * M02/B5: numbering patterns (100 % branch coverage target on lib/numbering/**).
 */
import { describe, expect, it } from "vitest";

import {
  counterKey,
  DEFAULT_NUMBERING_PATTERNS,
  isResetPolicy,
  previewExamples,
  renderNumber,
  validatePattern,
  type PatternErrorCode,
  type ResetPolicy,
} from "@/lib/numbering/pattern";

const DATE = new Date(2026, 2, 15); // 15 March 2026 (local time)

describe("validatePattern", () => {
  it.each<[string, ResetPolicy]>([
    ["FAC-{YYYY}-{SEQ:3}", "yearly"],
    ["DEV-{YYYY}-{SEQ:3}", "yearly"],
    ["F{YY}/{SEQ:5}", "yearly"],
    ["{YYYY}{MM}-{SEQ:1}", "yearly"],
    ["INV {YY}.{SEQ:8}", "yearly"],
    ["A_b-{SEQ:4}", "never"],
    ["{SEQ:6}", "never"],
    ["X".repeat(33) + "{SEQ:2}", "never"],
  ])("accepts %s (%s)", (pattern, policy) => {
    expect(validatePattern(pattern, policy)).toEqual({ ok: true });
  });

  it.each<[unknown, ResetPolicy, PatternErrorCode]>([
    ["", "yearly", "patternRequired"],
    ["   ", "never", "patternRequired"],
    [null, "never", "patternRequired"],
    ["X".repeat(35) + "{SEQ:2}", "never", "patternTooLong"],
    ["FAC-{YYYY}", "yearly", "sequenceMissing"],
    ["{SEQ:2}-{SEQ:3}-{YYYY}", "yearly", "sequenceDuplicate"],
    ["FAC-{SEQ:3}", "yearly", "yearRequired"],
    ["FAC-{MM}-{SEQ:3}", "yearly", "yearRequired"],
    ["FAC-{YYYY}-{SEQ:0}", "yearly", "sequenceWidth"],
    ["FAC-{YYYY}-{SEQ:9}", "yearly", "sequenceWidth"],
    ["FAC-{YYYY}-{SEQ}", "yearly", "sequenceWidth"],
    ["FAC-{YYYY}-{SEQ:12}", "yearly", "sequenceWidth"],
    ["FAC-{PREFIX}-{SEQ:3}", "never", "invalidToken"],
    ["FAC-{yyyy}-{SEQ:3}", "never", "invalidToken"],
    ["FAC-{YYYY:2}-{SEQ:3}", "never", "invalidToken"],
    ["FAC-{YYYY-{SEQ:3}", "never", "invalidToken"],
    ["FAC-{YYYY}-{SEQ:3", "never", "invalidToken"],
    ["FAC}-{SEQ:3}", "never", "invalidToken"],
    ["FAC#{SEQ:3}", "never", "invalidCharacter"],
    ["FAC-é-{SEQ:3}", "never", "invalidCharacter"],
    ["FAC-$where-{SEQ:3}", "never", "invalidCharacter"],
  ])("rejects %s (%s) with %s", (pattern, policy, code) => {
    expect(validatePattern(pattern as string, policy)).toEqual({ ok: false, code });
  });

  it("rejects an unknown reset policy", () => {
    expect(validatePattern("FAC-{YYYY}-{SEQ:3}", "monthly" as ResetPolicy)).toEqual({ ok: false, code: "invalidResetPolicy" });
  });

  it("isResetPolicy recognises only yearly and never", () => {
    expect(isResetPolicy("yearly")).toBe(true);
    expect(isResetPolicy("never")).toBe(true);
    expect(isResetPolicy("daily")).toBe(false);
    expect(isResetPolicy(1)).toBe(false);
  });
});

describe("renderNumber", () => {
  it.each([
    ["FAC-{YYYY}-{SEQ:3}", 7, "FAC-2026-007"],
    ["FAC-{YYYY}-{SEQ:3}", 1234, "FAC-2026-1234"],
    ["F{YY}/{SEQ:5}", 4, "F26/00004"],
    ["{YYYY}{MM}-{SEQ:1}", 12, "202603-12"],
    ["A_b-{SEQ:4}", 1, "A_b-0001"],
    ["INV {YY}.{SEQ:2}", 3, "INV 26.03"],
  ])("%s with %i → %s", (pattern, seq, expected) => {
    expect(renderNumber(pattern, { date: DATE, seq })).toBe(expected);
  });

  it("default patterns reproduce the legacy DEV-YYYY-NNN and FAC-YYYY-NNN numbers", () => {
    expect(renderNumber(DEFAULT_NUMBERING_PATTERNS.quote, { date: DATE, seq: 1 })).toBe("DEV-2026-001");
    expect(renderNumber(DEFAULT_NUMBERING_PATTERNS.invoice, { date: DATE, seq: 50 })).toBe("FAC-2026-050");
  });

  it("the explicit year overrides the date's year; years below 2000 are zero-padded", () => {
    expect(renderNumber("{YYYY}/{YY}-{SEQ:2}", { date: DATE, seq: 1, year: 2031 })).toBe("2031/31-01");
    expect(renderNumber("{YY}-{SEQ:2}", { date: DATE, seq: 1, year: 2005 })).toBe("05-01");
  });

  it("never truncates and normalizes a non-positive or fractional sequence", () => {
    expect(renderNumber("{SEQ:1}", { date: DATE, seq: 99999999 })).toBe("99999999");
    expect(renderNumber("{SEQ:3}", { date: DATE, seq: 0 })).toBe("001");
    expect(renderNumber("{SEQ:3}", { date: DATE, seq: 2.4 })).toBe("002");
  });

  it("throws on an invalid pattern", () => {
    expect(() => renderNumber("FAC-{BAD}", { date: DATE, seq: 1 })).toThrow(/invalidToken/);
  });
});

describe("counterKey", () => {
  it("depends only on the document type and reset period, never on the pattern text", () => {
    const keyA = counterKey("invoice", "FAC-{YYYY}-{SEQ:3}", "yearly", DATE);
    const keyB = counterKey("invoice", "F{YY}/{SEQ:5}", "yearly", DATE);
    expect(keyA).toBe("invoice:2026");
    expect(keyB).toBe(keyA);
    expect(counterKey("quote", "anything", "yearly", 2027)).toBe("quote:2027");
    expect(counterKey("invoice", "F-{SEQ:5}", "never", DATE)).toBe("invoice:all");
    expect(counterKey("quote", "Q-{SEQ:5}", "never", 2030)).toBe("quote:all");
  });
});

describe("previewExamples", () => {
  it("returns 3 consecutive numbers from the given sequence", () => {
    expect(previewExamples("F{YY}/{SEQ:5}", "yearly", { date: DATE, fromSeq: 4 })).toEqual(["F26/00004", "F26/00005", "F26/00006"]);
  });

  it("starts at 1 by default and uses today when no date is given", () => {
    const examples = previewExamples("Q-{SEQ:2}", "never");
    expect(examples).toEqual(["Q-01", "Q-02", "Q-03"]);
    expect(previewExamples("{YYYY}-{SEQ:1}", "yearly")[0]).toBe(`${new Date().getFullYear()}-1`);
  });

  it("returns no example for an invalid pattern", () => {
    expect(previewExamples("FAC-{SEQ:3}", "yearly")).toEqual([]);
  });
});
