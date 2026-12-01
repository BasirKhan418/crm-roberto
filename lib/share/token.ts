/**
 * M03/B5: share-link tokens. 32 random bytes (crypto.randomBytes) encoded base64url = 43 characters; only the SHA-256
 * hash is stored (ShareLink.tokenHash); the raw token is returned once, inside the URL.
 */
import { createHash, randomBytes } from "crypto";

export const SHARE_RESOURCE_TYPES = ["document_version", "quote_pdf", "invoice_pdf"] as const;
export type ShareResourceType = (typeof SHARE_RESOURCE_TYPES)[number];

export const SHARE_TOKEN_BYTES = 32;
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const SHARE_DEFAULT_EXPIRY_HOURS = 168;
export const SHARE_MAX_EXPIRY_HOURS = 720;
export const SHARE_MAX_DOWNLOADS = 100;
export const SHARE_MAX_EMAIL_RECIPIENTS = 10;
/** Public endpoints: 30 requests per 10 minutes per IP + token (metadata and download share the window). */
export const SHARE_RATE_LIMIT = { limit: 30, windowSeconds: 600 } as const;

export function generateShareToken(): string {
  return randomBytes(SHARE_TOKEN_BYTES).toString("base64url");
}

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isShareTokenShape(value: unknown): value is string {
  return typeof value === "string" && SHARE_TOKEN_PATTERN.test(value);
}

export function buildShareUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/share/${token}`;
}

export type ShareLinkStatus = "active" | "expired" | "revoked" | "exhausted";

export function shareLinkStatus(
  link: { expiresAt: Date | string; revokedAt?: Date | string | null; maxDownloads?: number | null; downloadCount?: number | null },
  now: Date = new Date()
): ShareLinkStatus {
  if (link.revokedAt) return "revoked";
  if (new Date(link.expiresAt).getTime() <= now.getTime()) return "expired";
  if (typeof link.maxDownloads === "number" && (link.downloadCount ?? 0) >= link.maxDownloads) return "exhausted";
  return "active";
}

/** Module permission each resource type needs, on top of documents:view (M03-D35). */
export const SHARE_RESOURCE_PERMISSION: Record<ShareResourceType, { moduleKey: "documents" | "quotes" | "invoices"; action: "create" | "view" }> = {
  document_version: { moduleKey: "documents", action: "create" },
  quote_pdf: { moduleKey: "quotes", action: "view" },
  invoice_pdf: { moduleKey: "invoices", action: "view" },
};
