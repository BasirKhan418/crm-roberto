/**
 * M06/B6: magic-link tokens of external participants (00-GROUND-RULES §3.9, 01-TESTING-STRATEGY §4.4.6).
 * 32 random bytes (crypto.randomBytes) encoded base64url = 43 characters; only the SHA-256 hex digest is stored
 * (ExternalParticipant.tokenHash, unique index). The raw token exists only in the invitation email / link and, once,
 * in the create / renew response ("copy link"). Lookups are by hash only, so no string comparison of secrets happens.
 */
import { createHash, randomBytes } from "crypto";

import { EXTERNAL_TOKEN_TTL_DAYS } from "@/lib/media/constants";

export const EXTERNAL_TOKEN_BYTES = 32;
export const EXTERNAL_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function generateExternalToken(): string {
  return randomBytes(EXTERNAL_TOKEN_BYTES).toString("base64url");
}

export function hashExternalToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isExternalTokenShape(value: unknown): value is string {
  return typeof value === "string" && EXTERNAL_TOKEN_PATTERN.test(value);
}

/** now + 90 days (renewable). */
export function externalTokenExpiresAt(now: Date = new Date()): Date {
  return new Date(now.getTime() + EXTERNAL_TOKEN_TTL_DAYS * DAY_MS);
}

export function buildExternalUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/external/${token}`;
}

export type ExternalParticipantStatus = "active" | "revoked" | "expired";

/** revoked wins over expired; expiry is exclusive (expiresAt ≤ now = expired); a missing / invalid expiry is expired (fail closed). */
export function externalParticipantStatus(
  participant: { tokenExpiresAt: Date | string; revokedAt?: Date | string | null },
  now: Date = new Date()
): ExternalParticipantStatus {
  if (participant.revokedAt) return "revoked";
  if (!(new Date(participant.tokenExpiresAt).getTime() > now.getTime())) return "expired";
  return "active";
}
