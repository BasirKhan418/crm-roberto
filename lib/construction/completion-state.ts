/**
 * M07/B6: the completion-report state machine (pure, client-safe, 100 % branch coverage).
 *
 *   draft ──send_remote──▶ sent ──sign_remote──▶ signed (terminal, never altered)
 *     │                     │  └──refuse_remote──▶ refused
 *     │                     └──send_remote (resend: new token, the old one stops working)
 *     └──sign_onsite──▶ signed            (sent ──sign_onsite──▶ signed as well: the customer is on site after all)
 *   sent | refused ──new_version──▶ previous becomes "superseded", a version+1 draft is created
 *   signed ──new_version──▶ previous STAYS "signed" (a correction references it; the signed PDF never changes)
 *
 * Only a draft is editable. A signed report answers "immutable" to every content change. Reservations of a signed
 * report can be resolved (the signed PDF is not changed).
 */
import type { CompletionStatus } from "@/lib/construction/constants";

export type CompletionAction = "edit" | "send_remote" | "sign_onsite" | "sign_remote" | "refuse_remote" | "new_version" | "resolve_reservation";

export type CompletionTransition =
  | { ok: true; next: CompletionStatus }
  | { ok: false; error: "immutable" | "invalid_transition" };

const TABLE: Record<CompletionAction, Partial<Record<CompletionStatus, CompletionStatus>>> = {
  edit: { draft: "draft" },
  send_remote: { draft: "sent", sent: "sent" },
  sign_onsite: { draft: "signed", sent: "signed" },
  sign_remote: { sent: "signed" },
  refuse_remote: { sent: "refused" },
  // `next` = what the PREVIOUS version becomes.
  new_version: { sent: "superseded", refused: "superseded", signed: "signed" },
  resolve_reservation: { signed: "signed" },
};

/** Actions that change a report's content or state; on a signed report they answer "immutable". */
const CONTENT_ACTIONS = new Set<CompletionAction>(["edit", "send_remote", "sign_onsite", "sign_remote", "refuse_remote"]);

export function completionTransition(status: CompletionStatus, action: CompletionAction): CompletionTransition {
  const next = TABLE[action][status];
  if (next) return { ok: true, next };
  if (status === "signed" && CONTENT_ACTIONS.has(action)) return { ok: false, error: "immutable" };
  return { ok: false, error: "invalid_transition" };
}

/** Statuses from which `action` is allowed (for atomic conditional updates: `status: { $in: … }`). */
export function completionSourceStatuses(action: CompletionAction): CompletionStatus[] {
  return Object.keys(TABLE[action]) as CompletionStatus[];
}

export type RemoteLinkState = "usable" | "expired" | "decided" | "closed";

/**
 * Public link state (codes mirror app/api/sign/[token]): usable → 200; decided (signed / refused) → 409; closed
 * (superseded or back to draft: the link was replaced) and expired → 410. Expiry is exclusive and fails closed
 * (a missing or invalid expiry is expired).
 */
export function remoteLinkState(report: { status: CompletionStatus; tokenExpiresAt?: Date | string | null }, now: Date = new Date()): RemoteLinkState {
  if (report.status === "signed" || report.status === "refused") return "decided";
  if (report.status !== "sent") return "closed";
  const expiresAt = report.tokenExpiresAt ? new Date(report.tokenExpiresAt).getTime() : Number.NaN;
  if (!(expiresAt > now.getTime())) return "expired";
  return "usable";
}
