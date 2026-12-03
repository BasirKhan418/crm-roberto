/**
 * M07/B1: pure foundations — amendment / credit-note numbering (M07-D5, D6; Luxembourg year), billing settings
 * defaults, amendment / completion storage keys (M07-D7), constants.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_BILLING_SETTINGS, INVOICE_KINDS, STANDARD_INVOICE_KIND_FILTER } from "@/lib/construction/constants";
import { amendmentStorageKey, completionStorageKey } from "@/lib/construction/keys";
import { constructionCounterKey, formatConstructionNumber, luxembourgYear, resolveConstructionNumbering } from "@/lib/construction/numbering";
import { resolveBillingSettings } from "@/lib/construction/settings";
import { STORAGE_AREAS } from "@/lib/storage/keys";
import { UPLOAD_LIMITS } from "@/lib/storage/limits";

const COMPANY = "64b000000000000000000001";
const PROJECT = "64b0000000000000000000aa";
const RECORD = "64b0000000000000000000bb";

describe("amendment and credit-note numbering", () => {
  it("defaults AVN-YYYY-NNN and AV-YYYY-NNN; Counter keys amendment:<year> / creditNote:<year>", () => {
    const june = new Date("2026-06-15T10:00:00.000Z");
    const amendment = resolveConstructionNumbering("amendment", null);
    const credit = resolveConstructionNumbering("creditNote", undefined);
    expect(amendment).toEqual({ pattern: "AVN-{YYYY}-{SEQ:3}", resetPolicy: "yearly" });
    expect(credit).toEqual({ pattern: "AV-{YYYY}-{SEQ:3}", resetPolicy: "yearly" });
    expect(formatConstructionNumber(amendment.pattern, june, 1)).toBe("AVN-2026-001");
    expect(formatConstructionNumber(credit.pattern, june, 1234)).toBe("AV-2026-1234");
    expect(constructionCounterKey("amendment", "yearly", june)).toBe("amendment:2026");
    expect(constructionCounterKey("creditNote", "never", june)).toBe("creditNote:all");
  });

  it("uses the Luxembourg year (31 Dec 23:30 UTC is next year)", () => {
    const instant = new Date("2026-12-31T23:30:00.000Z");
    expect(luxembourgYear(instant)).toBe(2027);
    expect(constructionCounterKey("creditNote", "yearly", instant)).toBe("creditNote:2027");
    expect(formatConstructionNumber("AV-{YYYY}-{SEQ:3}", instant, 2)).toBe("AV-2027-002");
  });

  it("a stored valid pattern is used; an invalid one falls back to the default", () => {
    expect(resolveConstructionNumbering("amendment", { pattern: "AVE/{YY}/{SEQ:4}", resetPolicy: "yearly" })).toEqual({ pattern: "AVE/{YY}/{SEQ:4}", resetPolicy: "yearly" });
    expect(resolveConstructionNumbering("amendment", { pattern: "X-{SEQ:2}", resetPolicy: "never" })).toEqual({ pattern: "X-{SEQ:2}", resetPolicy: "never" });
    expect(resolveConstructionNumbering("creditNote", { pattern: "NO-SEQ", resetPolicy: "yearly" })).toEqual({ pattern: "AV-{YYYY}-{SEQ:3}", resetPolicy: "yearly" });
    expect(resolveConstructionNumbering("creditNote", { pattern: "C-{SEQ:3}", resetPolicy: "yearly" })).toEqual({ pattern: "AV-{YYYY}-{SEQ:3}", resetPolicy: "yearly" });
  });
});

describe("billing settings", () => {
  it("missing settings → defaults", () => {
    expect(resolveBillingSettings(undefined)).toEqual(DEFAULT_BILLING_SETTINGS);
    expect(resolveBillingSettings({})).toEqual({ advanceRecoveryMode: "prorata", allowProgressOverrun: false, hideAmountsOnCompletion: false, amendmentValidityDays: 30, completionLinkValidityDays: 14 });
  });

  it("stored values are kept; out-of-range day counts fall back", () => {
    expect(
      resolveBillingSettings({ advanceRecoveryMode: "final", allowProgressOverrun: true, hideAmountsOnCompletion: true, amendmentValidityDays: 7, completionLinkValidityDays: 365 })
    ).toEqual({ advanceRecoveryMode: "final", allowProgressOverrun: true, hideAmountsOnCompletion: true, amendmentValidityDays: 7, completionLinkValidityDays: 365 });
    expect(resolveBillingSettings({ amendmentValidityDays: 0, completionLinkValidityDays: 2.5 })).toEqual(expect.objectContaining({ amendmentValidityDays: 30, completionLinkValidityDays: 14 }));
  });
});

describe("amendment / completion storage keys (M07-D7)", () => {
  it("builds keys under the company's area, project and record", () => {
    expect(amendmentStorageKey({ companyId: COMPANY, projectId: PROJECT, amendmentId: RECORD, file: "signature.png" })).toBe(
      `companies/${COMPANY}/amendments/${PROJECT}/${RECORD}/signature.png`
    );
    expect(completionStorageKey({ companyId: COMPANY, projectId: PROJECT.toUpperCase(), reportId: RECORD, file: "report.pdf" })).toBe(
      `companies/${COMPANY}/completion/${PROJECT}/${RECORD}/report.pdf`
    );
  });

  it("rejects invalid ids (no traversal)", () => {
    expect(() => amendmentStorageKey({ companyId: COMPANY, projectId: "../x", amendmentId: RECORD, file: "amendment.pdf" })).toThrow(/projectId/);
    expect(() => amendmentStorageKey({ companyId: COMPANY, projectId: PROJECT, amendmentId: null, file: "amendment.pdf" })).toThrow(/amendmentId/);
    expect(() => completionStorageKey({ companyId: COMPANY, projectId: PROJECT, reportId: "x", file: "report.pdf" })).toThrow(/reportId/);
    expect(() => completionStorageKey({ companyId: "nope", projectId: PROJECT, reportId: RECORD, file: "report.pdf" })).toThrow();
  });

  it("registers the two areas with PDF + PNG limits", () => {
    expect(STORAGE_AREAS).toEqual(expect.arrayContaining(["amendments", "completion"]));
    expect(UPLOAD_LIMITS.amendments.allowedContentTypes).toEqual(["application/pdf", "image/png"]);
    expect(UPLOAD_LIMITS.completion.allowedContentTypes).toEqual(["application/pdf", "image/png"]);
  });
});

describe("constants", () => {
  it("invoice kinds and the missing = standard filter", () => {
    expect(INVOICE_KINDS).toEqual(["standard", "advance", "progress", "final", "credit_note"]);
    expect(STANDARD_INVOICE_KIND_FILTER).toEqual({ $in: [null, "standard"] });
  });
});
