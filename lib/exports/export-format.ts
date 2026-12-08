/**
 * M10/B4: pure helpers of the per-company export ZIP (no database, no storage): secret redaction, storage-key
 * discovery, canonical EJSON serialisation + SHA-256, manifest and README. Unit tested in
 * tests/unit/exports/export-format.test.ts.
 */
import { createHash } from "crypto";

import { EJSON } from "bson";

export const EXPORT_SCHEMA_VERSION = "roby-export-v1";
export const EXPORT_RETENTION_DAYS = 7;
export const EXPORT_DOWNLOAD_URL_SECONDS = 300;

/**
 * A key is a secret when it names a password, token, secret, session, OTP, a hash (…Hash) or a push key.
 * Applied to every key at every depth of every exported document (also inside audit old/new values).
 */
export function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (/(password|passwd|token|secret|session)/.test(lower)) return true;
  if (lower.endsWith("hash") || lower === "p256dh") return true;
  // OTP: "otp", "otpCode", "otp_secret", "emailOtp", "OTP…" — not words that merely contain the letters ("footprint").
  return /^otp/i.test(key) || /otp$/i.test(key) || /Otp|OTP|_otp/.test(key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Deep copy of `value` without secret keys (isSecretKey) at any depth and without `omitTopLevel` keys at the top
 * level. BSON values (ObjectId, Date, Decimal128, Binary, …) are kept as they are (never walked into).
 */
export function redactSecrets<T>(value: T, omitTopLevel: readonly string[] = []): T {
  const walk = (current: unknown, depth: number): unknown => {
    if (Array.isArray(current)) return current.map((item) => walk(item, depth + 1));
    if (!isPlainObject(current)) return current;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(current)) {
      if (isSecretKey(key)) continue;
      if (depth === 0 && omitTopLevel.includes(key)) continue;
      out[key] = walk(child, depth + 1);
    }
    return out;
  };
  return walk(value, 0) as T;
}

/** Same safety rules as the storage driver (lib/storage/driver.ts assertSafeKey). */
export function isSafeStorageKey(key: string): boolean {
  return (
    key.length > 0 &&
    key.length <= 1024 &&
    !key.startsWith("/") &&
    !key.includes("\\") &&
    !key.includes("\0") &&
    !key.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  );
}

/**
 * Every storage key of the company referenced by the documents: string values (any depth) that start with
 * companies/<companyId>/ (tenant-scoped prefix only), excluding the company's earlier export ZIPs. Sorted.
 */
export function collectStorageKeys(values: unknown[], companyId: string): string[] {
  const prefix = `companies/${companyId}/`;
  const exportsPrefix = `${prefix}exports/`;
  const keys = new Set<string>();
  const walk = (current: unknown) => {
    if (typeof current === "string") {
      if (current.startsWith(prefix) && !current.startsWith(exportsPrefix) && current.length > prefix.length && isSafeStorageKey(current)) {
        keys.add(current);
      }
      return;
    }
    if (Array.isArray(current)) {
      for (const item of current) walk(item);
      return;
    }
    if (isPlainObject(current)) for (const child of Object.values(current)) walk(child);
  };
  for (const value of values) walk(value);
  return [...keys].sort();
}

/** Canonical EJSON (relaxed: false: ObjectId / Date / numbers keep their BSON type), one document per array item. */
export function serializeCollection(documents: unknown[]): string {
  return `${EJSON.stringify(documents as never, undefined, 2, { relaxed: false })}\n`;
}

export function sha256Hex(data: string | Buffer | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export type ExportManifestCollection = { name: string; model: string; file: string; count: number; sha256: string };
export type ExportManifest = {
  schemaVersion: typeof EXPORT_SCHEMA_VERSION;
  appVersion: string;
  exportedAt: string;
  companyId: string;
  includeFiles: boolean;
  counts: Record<string, number>;
  checksums: Record<string, string>;
  collections: ExportManifestCollection[];
  files: { included: boolean; count: number; totalBytes: number; missing: string[] };
};

export function buildManifest(params: {
  appVersion: string;
  exportedAt: Date;
  companyId: string;
  includeFiles: boolean;
  collections: ExportManifestCollection[];
  files: { count: number; totalBytes: number; missing: string[] };
}): ExportManifest {
  const collections = [...params.collections].sort((a, b) => a.name.localeCompare(b.name));
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    appVersion: params.appVersion,
    exportedAt: params.exportedAt.toISOString(),
    companyId: params.companyId,
    includeFiles: params.includeFiles,
    counts: Object.fromEntries(collections.map((item) => [item.name, item.count])),
    checksums: Object.fromEntries(collections.map((item) => [item.name, item.sha256])),
    collections,
    files: { included: params.includeFiles, ...params.files },
  };
}

/** companies/<companyId>/exports/<uuid>.zip */
export function exportZipStorageKey(companyId: string, uuid: string): string {
  return `companies/${companyId}/exports/${uuid}.zip`;
}

/** Download file name: roby-export-<slug>-<YYYY-MM-DD>.zip (ASCII only). */
export function exportDownloadFileName(slug: string | null | undefined, createdAt: Date): string {
  const safeSlug = String(slug || "company").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "company";
  return `roby-export-${safeSlug}-${createdAt.toISOString().slice(0, 10)}.zip`;
}

export function exportExpiresAt(from: Date): Date {
  return new Date(from.getTime() + EXPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** The status a reader sees: a "ready" export past its expiry is "expired". */
export function effectiveExportStatus<S extends string>(status: S, expiresAt: Date | string | null | undefined, now: Date): S | "expired" {
  if (status !== "ready") return status;
  const expiry = expiresAt ? new Date(expiresAt) : null;
  return expiry && expiry.getTime() <= now.getTime() ? "expired" : status;
}

export function buildReadme(manifest: Pick<ExportManifest, "exportedAt" | "companyId" | "includeFiles" | "schemaVersion">): string {
  return [
    "ROBY HUB - company data export / Export des données de l'entreprise",
    `Schema: ${manifest.schemaVersion}`,
    `Company / Entreprise: ${manifest.companyId}`,
    `Exported at / Exporté le : ${manifest.exportedAt}`,
    "",
    "== English ==",
    "This archive contains every record of the company stored in ROBY HUB at the export time.",
    "- data/<collection>.json: the records of one collection, as MongoDB Extended JSON (canonical mode), sorted by _id.",
    "  ObjectIds appear as {\"$oid\": \"...\"} and dates as {\"$date\": ...}; amounts are integer cents where the app stores cents.",
    "- data/companies.json: the company record itself; data/users.json: the company's users.",
    "- manifest.json: number of records per collection (counts), SHA-256 of each data file (checksums), export date,",
    "  schema version and application version. Check a file with: sha256sum data/<collection>.json",
    manifest.includeFiles
      ? "- files/<storage key>: the files (attachments, documents, photos, PDFs) referenced by the records, under their storage path."
      : "- Files (attachments, documents, photos) are NOT included in this export (export requested without files).",
    "Passwords, password hashes, access tokens, one-time codes, sessions and push-notification keys are never exported.",
    "This file contains personal data (GDPR): store it securely and delete it when it is no longer needed.",
    "",
    "== Français ==",
    "Cette archive contient toutes les données de l'entreprise enregistrées dans ROBY HUB au moment de l'export.",
    "- data/<collection>.json : les enregistrements d'une collection, en MongoDB Extended JSON (mode canonique), triés par _id.",
    "  Les ObjectId apparaissent sous la forme {\"$oid\": \"...\"} et les dates {\"$date\": ...} ; les montants sont en centimes entiers lorsque l'application stocke des centimes.",
    "- data/companies.json : la fiche de l'entreprise ; data/users.json : les utilisateurs de l'entreprise.",
    "- manifest.json : nombre d'enregistrements par collection (counts), SHA-256 de chaque fichier de données (checksums), date d'export,",
    "  version du schéma et de l'application. Vérifier un fichier : sha256sum data/<collection>.json",
    manifest.includeFiles
      ? "- files/<clé de stockage> : les fichiers (pièces jointes, documents, photos, PDF) référencés par les enregistrements, sous leur chemin de stockage."
      : "- Les fichiers (pièces jointes, documents, photos) ne sont PAS inclus dans cet export (export demandé sans fichiers).",
    "Les mots de passe, empreintes de mots de passe, jetons d'accès, codes à usage unique, sessions et clés de notification ne sont jamais exportés.",
    "Ce fichier contient des données personnelles (RGPD) : conservez-le en lieu sûr et supprimez-le lorsqu'il n'est plus utile.",
    "",
  ].join("\n");
}
