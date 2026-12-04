/**
 * M07/B4: amendment state machine (pure, client-safe, 100 % branch coverage). Allowed transitions (M07 §6 B4):
 *   price        reported → draft            (a manager prices a field report)
 *   edit         reported | draft (stays)    (title, description, lines; prices only with projectFinancials:view)
 *   delete       reported | draft            (soft delete)
 *   send         draft → sent                (number allocated at the first send and kept; token + PDF + email)
 *   accept       sent → accepted             (public token only)
 *   refuse       sent → refused              (public token only)
 *   expire       sent → expired              (daily pass, validUntil passed)
 *   cancel       reported | draft | sent → cancelled (cancelling "sent" invalidates the token)
 *   reopen       expired → draft             (keeps its number; a new send creates a new token)
 * accepted / refused / cancelled are terminal. Anything else → "invalid_transition" (409).
 */
import type { AmendmentStatus } from "@/lib/construction/constants";

export const AMENDMENT_ACTIONS = ["price", "edit", "delete", "send", "accept", "refuse", "expire", "cancel", "reopen"] as const;
export type AmendmentAction = (typeof AMENDMENT_ACTIONS)[number];

export type AmendmentTransition = { ok: true; status: AmendmentStatus } | { ok: false; reason: "invalid_transition" };

export const TERMINAL_AMENDMENT_STATUSES: readonly AmendmentStatus[] = ["accepted", "refused", "cancelled"];

const TRANSITIONS: Record<AmendmentAction, Partial<Record<AmendmentStatus, AmendmentStatus>>> = {
  price: { reported: "draft" },
  edit: { reported: "reported", draft: "draft" },
  delete: { reported: "reported", draft: "draft" },
  send: { draft: "sent" },
  accept: { sent: "accepted" },
  refuse: { sent: "refused" },
  expire: { sent: "expired" },
  cancel: { reported: "cancelled", draft: "cancelled", sent: "cancelled" },
  reopen: { expired: "draft" },
};

export function nextAmendmentStatus(current: AmendmentStatus, action: AmendmentAction): AmendmentTransition {
  const next = TRANSITIONS[action][current];
  return next ? { ok: true, status: next } : { ok: false, reason: "invalid_transition" };
}

export function canAmendmentTransition(current: AmendmentStatus, action: AmendmentAction): boolean {
  return nextAmendmentStatus(current, action).ok;
}

/** Actions possible from a status (UI action bar; the routes still check permissions). */
export function allowedAmendmentActions(current: AmendmentStatus): AmendmentAction[] {
  return AMENDMENT_ACTIONS.filter((action) => canAmendmentTransition(current, action));
}

export function isTerminalAmendmentStatus(status: AmendmentStatus): boolean {
  return TERMINAL_AMENDMENT_STATUSES.includes(status);
}

/** The public link works only while the amendment is "sent" and the token has not expired (fail closed). */
export type PublicAmendmentState = "open" | "expired" | "cancelled" | "decided";

export function publicAmendmentState(
  amendment: { status: AmendmentStatus | string; signing?: { tokenExpiresAt?: Date | string | null; usedAt?: Date | string | null } | null },
  now: Date = new Date()
): PublicAmendmentState {
  if (amendment.status === "accepted" || amendment.status === "refused" || amendment.signing?.usedAt) return "decided";
  if (amendment.status === "cancelled") return "cancelled";
  if (amendment.status !== "sent") return "expired";
  const expiresAt = amendment.signing?.tokenExpiresAt ? new Date(amendment.signing.tokenExpiresAt).getTime() : Number.NaN;
  return expiresAt > now.getTime() ? "open" : "expired";
}
