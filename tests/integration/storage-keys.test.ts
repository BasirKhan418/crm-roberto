/**
 * M01/B6: per-company storage keys, upload limits and the authorized download helper.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { authorizeFileDownload, MAX_DOWNLOAD_URL_SECONDS } from "@/lib/storage/authorize-file";
import { buildContentDisposition, getStorageDriver } from "@/lib/storage/driver";
import {
  buildCompanyStorageKey,
  isCompanyStorageKey,
  MAX_STORAGE_FILE_NAME_LENGTH,
  sanitizeStorageFileName,
} from "@/lib/storage/keys";
import { UPLOAD_LIMITS, validateUpload } from "@/lib/storage/limits";

const companyA = new mongoose.Types.ObjectId().toHexString();
const companyB = new mongoose.Types.ObjectId().toHexString();
const originalDriver = process.env.STORAGE_DRIVER;

beforeAll(() => {
  process.env.STORAGE_DRIVER = "local";
});

afterAll(() => {
  if (originalDriver === undefined) delete process.env.STORAGE_DRIVER;
  else process.env.STORAGE_DRIVER = originalDriver;
});

describe("sanitizeStorageFileName", () => {
  it.each([
    ["Facture Été 2026.PDF", "facture-ete-2026.pdf"],
    ["Devis n°12 (signé).docx", "devis-n-12-signe.docx"],
    ["../../etc/passwd", "passwd"],
    ["..\\..\\windows\\system32.ini", "system32.ini"],
    ["", "file"],
    ["   ", "file"],
    [".env", "env"],
    ["photo.JPEG", "photo.jpeg"],
    ["über straße.png", "uber-stra-e.png"],
    ["résumé..final...pdf", "resume.final.pdf"],
    ["日本語.pdf", "file.pdf"],
    ["no-extension", "no-extension"],
  ])("%j → %j", (input, expected) => {
    expect(sanitizeStorageFileName(input)).toBe(expected);
  });

  it("only produces [a-z0-9._-]", () => {
    expect(sanitizeStorageFileName("A b/C\\d:e*f?g\"h<i>j|k\u0000l.PDF")).toMatch(/^[a-z0-9._-]+$/);
  });

  it("caps long names at 80 characters and keeps the extension", () => {
    const name = sanitizeStorageFileName(`${"a".repeat(300)}.pdf`);
    expect(name.length).toBe(MAX_STORAGE_FILE_NAME_LENGTH);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe("buildCompanyStorageKey", () => {
  const now = new Date("2026-03-05T10:00:00.000Z");

  it("builds companies/<companyId>/<area>/<yyyy>/<mm>/<uuid>-<name>", () => {
    const key = buildCompanyStorageKey({ companyId: companyA, area: "expenses", fileName: "Reçu Café.pdf", now, id: "uuid-1" });
    expect(key).toBe(`companies/${companyA}/expenses/2026/03/uuid-1-recu-cafe.pdf`);
  });

  it("uses a random uuid by default (two keys never collide)", () => {
    const a = buildCompanyStorageKey({ companyId: companyA, area: "tickets", fileName: "x.pdf", now });
    const b = buildCompanyStorageKey({ companyId: companyA, area: "tickets", fileName: "x.pdf", now });
    expect(a).not.toBe(b);
    expect(a).toMatch(new RegExp(`^companies/${companyA}/tickets/2026/03/[0-9a-f-]{36}-x\\.pdf$`));
  });

  it("refuses a missing or invalid companyId", () => {
    expect(() => buildCompanyStorageKey({ companyId: "", area: "logos", fileName: "a.png" })).toThrow();
    expect(() => buildCompanyStorageKey({ companyId: "../other", area: "logos", fileName: "a.png" })).toThrow();
  });

  it("refuses an unknown area", () => {
    expect(() =>
      buildCompanyStorageKey({ companyId: companyA, area: "../x" as unknown as "logos", fileName: "a.png" })
    ).toThrow();
  });
});

describe("isCompanyStorageKey", () => {
  const key = `companies/${companyA}/expenses/2026/03/u-recu.pdf`;

  it("accepts the company's own key (and area)", () => {
    expect(isCompanyStorageKey({ companyId: companyA, key })).toBe(true);
    expect(isCompanyStorageKey({ companyId: companyA, key, area: "expenses" })).toBe(true);
  });

  it("rejects another company's key, another area, and traversal", () => {
    expect(isCompanyStorageKey({ companyId: companyB, key })).toBe(false);
    expect(isCompanyStorageKey({ companyId: companyA, key, area: "tickets" })).toBe(false);
    expect(isCompanyStorageKey({ companyId: companyA, key: `companies/${companyA}/expenses/../../${companyB}/x.pdf` })).toBe(false);
    expect(isCompanyStorageKey({ companyId: companyA, key: "" })).toBe(false);
  });

  it("accepts only the listed legacy prefixes", () => {
    const legacy = `expenses/${companyA}/user/1-x.pdf`;
    expect(isCompanyStorageKey({ companyId: companyA, key: legacy, area: "expenses" })).toBe(false);
    expect(isCompanyStorageKey({ companyId: companyA, key: legacy, area: "expenses", legacyPrefixes: [`expenses/${companyA}/`] })).toBe(true);
    expect(isCompanyStorageKey({ companyId: companyB, key: legacy, area: "expenses", legacyPrefixes: [`expenses/${companyB}/`] })).toBe(false);
  });
});

describe("validateUpload", () => {
  it("accepts an allowed type within the size limit", () => {
    expect(validateUpload({ area: "client-attachments", contentType: "application/pdf", sizeBytes: 1024 })).toEqual({ ok: true });
  });

  it("rejects a disallowed content type", () => {
    const result = validateUpload({ area: "expenses", contentType: "application/x-msdownload", sizeBytes: 10 });
    expect(result).toMatchObject({ ok: false, reason: "content_type" });
  });

  it("rejects a missing or zero size", () => {
    expect(validateUpload({ area: "logos", contentType: "image/png", sizeBytes: null })).toMatchObject({ ok: false, reason: "size_missing" });
    expect(validateUpload({ area: "logos", contentType: "image/png", sizeBytes: 0 })).toMatchObject({ ok: false, reason: "size_missing" });
  });

  it("rejects oversize files per area (25 MB default, 5 MB logos)", () => {
    expect(UPLOAD_LIMITS["client-attachments"].maxBytes).toBe(25 * 1024 * 1024);
    expect(validateUpload({ area: "client-attachments", contentType: "application/pdf", sizeBytes: 25 * 1024 * 1024 + 1 })).toMatchObject({ ok: false, reason: "size" });
    expect(validateUpload({ area: "logos", contentType: "image/png", sizeBytes: 5 * 1024 * 1024 + 1 })).toMatchObject({ ok: false, reason: "size" });
  });

  it("returns i18n keys as messages", () => {
    const result = validateUpload({ area: "tickets", contentType: "text/html", sizeBytes: 1 });
    expect(result.ok ? "" : result.message).toContain("validation.fileTypeNotAllowed");
  });
});

describe("authorizeFileDownload", () => {
  const storageKey = `companies/${companyA}/expenses/2026/03/u-recu.pdf`;

  it("returns 404 when the record belongs to another company", async () => {
    const result = await authorizeFileDownload({ companyId: companyB, fileRecord: { companyId: companyA }, key: storageKey });
    expect(result.ok).toBe(false);
    expect(result.response.status).toBe(404);
  });

  it("returns 404 without a record, a record companyId or a key", async () => {
    for (const params of [
      { fileRecord: null, key: storageKey },
      { fileRecord: {}, key: storageKey },
      { fileRecord: { companyId: companyA }, key: "" },
    ]) {
      const result = await authorizeFileDownload({ companyId: companyA, ...params });
      expect(result.response.status).toBe(404);
    }
  });

  it("answers 404 « file_missing » when the storage does not have the file (never a dead link)", async () => {
    const result = await authorizeFileDownload({ companyId: companyA, fileRecord: { companyId: companyA }, key: storageKey.replace(".pdf", "-lost.pdf") });
    expect([result.ok, result.response.status]).toEqual([false, 404]);
    expect(await result.response.json()).toMatchObject({ code: "file_missing" });
  });

  it("redirects to a presigned URL that expires in at most 300 s", async () => {
    await getStorageDriver().putObject({ key: storageKey, body: "%PDF-1.4", contentType: "application/pdf" });
    const before = Math.floor(Date.now() / 1000);
    const result = await authorizeFileDownload({
      companyId: companyA,
      fileRecord: { companyId: new mongoose.Types.ObjectId(companyA) },
      key: storageKey,
      fileName: "Reçu.pdf",
      expiresIn: 3600,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expiresIn).toBe(MAX_DOWNLOAD_URL_SECONDS);
    expect(result.response.status).toBe(302);
    expect(result.response.headers.get("cache-control")).toContain("no-store");
    const location = new URL(result.response.headers.get("location") ?? "");
    const expires = Number(location.searchParams.get("expires"));
    expect(expires - before).toBeLessThanOrEqual(300);
    expect(expires - before).toBeGreaterThan(0);
    expect(decodeURIComponent(location.pathname)).toContain(storageKey);
    await getStorageDriver().deleteObject(storageKey);
  });
});

describe("buildContentDisposition", () => {
  it("keeps the original UTF-8 name and an ASCII fallback", () => {
    expect(buildContentDisposition("inline", 'Reçu "été".pdf')).toBe(
      `inline; filename="Recu -ete-.pdf"; filename*=UTF-8''${encodeURIComponent("Reçu -été-.pdf")}`
    );
  });
});
