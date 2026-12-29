import { randomUUID } from "crypto";

/**
 * M01/B6: per-company storage keys (00-GROUND-RULES §3.6).
 * Format: companies/<companyId>/<area>/<yyyy>/<mm>/<uuid>-<sanitizedName>
 * Old keys (expenses/<companyId>/…, tickets/<companyId>/…, logos/<userId>/…, clients/<id>/<userId>/…)
 * keep working; existing S3 objects are not moved in M01.
 */
export const STORAGE_AREAS = ["expenses", "tickets", "client-attachments", "logos", "catalogue", "uploads", "documents", "tenders", "absences", "checklists", "media", "chat", "purchase-orders", "amendments", "completion", "feedback", "garage", "price-requests", "hr", "restore"] as const;
export type StorageArea = (typeof STORAGE_AREAS)[number];

export const MAX_STORAGE_FILE_NAME_LENGTH = 80;
const MAX_EXTENSION_LENGTH = 10;

function slug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/-{2,}/g, "-");
}

/**
 * Lowercase, ASCII [a-z0-9._-] only (accents folded, everything else → "-"), no leading/trailing
 * dots or dashes, at most 80 characters, extension kept. Never empty ("file" fallback).
 */
export function sanitizeStorageFileName(fileName: string | null | undefined): string {
  const raw = String(fileName ?? "").split(/[\\/]/).pop() ?? "";
  const lastDot = raw.lastIndexOf(".");
  const hasExtension = lastDot > 0 && lastDot < raw.length - 1;
  const trim = (value: string) => value.replace(/^[.-]+/, "").replace(/[.-]+$/, "");

  const extension = hasExtension ? trim(slug(raw.slice(lastDot + 1))).replace(/\./g, "").slice(0, MAX_EXTENSION_LENGTH) : "";
  const base = trim(slug(hasExtension ? raw.slice(0, lastDot) : raw)) || "file";
  const suffix = extension ? `.${extension}` : "";
  const trimmedBase = trim(base.slice(0, MAX_STORAGE_FILE_NAME_LENGTH - suffix.length)) || "file";
  return `${trimmedBase}${suffix}`;
}

function assertCompanyId(companyId: unknown): string {
  const text = String(companyId ?? "");
  if (!/^[a-f0-9]{24}$/i.test(text)) {
    throw new Error("A valid companyId is required to build a storage key");
  }
  return text.toLowerCase();
}

/** Builds a NEW per-company storage key. companyId must come from the session or the parent record. */
export function buildCompanyStorageKey(params: {
  companyId: unknown;
  area: StorageArea;
  fileName: string | null | undefined;
  now?: Date;
  id?: string;
}): string {
  if (!STORAGE_AREAS.includes(params.area)) {
    throw new Error(`Unknown storage area: ${String(params.area)}`);
  }
  const companyId = assertCompanyId(params.companyId);
  const now = params.now ?? new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const id = params.id ?? randomUUID();
  return `companies/${companyId}/${params.area}/${yyyy}/${mm}/${id}-${sanitizeStorageFileName(params.fileName)}`;
}

/** Prefix every key of one company starts with. */
export function companyStoragePrefix(companyId: unknown, area?: StorageArea): string {
  const base = `companies/${assertCompanyId(companyId)}/`;
  return area ? `${base}${area}/` : base;
}

/**
 * True when `key` belongs to `companyId` (and `area` when given): either the M01 format or one of the
 * explicitly listed legacy prefixes (e.g. "expenses/<companyId>/"). Rejects traversal segments.
 */
export function isCompanyStorageKey(params: {
  companyId: unknown;
  key: string | null | undefined;
  area?: StorageArea;
  legacyPrefixes?: string[];
}): boolean {
  const key = String(params.key ?? "");
  if (!key || key.includes("\\") || key.includes("\0") || key.split("/").some((segment) => segment === ".." || segment === "." || segment === "")) {
    return false;
  }
  let prefix: string;
  try {
    prefix = companyStoragePrefix(params.companyId, params.area);
  } catch {
    return false;
  }
  if (key.startsWith(prefix)) return true;
  return (params.legacyPrefixes ?? []).some((legacy) => legacy.length > 0 && key.startsWith(legacy));
}
