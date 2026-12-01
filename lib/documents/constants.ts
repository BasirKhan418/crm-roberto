/**
 * M03/B4: Business Center documents (versioned files) and the project decision log.
 */
export const DOCUMENT_CATEGORIES = ["contract", "plan", "photo", "quote", "invoice", "report", "admin", "other"] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/** Versions are append-only; a document keeps at most this many (M03 §4.4). */
export const MAX_DOCUMENT_VERSIONS = 100;

/** sha256 + real size are computed server-side by streaming the stored object (≤ the documents upload limit). */
export const DOCUMENT_HASH_MAX_BYTES = 25 * 1024 * 1024;

/** A decision can be edited (and deleted) by its author during this window; administrators may soft-delete later. */
export const DECISION_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Roles that may soft-delete any decision at any time (audited). */
export const DECISION_ADMIN_ROLES = new Set(["administrator", "super_admin"]);

export function decisionEditable(createdAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!createdAt) return false;
  const created = new Date(createdAt).getTime();
  return Number.isFinite(created) && now.getTime() - created < DECISION_EDIT_WINDOW_MS;
}

/** Original file name from a documents storage key (`…/<uuid>-<name>`), used when the client sends none. */
export function fileNameFromStorageKey(key: string): string {
  const last = key.split("/").pop() ?? "file";
  const match = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(.+)$/i.exec(last);
  return match ? match[1] : last;
}
