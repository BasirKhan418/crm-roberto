/**
 * M10/B4: pure helpers of the per-company export (lib/exports/export-format.ts).
 */
import { EJSON } from "bson";
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import {
  buildManifest,
  buildReadme,
  collectStorageKeys,
  effectiveExportStatus,
  EXPORT_SCHEMA_VERSION,
  exportDownloadFileName,
  exportExpiresAt,
  exportZipStorageKey,
  isSafeStorageKey,
  isSecretKey,
  redactSecrets,
  serializeCollection,
  sha256Hex,
} from "@/lib/exports/export-format";

describe("isSecretKey", () => {
  it.each([
    "password",
    "passwordHash",
    "invitationTokenHash",
    "calendarFeedTokenHash",
    "tokenHash",
    "token",
    "paymentToken",
    "paymentTokenExpiry",
    "signatureToken",
    "rejectedSignToken",
    "clientSecret",
    "sessionId",
    "otp",
    "otpSecret",
    "emailOtp",
    "OTPCode",
    "p256dh",
    "planHash",
  ])("%s is a secret", (key) => expect(isSecretKey(key)).toBe(true));

  it.each(["name", "email", "footprint", "storageKey", "companyId", "role", "status", "checksumSha256", "keyNumber", "author"])("%s is not a secret", (key) => {
    expect(isSecretKey(key)).toBe(false);
  });
});

describe("redactSecrets", () => {
  it("drops secret keys at every depth, keeps BSON values untouched and does not mutate the input", () => {
    const id = new mongoose.Types.ObjectId();
    const date = new Date("2026-12-01T10:00:00.000Z");
    const input = {
      _id: id,
      name: "Alice",
      password: "$2b$hash",
      invitationTokenHash: "abc",
      createdAt: date,
      nested: { tokenHash: "x", keep: 1, deeper: [{ otpSecret: "y", label: "ok" }] },
      audit: { newValue: { planHash: "z", plan: "pro" } },
    };
    const output = redactSecrets(input);
    expect(output).toEqual({ _id: id, name: "Alice", createdAt: date, nested: { keep: 1, deeper: [{ label: "ok" }] }, audit: { newValue: { plan: "pro" } } });
    expect(output._id).toBe(id);
    expect(output.createdAt).toBe(date);
    expect(input.password).toBe("$2b$hash");
  });

  it("drops the per-model top-level fields only at the top level", () => {
    const output = redactSecrets({ endpoint: "https://push", keys: { a: 1 }, meta: { endpoint: "kept" } }, ["endpoint", "keys"]);
    expect(output).toEqual({ meta: { endpoint: "kept" } });
  });
});

describe("collectStorageKeys", () => {
  const companyId = new mongoose.Types.ObjectId().toHexString();
  const other = new mongoose.Types.ObjectId().toHexString();

  it("keeps only safe keys under companies/<companyId>/, never earlier exports, sorted and unique", () => {
    const keys = collectStorageKeys(
      [
        { storageKey: `companies/${companyId}/documents/2026/11/b.pdf`, url: `https://private.invalid/companies/${companyId}/x.pdf` },
        { versions: [{ storageKey: `companies/${companyId}/documents/2026/11/a.pdf` }, { storageKey: `companies/${companyId}/documents/2026/11/a.pdf` }] },
        { original: { storageKey: `companies/${other}/media/c.jpg` } },
        { storageKey: `companies/${companyId}/exports/old.zip` },
        { storageKey: `companies/${companyId}/../${other}/d.pdf` },
        { storageKey: `companies/${companyId}/` },
        { logoKey: `logos/${companyId}/legacy.png` },
        { n: 1, d: new Date(), id: new mongoose.Types.ObjectId() },
      ],
      companyId
    );
    expect(keys).toEqual([`companies/${companyId}/documents/2026/11/a.pdf`, `companies/${companyId}/documents/2026/11/b.pdf`]);
  });

  it("isSafeStorageKey refuses traversal, absolute, empty segments and backslashes", () => {
    expect(isSafeStorageKey("companies/a/b.pdf")).toBe(true);
    for (const bad of ["", "/companies/a", "companies//a", "companies/./a", "companies/../a", "companies\\a", "a\0b"]) expect(isSafeStorageKey(bad)).toBe(false);
  });
});

describe("serialisation, checksum, manifest", () => {
  it("writes canonical EJSON that parses back to the same BSON types", () => {
    const id = new mongoose.Types.ObjectId();
    const content = serializeCollection([{ _id: id, amount: 1250, at: new Date("2026-12-01T00:00:00.000Z") }]);
    expect(content).toContain('"$oid"');
    expect(content).toContain('"$numberInt": "1250"');
    const parsed = EJSON.parse(content, { relaxed: false }) as Array<{ _id: mongoose.Types.ObjectId; at: Date }>;
    expect(String(parsed[0]._id)).toBe(String(id));
    expect(parsed[0].at).toBeInstanceOf(Date);
    expect(serializeCollection([])).toBe("[]\n");
  });

  it("sha256Hex is the hex SHA-256", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("buildManifest sorts collections and derives counts + checksums", () => {
    const manifest = buildManifest({
      appVersion: "0.1.0",
      exportedAt: new Date("2026-12-05T08:00:00.000Z"),
      companyId: "c1",
      includeFiles: true,
      collections: [
        { name: "users", model: "User", file: "data/users.json", count: 2, sha256: "u" },
        { name: "clients", model: "Client", file: "data/clients.json", count: 5, sha256: "c" },
      ],
      files: { count: 1, totalBytes: 10, missing: [] },
    });
    expect(manifest.schemaVersion).toBe(EXPORT_SCHEMA_VERSION);
    expect(manifest.collections.map((item) => item.name)).toEqual(["clients", "users"]);
    expect(manifest.counts).toEqual({ clients: 5, users: 2 });
    expect(manifest.checksums).toEqual({ clients: "c", users: "u" });
    expect(manifest.files).toEqual({ included: true, count: 1, totalBytes: 10, missing: [] });
    expect(manifest.exportedAt).toBe("2026-12-05T08:00:00.000Z");
  });

  it("README is bilingual and states whether files are included", () => {
    const base = { exportedAt: "2026-12-05T08:00:00.000Z", companyId: "c1", schemaVersion: EXPORT_SCHEMA_VERSION } as const;
    const withFiles = buildReadme({ ...base, includeFiles: true });
    expect(withFiles).toContain("== English ==");
    expect(withFiles).toContain("== Français ==");
    expect(withFiles).toContain("files/<storage key>");
    expect(buildReadme({ ...base, includeFiles: false })).toContain("NOT included");
  });
});

describe("keys, names, expiry", () => {
  it("builds the ZIP key and an ASCII download name", () => {
    expect(exportZipStorageKey("c1", "u-1")).toBe("companies/c1/exports/u-1.zip");
    expect(exportDownloadFileName("Alpha Bâtiment", new Date("2026-12-05T10:00:00.000Z"))).toBe("roby-export-alpha-b-timent-2026-12-05.zip");
    expect(exportDownloadFileName(null, new Date("2026-12-05T10:00:00.000Z"))).toBe("roby-export-company-2026-12-05.zip");
  });

  it("expires 7 days later; a ready export past expiry reads as expired", () => {
    const now = new Date("2026-12-05T10:00:00.000Z");
    const expiresAt = exportExpiresAt(now);
    expect(expiresAt.toISOString()).toBe("2026-12-12T10:00:00.000Z");
    expect(effectiveExportStatus("ready", expiresAt, now)).toBe("ready");
    expect(effectiveExportStatus("ready", expiresAt, expiresAt)).toBe("expired");
    expect(effectiveExportStatus("ready", expiresAt.toISOString(), new Date("2026-12-13T00:00:00.000Z"))).toBe("expired");
    expect(effectiveExportStatus("running", expiresAt, new Date("2027-01-01T00:00:00.000Z"))).toBe("running");
    expect(effectiveExportStatus("ready", null, now)).toBe("ready");
  });
});
