/**
 * Garage sector, phase 4 slice 3 (automotive requirements §18): the customer and insurer / expert portal.
 * A portal access is a magic link (32 random bytes, base64url; only the SHA-256 is stored, lib/chat/token.ts):
 * - "customer": a customer sees their vehicles, the progress of their repair orders, their quotes, the additional
 *   work waiting for their approval, their invoices (with the payment link) and their maintenance reminders;
 * - "claim": an insurer or an expert sees one claim and ONLY the documents chosen when the link was made.
 * Internal notes, history comments, diagnosis notes, costs and margins are never exposed.
 */

export const PORTAL_KINDS = ["customer", "claim"] as const;
export type PortalKind = (typeof PORTAL_KINDS)[number];

/** Who a claim access is for. */
export const PORTAL_CLAIM_RECIPIENTS = ["insurer", "expert", "other"] as const;
export type PortalClaimRecipient = (typeof PORTAL_CLAIM_RECIPIENTS)[number];

export const PORTAL_CUSTOMER_DEFAULT_DAYS = 90;
export const PORTAL_CLAIM_DEFAULT_DAYS = 30;
export const PORTAL_MAX_DAYS = 180;
/** Active links per customer or claim (older ones must be revoked first). */
export const PORTAL_ACTIVE_MAX = 10;
export const PORTAL_CLAIM_DOCUMENTS_MAX = 50;
/** Rows of each list shown in the customer portal (most recent first). */
export const PORTAL_LIST_MAX = 30;
/** 60 requests / 10 minutes per IP + token. */
export const PORTAL_RATE_LIMIT = { limit: 60, windowSeconds: 600 } as const;

/** Repair-order steps shown to the customer (garage template keys); other keys show as "in progress". */
export const PORTAL_REPAIR_STEPS = ["scheduled", "received", "diagnosis", "quote_sent", "awaiting_insurance", "waiting_parts", "repairing", "quality_control", "ready", "delivered", "closed"] as const;

export type PortalStatus = "active" | "revoked" | "expired";

/** revoked wins over expired; expiry is exclusive; a missing expiry is expired (fail closed). */
export function portalStatus(access: { expiresAt?: Date | string | null; revokedAt?: Date | string | null }, now: Date = new Date()): PortalStatus {
  if (access.revokedAt) return "revoked";
  const expires = access.expiresAt ? new Date(access.expiresAt).getTime() : Number.NaN;
  if (!Number.isFinite(expires) || expires <= now.getTime()) return "expired";
  return "active";
}

export function portalExpiresAt(days: number, now: Date = new Date()): Date {
  return new Date(now.getTime() + Math.max(1, Math.min(PORTAL_MAX_DAYS, Math.round(days))) * 24 * 60 * 60 * 1000);
}

export function buildPortalUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/portal/${token}`;
}

/** Customer-facing step key: a known garage step, or "in_progress". */
export function portalStepOf(step: string | null | undefined): (typeof PORTAL_REPAIR_STEPS)[number] | "in_progress" {
  return (PORTAL_REPAIR_STEPS as readonly string[]).includes(String(step)) ? (step as (typeof PORTAL_REPAIR_STEPS)[number]) : "in_progress";
}
