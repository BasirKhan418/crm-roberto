/**
 * Client spec 21 Dec 2026 §2 (AO): what the company does with a tender it received — the information typed at import
 * (§2.2), the answer with the priced original document (§2.4) and what the general contractor decided (§2.5).
 * Client-safe (no server imports): shared by the model, the validators, the routes and the screens.
 */
import { TENDER_ALLOWED_MIME_TYPES, TENDER_MAX_UPLOAD_BYTES } from "@/lib/tenders/constants";

/** §2.5: Reçu → En chiffrage → Répondu → Accepté / Refusé / Sans suite (next to the extraction status). */
export const TENDER_RESPONSE_STATUSES = ["received", "pricing", "answered", "accepted", "refused", "no_follow_up"] as const;
export type TenderResponseStatus = (typeof TENDER_RESPONSE_STATUSES)[number];

/** The statuses that close the tender (no more pricing). */
export const TENDER_CLOSED_STATUSES: readonly TenderResponseStatus[] = ["accepted", "refused", "no_follow_up"];

/** §2.5 « Marquer comme accepté »: how the general contractor said yes. */
export const TENDER_ACCEPT_CHANNELS = ["phone", "email", "on_site", "written_order"] as const;
export type TenderAcceptChannel = (typeof TENDER_ACCEPT_CHANNELS)[number];

/** §2.2 attachments (plans, specifications, datasheets…): what a general contractor usually sends. */
export const TENDER_ATTACHMENT_MIME_TYPES = [
  ...TENDER_ALLOWED_MIME_TYPES,
  "application/msword",
  "application/zip",
  "application/x-zip-compressed",
  "image/vnd.dwg",
  "application/acad",
  "application/dxf",
  "application/octet-stream",
] as const;
export const TENDER_ATTACHMENT_MAX_BYTES = Math.max(TENDER_MAX_UPLOAD_BYTES, 50 * 1024 * 1024);
export const TENDER_ATTACHMENTS_MAX = 30;
export const TENDER_ATTACHMENT_KINDS = ["plan", "datasheet", "acceptance", "other"] as const;
export type TenderAttachmentKind = (typeof TENDER_ATTACHMENT_KINDS)[number];

/** Copies typed at import (2–4 in practice; the cap is technical). */
export const TENDER_CC_MAX = 20;

/** Days before the submission deadline when the creator and the admins are reminded (AO2). */
export const TENDER_DEADLINE_REMINDER_DAYS = [3, 1] as const;

export type TenderAttachmentView = {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: TenderAttachmentKind;
  rowId: string | null;
  uploadedAt: string | null;
};

export type TenderResponseInfo = {
  senderEmail: string | null;
  senderName: string | null;
  senderPhone: string | null;
  senderClientId: string | null;
  senderSupplierId: string | null;
  ccEmails: string[];
  contact: { name: string | null; email: string | null; phone: string | null };
  projectReference: string | null;
  siteLocation: string | null;
  lot: string | null;
  /** YYYY-MM-DD */
  submissionDeadline: string | null;
  /** YYYY-MM-DD */
  plannedStartDate: string | null;
};

export const EMPTY_TENDER_RESPONSE_INFO: TenderResponseInfo = {
  senderEmail: null,
  senderName: null,
  senderPhone: null,
  senderClientId: null,
  senderSupplierId: null,
  ccEmails: [],
  contact: { name: null, email: null, phone: null },
  projectReference: null,
  siteLocation: null,
  lot: null,
  submissionDeadline: null,
  plannedStartDate: null,
};

/**
 * Tenders imported before the response workflow have no responseStatus: one turned into a quote counts as accepted
 * (it was won), the others as received.
 */
export function effectiveResponseStatus(tender: { responseStatus?: string | null; quoteId?: unknown }): TenderResponseStatus {
  const stored = tender.responseStatus;
  if (stored && (TENDER_RESPONSE_STATUSES as readonly string[]).includes(stored)) return stored as TenderResponseStatus;
  return tender.quoteId ? "accepted" : "received";
}

/** Allowed manual moves (the CRM never decides: every move is a click of the user). */
export function canMoveResponseStatus(from: TenderResponseStatus, to: TenderResponseStatus): boolean {
  if (from === to) return false;
  switch (to) {
    case "received":
      return false;
    case "pricing":
      return from === "received" || from === "answered";
    case "answered":
      return from === "received" || from === "pricing";
    case "accepted":
    case "refused":
    case "no_follow_up":
      // Closed from any open state (a general contractor may answer before the offer is sent). A closed tender stays
      // closed, except refused / no follow-up → accepted (the general contractor came back to the company).
      return !TENDER_CLOSED_STATUSES.includes(from) || ((from === "refused" || from === "no_follow_up") && to === "accepted");
  }
}

/** Whole days from `today` (YYYY-MM-DD) to `deadline` (YYYY-MM-DD); negative once past. */
export function daysUntil(today: string, deadline: string): number {
  const toUtc = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return Math.round((toUtc(deadline) - toUtc(today)) / 86_400_000);
}
