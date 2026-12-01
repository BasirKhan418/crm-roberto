/**
 * M01/T1: pure unit tests for the per-company storage key builder and the upload limits
 * (no DB, no driver). The integration file tests/integration/storage-keys.test.ts covers the
 * download authorizer with the local storage driver.
 */
import { describe, expect, it } from "vitest";

import {
  buildCompanyStorageKey,
  companyStoragePrefix,
  isCompanyStorageKey,
  MAX_STORAGE_FILE_NAME_LENGTH,
  sanitizeStorageFileName,
  STORAGE_AREAS,
} from "@/lib/storage/keys";
import { DEFAULT_MAX_UPLOAD_BYTES, UPLOAD_LIMITS, validateUpload } from "@/lib/storage/limits";

const COMPANY = "64b7f0c2a1b2c3d4e5f60718";
const OTHER = "64b7f0c2a1b2c3d4e5f60719";

describe("sanitizeStorageFileName", () => {
  it.each([
    ["Facture Été 2026.PDF", "facture-ete-2026.pdf"],
    ["Ça va? (copie).docx", "ca-va-copie.docx"],
    ["photo.JPEG", "photo.jpeg"],
    ["../../etc/passwd", "passwd"],
    ["..\\..\\secret.txt", "secret.txt"],
    [".env", "env"],
    ["日本語.pdf", "file.pdf"],
    ["", "file"],
    [null, "file"],
    [undefined, "file"],
    ["---", "file"],
    ["devis   n°12.xlsx", "devis-n-12.xlsx"],
  ])("%j → %j", (input, expected) => {
    expect(sanitizeStorageFileName(input)).toBe(expected);
  });

  it.each([
    ["a".repeat(200) + ".pdf"],
    ["é".repeat(300) + ".jpeg"],
    ["x".repeat(500)],
  ])("caps %#: ≤ 80 chars, only [a-z0-9._-], extension kept", (input) => {
    const out = sanitizeStorageFileName(input);
    expect(out.length).toBeLessThanOrEqual(MAX_STORAGE_FILE_NAME_LENGTH);
    expect(out).toMatch(/^[a-z0-9._-]+$/);
    const dot = input.lastIndexOf(".");
    if (dot > 0) expect(out.endsWith(input.slice(dot).toLowerCase())).toBe(true);
  });
});

describe("buildCompanyStorageKey", () => {
  const now = new Date("2026-03-05T10:00:00.000Z");

  it.each(STORAGE_AREAS)("area %s → companies/<companyId>/<area>/<yyyy>/<mm>/<uuid>-<name>", (area) => {
    const key = buildCompanyStorageKey({ companyId: COMPANY, area, fileName: "Reçu.pdf", now, id: "uuid-1" });
    expect(key).toBe(`companies/${COMPANY}/${area}/2026/03/uuid-1-recu.pdf`);
    expect(key.startsWith(companyStoragePrefix(COMPANY, area))).toBe(true);
  });

  it("lowercases the companyId and never lets the file name escape the prefix", () => {
    const key = buildCompanyStorageKey({ companyId: COMPANY.toUpperCase(), area: "expenses", fileName: "../../../x.png", now, id: "u" });
    expect(key).toBe(`companies/${COMPANY}/expenses/2026/03/u-x.png`);
    expect(key.split("/")).not.toContain("..");
  });

  it.each([[null], [undefined], [""], ["not-an-id"], [{ companyId: COMPANY }]])("refuses companyId %j", (companyId) => {
    expect(() => buildCompanyStorageKey({ companyId, area: "expenses", fileName: "a.pdf" })).toThrow();
  });

  it("refuses an unknown area", () => {
    expect(() =>
      buildCompanyStorageKey({ companyId: COMPANY, area: "secrets" as (typeof STORAGE_AREAS)[number], fileName: "a.pdf" })
    ).toThrow();
  });
});

describe("isCompanyStorageKey", () => {
  const own = `companies/${COMPANY}/tickets/2026/03/u-a.pdf`;

  it.each([
    [own, COMPANY, "tickets", true],
    [own, COMPANY, undefined, true],
    [own, OTHER, "tickets", false],
    [own, COMPANY, "expenses", false],
    [`companies/${COMPANY}/tickets/../../${OTHER}/x.pdf`, COMPANY, "tickets", false],
    [`companies/${COMPANY}//tickets/x.pdf`, COMPANY, undefined, false],
    [`companies/${COMPANY}/tickets/a\\b.pdf`, COMPANY, undefined, false],
    ["", COMPANY, undefined, false],
    [own, "bad-id", undefined, false],
  ] as const)("%j for company %s area %s → %s", (key, companyId, area, expected) => {
    expect(isCompanyStorageKey({ companyId, key, area })).toBe(expected);
  });

  it("accepts a legacy prefix only when listed", () => {
    const legacy = `expenses/${COMPANY}/old.pdf`;
    expect(isCompanyStorageKey({ companyId: COMPANY, key: legacy })).toBe(false);
    expect(isCompanyStorageKey({ companyId: COMPANY, key: legacy, legacyPrefixes: [`expenses/${COMPANY}/`] })).toBe(true);
    expect(isCompanyStorageKey({ companyId: COMPANY, key: legacy, legacyPrefixes: [""] })).toBe(false);
  });
});

describe("validateUpload", () => {
  it("defaults to 25 MB and logos to 5 MB", () => {
    expect(DEFAULT_MAX_UPLOAD_BYTES).toBe(25 * 1024 * 1024);
    expect(UPLOAD_LIMITS.logos.maxBytes).toBe(5 * 1024 * 1024);
    expect(UPLOAD_LIMITS["client-attachments"].maxBytes).toBe(DEFAULT_MAX_UPLOAD_BYTES);
  });

  it.each(STORAGE_AREAS)("%s: accepts its first allowed type at the exact limit, rejects one byte more", (area) => {
    const limit = UPLOAD_LIMITS[area];
    const type = limit.allowedContentTypes[0];
    expect(validateUpload({ area, contentType: type, sizeBytes: limit.maxBytes })).toEqual({ ok: true });
    expect(validateUpload({ area, contentType: type, sizeBytes: limit.maxBytes + 1 })).toMatchObject({ ok: false, reason: "size" });
  });

  it.each(STORAGE_AREAS)("%s: rejects executables and empty content types", (area) => {
    for (const contentType of ["application/x-msdownload", "text/html", "", null, undefined]) {
      expect(validateUpload({ area, contentType, sizeBytes: 10 })).toMatchObject({ ok: false, reason: "content_type" });
    }
  });

  it.each([[0], [-1], [Number.NaN], [Number.POSITIVE_INFINITY], [null], [undefined]])("rejects size %j", (sizeBytes) => {
    expect(validateUpload({ area: "uploads", contentType: "application/pdf", sizeBytes })).toMatchObject({
      ok: false,
      reason: "size_missing",
    });
  });

  it("matches content types case-insensitively", () => {
    expect(validateUpload({ area: "logos", contentType: "IMAGE/PNG", sizeBytes: 100 })).toEqual({ ok: true });
  });
});
