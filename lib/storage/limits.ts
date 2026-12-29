import { EXPENSE_ALLOWED_MIME_TYPES, EXPENSE_MAX_FILE_SIZE_BYTES } from "@/lib/expenses/upload";
import { createI18nKey } from "@/lib/i18n/messages";
import { TICKET_ALLOWED_MIME_TYPES, TICKET_MAX_FILE_SIZE_BYTES } from "@/lib/tickets/constants";
import { CHAT_ALLOWED_MIME_TYPES, MEDIA_ALLOWED_MIME_TYPES, MEDIA_MAX_UPLOAD_BYTES } from "@/lib/media/constants";
import type { StorageArea } from "@/lib/storage/keys";
import { TENDER_ALLOWED_MIME_TYPES, TENDER_MAX_UPLOAD_BYTES } from "@/lib/tenders/constants";

/** M01/B6: upload limits per storage area (presigned PUT and server-side uploads). */
export const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic"] as const;
const OFFICE_TYPES = [
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "text/plain",
  "text/csv",
] as const;

export type UploadLimit = { allowedContentTypes: readonly string[]; maxBytes: number };

export const UPLOAD_LIMITS: Record<StorageArea, UploadLimit> = {
  expenses: { allowedContentTypes: EXPENSE_ALLOWED_MIME_TYPES, maxBytes: EXPENSE_MAX_FILE_SIZE_BYTES },
  tickets: { allowedContentTypes: TICKET_ALLOWED_MIME_TYPES, maxBytes: TICKET_MAX_FILE_SIZE_BYTES },
  "client-attachments": {
    allowedContentTypes: [...IMAGE_TYPES, "application/pdf", ...OFFICE_TYPES],
    maxBytes: DEFAULT_MAX_UPLOAD_BYTES,
  },
  // Logos are public (PDFs and emails embed them); same types as the profile/onboarding pickers.
  logos: { allowedContentTypes: ["image/jpeg", "image/png", "image/webp", "image/svg+xml"], maxBytes: 5 * 1024 * 1024 },
  catalogue: { allowedContentTypes: [...IMAGE_TYPES, "application/pdf"], maxBytes: DEFAULT_MAX_UPLOAD_BYTES },
  uploads: { allowedContentTypes: [...IMAGE_TYPES, "application/pdf", ...OFFICE_TYPES], maxBytes: DEFAULT_MAX_UPLOAD_BYTES },
  // M03/B4: Business Center documents (private; downloads through /api/documents/[id]/versions/[versionId]/download).
  documents: {
    // Garage sector (§9): imported e-mails (.eml, Outlook .msg) are kept as claim correspondence.
    allowedContentTypes: [...IMAGE_TYPES, "application/pdf", ...OFFICE_TYPES, "application/zip", "image/vnd.dwg", "application/acad", "application/dxf", "message/rfc822", "application/vnd.ms-outlook"],
    maxBytes: DEFAULT_MAX_UPLOAD_BYTES,
  },
  // M04/B2: tender originals (bills of quantities), private; downloads through /api/tenders/[id]/original.
  tenders: { allowedContentTypes: TENDER_ALLOWED_MIME_TYPES, maxBytes: TENDER_MAX_UPLOAD_BYTES },
  // M05/B2: absence attachments (e.g. a sick note), private; owner or absences:manage only (/api/absences/[id]/attachment).
  absences: { allowedContentTypes: ["application/pdf", "image/jpeg", "image/png", "image/heic"], maxBytes: 10 * 1024 * 1024 },
  // M05/B3: checklist photos until M06 media (private; companies/<id>/checklists/…).
  checklists: { allowedContentTypes: ["image/jpeg", "image/png", "image/heic", "image/webp"], maxBytes: 10 * 1024 * 1024 },
  // M06/B5: project media (private). Absolute ceiling 200 MB (videos, only with videoMessages); the per-company
  // CompanySettings.media.maxUploadMb (default 25) is enforced by the presign route on top of this.
  media: { allowedContentTypes: MEDIA_ALLOWED_MIME_TYPES, maxBytes: MEDIA_MAX_UPLOAD_BYTES },
  // M06/B6: project chat attachments, voice notes (audio/webm Chrome, audio/mp4 iOS Safari) and videos (private).
  chat: { allowedContentTypes: CHAT_ALLOWED_MIME_TYPES, maxBytes: MEDIA_MAX_UPLOAD_BYTES },
  // M06/B4: purchase-order PDFs rendered by the server (private; downloads through /api/purchase-orders/[id]/pdf).
  "purchase-orders": { allowedContentTypes: ["application/pdf"], maxBytes: 10 * 1024 * 1024 },
  // Client spec 21 Dec 2026 §5.3: supplier offers (PDF or a photo of it), read on the price request card.
  "price-requests": { allowedContentTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"], maxBytes: 20 * 1024 * 1024 },
  // M07/B4, B6: amendment and completion-report PDFs and signature images, written by the server only (private;
  // keys from lib/construction/keys.ts, downloads through the amendment / completion routes, 302 ≤ 300 s).
  amendments: { allowedContentTypes: ["application/pdf", "image/png"], maxBytes: 20 * 1024 * 1024 },
  completion: { allowedContentTypes: ["application/pdf", "image/png"], maxBytes: 40 * 1024 * 1024 },
  // Garage sector: vehicle reception reports (PDF + customer signature), written by the server only (private).
  garage: { allowedContentTypes: ["application/pdf", "image/png"], maxBytes: 40 * 1024 * 1024 },
  // Human resources (29 Dec 2026): employee files (private; downloads through /api/hr/… only, never the documents module).
  hr: { allowedContentTypes: [...IMAGE_TYPES, "application/pdf", ...OFFICE_TYPES], maxBytes: DEFAULT_MAX_UPLOAD_BYTES },
  // Client report 29 Dec 2026: originals put back in Settings → Files, any type a module accepts. Working copies: deleted
  // once recognised, never served from here.
  restore: { allowedContentTypes: [...new Set<string>([...IMAGE_TYPES, "image/svg+xml", "image/heif", "application/pdf", ...OFFICE_TYPES, "application/zip", "image/vnd.dwg", "application/acad", "application/dxf", "message/rfc822", "application/vnd.ms-outlook", ...TENDER_ALLOWED_MIME_TYPES, ...MEDIA_ALLOWED_MIME_TYPES, ...CHAT_ALLOWED_MIME_TYPES])], maxBytes: MEDIA_MAX_UPLOAD_BYTES },
  // Support requests: screenshots attached to the email sent to FEEDBACK_NOTIFY_EMAILS (private).
  feedback: { allowedContentTypes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"], maxBytes: 10 * 1024 * 1024 },
};

export type UploadValidation =
  | { ok: true }
  | { ok: false; reason: "content_type" | "size_missing" | "size"; message: string };

/** Checks a declared upload against the area's allow-list and size limit. Messages are i18n keys. */
export function validateUpload(params: {
  area: StorageArea;
  contentType: string | null | undefined;
  sizeBytes: number | null | undefined;
}): UploadValidation {
  const limit = UPLOAD_LIMITS[params.area];
  const contentType = String(params.contentType ?? "").trim().toLowerCase();
  if (!contentType || !limit.allowedContentTypes.includes(contentType)) {
    return { ok: false, reason: "content_type", message: createI18nKey("validation.fileTypeNotAllowed") };
  }
  const size = Number(params.sizeBytes);
  if (params.sizeBytes === null || params.sizeBytes === undefined || !Number.isFinite(size) || size <= 0) {
    return { ok: false, reason: "size_missing", message: createI18nKey("validation.fileSizeRequired") };
  }
  if (size > limit.maxBytes) {
    return { ok: false, reason: "size", message: createI18nKey("validation.fileTooLarge") };
  }
  return { ok: true };
}
