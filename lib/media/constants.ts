/**
 * M06 §4.2 / §4.3: project media, threads, messages, external participants and usage. Enum values are append-only.
 * Kept free of mongoose so client components can import them.
 */
export const PROJECT_MEDIA_KINDS = ["photo", "video", "document", "comment"] as const;
export type ProjectMediaKind = (typeof PROJECT_MEDIA_KINDS)[number];

export const PROJECT_MEDIA_PHASES = ["before", "during", "after"] as const;
export type ProjectMediaPhase = (typeof PROJECT_MEDIA_PHASES)[number];

export const PROJECT_MEDIA_CATEGORIES = [
  "progress",
  "defect",
  "incident",
  "unexpected",
  "delivery",
  "document",
  "other",
  // Garages (automotive requirements §10): the stages of a vehicle in the workshop.
  "reception",
  "existing_damage",
  "accident_damage",
  "diagnosis",
  "during_repair",
  "additional_defect",
  "after_repair",
  "final_qc",
] as const;
export type ProjectMediaCategory = (typeof PROJECT_MEDIA_CATEGORIES)[number];

/** The categories of building trades and other non-garage trades. */
export const GENERAL_MEDIA_CATEGORIES: readonly ProjectMediaCategory[] = ["progress", "defect", "incident", "unexpected", "delivery", "document", "other"];

/** The categories offered to garages (requirements §10), in the order of a repair, then documents and other. */
export const GARAGE_MEDIA_CATEGORIES: readonly ProjectMediaCategory[] = [
  "reception",
  "existing_damage",
  "accident_damage",
  "diagnosis",
  "during_repair",
  "additional_defect",
  "after_repair",
  "final_qc",
  "document",
  "other",
];

/** The categories a company works with (stored values of the other list stay readable). */
export function mediaCategoriesFor(params: { garage: boolean }): readonly ProjectMediaCategory[] {
  return params.garage ? GARAGE_MEDIA_CATEGORIES : GENERAL_MEDIA_CATEGORIES;
}

/**
 * Categories that notify the project managers when a media item is added (M06 B5.6). Garages: an additional defect
 * found during the repair (requirements §8: "notify manager").
 */
export const ALERT_MEDIA_CATEGORIES: readonly ProjectMediaCategory[] = ["defect", "incident", "unexpected", "additional_defect"];

export const MEDIA_PROCESSING_STATUSES = ["pending", "ready", "failed"] as const;
export type MediaProcessingStatus = (typeof MEDIA_PROCESSING_STATUSES)[number];

export const PROJECT_MEDIA_TITLE_MAX = 200;
export const PROJECT_MEDIA_COMMENT_MAX = 4000;

export const THREAD_VISIBILITIES = ["internal", "external"] as const;
export type ThreadVisibility = (typeof THREAD_VISIBILITIES)[number];
export const THREAD_TITLE_MAX = 160;

export const MESSAGE_AUTHOR_TYPES = ["user", "external", "system"] as const;
export type MessageAuthorType = (typeof MESSAGE_AUTHOR_TYPES)[number];

export const MESSAGE_KINDS = ["text", "file", "voice", "video", "system"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
export const MESSAGE_BODY_MAX = 8000;

export const TRANSCRIPT_STATUSES = ["none", "pending", "ready", "failed"] as const;
export type TranscriptStatus = (typeof TRANSCRIPT_STATUSES)[number];

export const EXTERNAL_PARTICIPANT_ROLES = ["customer", "owner", "project_manager", "architect", "engineering_office", "supplier", "subcontractor", "other"] as const;
export type ExternalParticipantRole = (typeof EXTERNAL_PARTICIPANT_ROLES)[number];
export const EXTERNAL_PARTICIPANT_NAME_MAX = 140;
/** A magic link is valid for 90 days, renewable (M06 §4.3). */
export const EXTERNAL_TOKEN_TTL_DAYS = 90;

/** CompanySettings.media defaults (M06 §4.2). */
export const DEFAULT_MEDIA_SETTINGS = { keepGps: false, maxUploadMb: 25 } as const;

/** Company.quotas defaults until M09 entitlements (M06 §4.3). 0 = the option is off even when its flag is on. */
export const DEFAULT_COMPANY_QUOTAS = { storageGb: 10, voiceMinutesPerMonth: 0, videoGbPerMonth: 0, transcriptionMinutesPerMonth: 0 } as const;
export type CompanyQuotas = { storageGb: number; voiceMinutesPerMonth: number; videoGbPerMonth: number; transcriptionMinutesPerMonth: number };
export const COMPANY_QUOTA_KEYS = ["storageGb", "voiceMinutesPerMonth", "videoGbPerMonth", "transcriptionMinutesPerMonth"] as const;

/** Absolute per-file ceiling of the media and chat areas (videos); images/documents follow maxUploadMb. */
export const MEDIA_MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

const OFFICE_MIME_TYPES = [
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
] as const;

export const MEDIA_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;
export const MEDIA_VIDEO_MIME_TYPES = ["video/mp4", "video/quicktime"] as const;
/** Voice notes: Chrome records audio/webm, iOS Safari audio/mp4 (M06 §9). */
export const CHAT_AUDIO_MIME_TYPES = ["audio/webm", "audio/mp4", "audio/mpeg", "audio/ogg"] as const;

/** M06 B5.1 allow-list of the project media presign route. */
export const MEDIA_ALLOWED_MIME_TYPES = [...MEDIA_IMAGE_MIME_TYPES, ...MEDIA_VIDEO_MIME_TYPES, "application/pdf", ...OFFICE_MIME_TYPES] as const;
/** M06 B6 chat attachments: the media list plus voice notes. */
export const CHAT_ALLOWED_MIME_TYPES = [...MEDIA_ALLOWED_MIME_TYPES, ...CHAT_AUDIO_MIME_TYPES] as const;
