/**
 * M06/F3: pure, client-safe helpers of the media uploader (components/projects/media/MediaUploader.tsx).
 * No crypto / mongoose import (lib/media/upload-rules.ts imports lib/media/keys.ts, which needs node:crypto), so the
 * allow-list comes from lib/media/constants.ts. Unit-tested in tests/unit/media/ui-upload.test.ts.
 */
import { createI18nKey as i18nKey } from '@/lib/i18n/messages';
import {
  MEDIA_ALLOWED_MIME_TYPES,
  MEDIA_IMAGE_MIME_TYPES,
  MEDIA_VIDEO_MIME_TYPES,
  type ProjectMediaCategory,
  type ProjectMediaPhase,
} from '@/lib/media/constants';
import { formatBytes, secondsToMinutes, type UsageLocale } from '@/lib/usage/format';
import { createProjectMediaSchema, updateProjectMediaSchema, type CreateProjectMediaInput } from '@/validators/project-media.schema';

/** Accept attribute of the plain picker (M06 §6 F3); the camera button has its own input (M05-D34). */
export const MEDIA_PICKER_ACCEPT = 'image/*,video/*,application/pdf';
export const MEDIA_CAMERA_ACCEPT = 'image/*';

/** Parallel uploads: one at a time on phones (memory, flaky networks), two on desktop (M06 §6 F3). */
export function uploadConcurrency(isPhone: boolean): number {
  return isPhone ? 1 : 2;
}

const EXTENSION_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  qt: 'video/quicktime',
  pdf: 'application/pdf',
};

/**
 * Declared type of a picked file: the browser's type (lower-cased), else from the extension (iOS often leaves HEIC
 * untyped, and some Android pickers report "" for videos). Unknown → application/octet-stream (refused locally).
 */
export function mediaMimeType(file: { name: string; type: string }): string {
  const type = (file.type || '').trim().toLowerCase();
  if (type) return type;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_TYPES[extension] ?? 'application/octet-stream';
}

export type UploadFileKind = 'photo' | 'video' | 'document';

/** The `kind` sent to /media/presign: images are photos, videos are videos, everything else a document. */
export function mediaKindForMime(mimeType: string): UploadFileKind {
  const type = mimeType.toLowerCase();
  if ((MEDIA_IMAGE_MIME_TYPES as readonly string[]).includes(type)) return 'photo';
  if ((MEDIA_VIDEO_MIME_TYPES as readonly string[]).includes(type)) return 'video';
  return 'document';
}

/** Local allow-list check (same list as the presign route); the server still decides on size and quota. */
export function isAcceptedMediaType(mimeType: string): boolean {
  return (MEDIA_ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType.toLowerCase());
}

export type UploadStatus = 'queued' | 'uploading' | 'saving' | 'done' | 'failed';

/**
 * A draft token lives 300 s (lib/media/upload-rules.ts MEDIA_PRESIGN_EXPIRES_SECONDS). A retry of a file whose bytes
 * are already stored only repeats the finalisation while the token is still safely valid (≤ 240 s old); after that
 * the whole upload restarts with a new presign.
 */
export const DRAFT_REUSE_MS = 240_000;
export function canReuseDraft(draft: { signedAt: number; uploaded: boolean } | null, now: number): boolean {
  return Boolean(draft && draft.uploaded && now - draft.signedAt >= 0 && now - draft.signedAt <= DRAFT_REUSE_MS);
}

/** The 402 body of M06-D9 (`quotaExceededResponse`). */
export type QuotaFailure = { metric: string; quota: number; used: number };

export function readQuotaFailure(body: unknown): QuotaFailure | null {
  if (!body || typeof body !== 'object') return null;
  const value = body as Record<string, unknown>;
  if (typeof value.metric !== 'string' || typeof value.quota !== 'number' || typeof value.used !== 'number') return null;
  return { metric: value.metric, quota: value.quota, used: value.used };
}

/** "used" and "limit" of a quota failure in the metric's unit (bytes → "1.5 GB", seconds → minutes). */
export function quotaNumbers(failure: QuotaFailure, locale: UsageLocale): { used: string; limit: string } {
  if (failure.metric === 'voiceSeconds' || failure.metric === 'transcriptionSeconds') {
    return { used: `${secondsToMinutes(failure.used)} min`, limit: `${secondsToMinutes(failure.quota)} min` };
  }
  return { used: formatBytes(failure.used, locale), limit: formatBytes(failure.quota, locale) };
}

/**
 * Capture-time hint sent with a photo or video (the EXIF date read by the processor wins): the file's lastModified
 * when it is a plausible past instant, else undefined (the server then falls back to the upload time).
 */
export function captureHint(file: { lastModified?: number }, kind: UploadFileKind, now: number): string | undefined {
  if (kind === 'document') return undefined;
  const value = file.lastModified;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > now + 60_000) return undefined;
  return new Date(value).toISOString();
}

/** Problem reports (/field "Report a problem"): only these categories, and the comment is required. */
export const PROBLEM_CATEGORIES: readonly ProjectMediaCategory[] = ["defect", "incident", "unexpected"];

/** Garages: a problem found on the vehicle during the repair (requirements §8) or an incident in the workshop. */
export const GARAGE_PROBLEM_CATEGORIES: readonly ProjectMediaCategory[] = ["additional_defect", "incident"];

export function problemCategoriesFor(garage: boolean): readonly ProjectMediaCategory[] {
  return garage ? GARAGE_PROBLEM_CATEGORIES : PROBLEM_CATEGORIES;
}

/**
 * Details form of the uploader: the API's own field rules (validators/project-media.schema.ts
 * updateProjectMediaSchema: phase, category, workItemId, comment) plus, in problem mode, an alert category and a
 * required comment. Messages are i18n keys.
 */
export function uploaderDetailsSchema(mode: 'standard' | 'problem', garage = false) {
  const problemCategories = problemCategoriesFor(garage);
  return updateProjectMediaSchema.superRefine((value, ctx) => {
    if (mode !== 'problem') return;
    if (!value.category || !problemCategories.includes(value.category)) ctx.addIssue({ code: 'custom', path: ['category'], message: i18nKey('projectMedia.validation.invalidCategory') });
    if (!value.comment) ctx.addIssue({ code: 'custom', path: ['comment'], message: i18nKey('projectMedia.validation.commentRequired') });
  });
}

export type UploaderDetails = { phase: ProjectMediaPhase; category: ProjectMediaCategory; workItemId: string; comment: string };

/**
 * Defaults of the details form: "during" + "progress", or "during" + "defect" for a problem report; garages
 * "during repair", or "additional defect" for a problem report.
 */
export function defaultUploaderDetails(mode: 'standard' | 'problem', garage = false): UploaderDetails {
  const category: ProjectMediaCategory = garage ? (mode === 'problem' ? 'additional_defect' : 'during_repair') : mode === 'problem' ? 'defect' : 'progress';
  return { phase: 'during', category, workItemId: '', comment: '' };
}

/**
 * The details form's values after its resolver: the API schema turns "" into null (comment, workItemId), so the
 * submit handler normalises them back to the form shape before building bodies.
 */
export function normalizeUploaderDetails(raw: { phase?: unknown; category?: unknown; workItemId?: unknown; comment?: unknown }, mode: 'standard' | 'problem', garage = false): UploaderDetails {
  const fallback = defaultUploaderDetails(mode, garage);
  return {
    phase: typeof raw.phase === 'string' ? (raw.phase as ProjectMediaPhase) : fallback.phase,
    category: typeof raw.category === 'string' ? (raw.category as ProjectMediaCategory) : fallback.category,
    workItemId: typeof raw.workItemId === 'string' ? raw.workItemId : '',
    comment: typeof raw.comment === 'string' ? raw.comment : '',
  };
}

/**
 * Body of POST /api/projects/[id]/media for one uploaded file (or a comment-only entry when `file` is null),
 * validated with the API's own schema. Returns the parsed body or the first error per field.
 */
export function buildCreateMediaBody(
  details: UploaderDetails,
  file: { kind: UploadFileKind; storageKey: string; mediaDraftToken: string; capturedAt?: string; location?: { lat: number; lng: number } | null } | null
): { ok: true; body: CreateProjectMediaInput } | { ok: false; errors: Record<string, string> } {
  const raw = {
    kind: file ? file.kind : 'comment',
    phase: details.phase,
    category: details.category,
    workItemId: details.workItemId || null,
    comment: (details.comment ?? '').trim() || null,
    // Client report 18 Dec 2026 I13: a photo made lighter in the browser lost its EXIF block; its GPS position (kept by
    // the server only when the company stores GPS) travels as the location hint instead.
    ...(file ? { storageKey: file.storageKey, mediaDraftToken: file.mediaDraftToken, ...(file.capturedAt ? { capturedAt: file.capturedAt } : {}), ...(file.location ? { location: file.location } : {}) } : {}),
  };
  const parsed = createProjectMediaSchema.safeParse(raw);
  if (parsed.success) return { ok: true, body: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.map(String).join('.') || 'general';
    if (!errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}
