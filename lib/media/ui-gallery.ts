/**
 * M06/F3: pure, client-safe helpers of the project Photos tab (grouping, tile sizes, before/after compare, delete
 * rule mirror). Unit-tested in tests/unit/media/ui-gallery.test.ts.
 */
import { zonedDay } from '@/lib/calendar/view';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import type { MediaProcessingStatus, ProjectMediaCategory, ProjectMediaKind, ProjectMediaPhase } from '@/lib/media/constants';
import { BUSINESS_TIME_ZONE } from '@/lib/tasks/dates';

/** Client shape of GET /api/projects/[id]/media items (db/repository/project-media.ts ProjectMediaView). */
export type MediaItem = {
  _id: string;
  projectId: string;
  workItemId: string | null;
  kind: ProjectMediaKind;
  phase: ProjectMediaPhase;
  category: ProjectMediaCategory;
  title: string | null;
  comment: string | null;
  file: { originalName: string | null; mimeType: string | null; sizeBytes: number | null; checksum: string | null; width: number | null; height: number | null } | null;
  thumbnail: { width: number | null; height: number | null } | null;
  hasThumbnail: boolean;
  hasDisplay: boolean;
  /** Client report 18 Dec 2026 I13: urls.display / urls.thumb show the ORIGINAL (renditions not ready or failed). */
  preview?: boolean;
  urls: { original: string | null; display: string | null; thumb: string | null };
  processingStatus: MediaProcessingStatus;
  processingError: string | null;
  capturedAt: string | null;
  location?: { lat: number; lng: number; accuracyM: number | null } | null;
  uploadedBy: { _id: string; name: string | null };
  sharedExternally: boolean;
  linkedAmendmentId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/** Luxembourg day ("YYYY-MM-DD") of an ISO instant, or null for a missing / invalid value. */
export function luxembourgDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : zonedDay(date);
}

/**
 * Consecutive groups by Luxembourg day of `at(item)`, in the input order (the API already sorts newest first).
 * Items without a date go to a trailing "unknown" group (day null).
 */
export function groupByLuxembourgDay<T>(items: readonly T[], at: (item: T) => string | null | undefined): Array<{ day: string | null; items: T[] }> {
  const groups: Array<{ day: string | null; items: T[] }> = [];
  const undated: T[] = [];
  for (const item of items) {
    const day = luxembourgDay(at(item));
    if (!day) {
      undated.push(item);
      continue;
    }
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  if (undated.length > 0) groups.push({ day: null, items: undated });
  return groups;
}

/** Removes duplicates by _id (pages can overlap when an item is added between two page loads), first wins. */
export function uniqueById<T extends { _id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item._id) ? false : (seen.add(item._id), true)));
}

export const THUMB_FALLBACK_PX = 400;

/**
 * Intrinsic width/height attributes of a grid thumbnail (avoid layout shift): the stored thumbnail size when known,
 * else the original's aspect fitted in 400 px, else a 400 × 400 square.
 */
export function thumbDimensions(item: Pick<MediaItem, 'thumbnail' | 'file'>): { width: number; height: number } {
  const tw = item.thumbnail?.width;
  const th = item.thumbnail?.height;
  if (tw && th && tw > 0 && th > 0) return { width: Math.round(tw), height: Math.round(th) };
  const ow = item.file?.width;
  const oh = item.file?.height;
  if (ow && oh && ow > 0 && oh > 0) {
    const ratio = Math.min(THUMB_FALLBACK_PX / ow, THUMB_FALLBACK_PX / oh, 1);
    return { width: Math.max(1, Math.round(ow * ratio)), height: Math.max(1, Math.round(oh * ratio)) };
  }
  return { width: THUMB_FALLBACK_PX, height: THUMB_FALLBACK_PX };
}

export type TileState = 'image' | 'processing' | 'failed' | 'video' | 'document' | 'comment';

/**
 * What a grid tile shows. Client report 18 Dec 2026 I13: a photo whose original can be shown as it is (`preview`) is an
 * image even while its renditions are pending or failed: never a spinner / warning in place of a visible photo.
 */
export function tileState(item: Pick<MediaItem, 'kind' | 'processingStatus' | 'hasThumbnail' | 'preview'>): TileState {
  if (item.kind === 'comment') return 'comment';
  if (item.kind === 'photo' && item.preview && !item.hasThumbnail) return 'image';
  if (item.processingStatus === 'failed') return 'failed';
  if (item.hasThumbnail) return 'image';
  if (item.processingStatus === 'pending' && item.kind === 'photo') return 'processing';
  if (item.kind === 'video') return 'video';
  return 'document';
}

/** Client report 18 Dec 2026 I13: the journal stops polling a photo that is still pending this long after its upload. */
export const PENDING_POLL_MAX_AGE_MS = 15 * 60 * 1000;

/** True while a recent photo of a report still waits for its renditions (the journal then polls and updates its tiles). */
export function hasRecentPendingPhoto(items: ReadonlyArray<Pick<MediaItem, 'processingStatus' | 'kind' | 'createdAt'>>, now: number): boolean {
  return items.some((item) => {
    if (item.kind === 'comment' || item.processingStatus !== 'pending') return false;
    const created = Date.parse(item.createdAt ?? '');
    return !Number.isFinite(created) || now - created < PENDING_POLL_MAX_AGE_MS;
  });
}

/** True while at least one item still waits for its derivatives (the tab then polls). */
export function hasPendingMedia(items: ReadonlyArray<Pick<MediaItem, 'processingStatus' | 'kind'>>): boolean {
  return items.some((item) => item.kind !== 'comment' && item.processingStatus === 'pending');
}

/**
 * Before/after pair of the item's work item: the newest "before" and newest "after" photo with a display image
 * among the loaded items. null when the item has no work item or one of the phases is missing.
 */
export function beforeAfterPair<T extends Pick<MediaItem, '_id' | 'workItemId' | 'phase' | 'kind' | 'hasDisplay' | 'capturedAt'>>(
  item: Pick<MediaItem, 'workItemId'>,
  items: readonly T[]
): { before: T; after: T } | null {
  if (!item.workItemId) return null;
  const candidates = items.filter((row) => row.workItemId === item.workItemId && row.kind === 'photo' && row.hasDisplay);
  const newest = (phase: ProjectMediaPhase) =>
    candidates
      .filter((row) => row.phase === phase)
      .sort((a, b) => (Date.parse(b.capturedAt ?? '') || 0) - (Date.parse(a.capturedAt ?? '') || 0))[0] ?? null;
  const before = newest('before');
  const after = newest('after');
  return before && after ? { before, after } : null;
}

/** Mirror of db/repository/project-media.ts canDeleteMedia: manager, or the uploader within 24 h of the upload. */
export const OWN_DELETE_WINDOW_MS = 24 * 60 * 60 * 1000;
export function canDeleteMediaItem(params: { canManage: boolean; canCreate: boolean; userId: string | null | undefined; item: Pick<MediaItem, 'uploadedBy' | 'createdAt'>; now: number }): boolean {
  if (params.canManage) return true;
  if (!params.canCreate || !params.userId || params.item.uploadedBy._id !== params.userId) return false;
  const created = Date.parse(params.item.createdAt ?? '');
  return Number.isFinite(created) && params.now - created <= OWN_DELETE_WINDOW_MS;
}

/** Previous / next item ids around `id` in the loaded order (lightbox arrows), null at the ends. */
export function neighbours(ids: readonly string[], id: string): { previous: string | null; next: string | null } {
  const index = ids.indexOf(id);
  if (index < 0) return { previous: null, next: null };
  return { previous: index > 0 ? ids[index - 1] : null, next: index < ids.length - 1 ? ids[index + 1] : null };
}

/** "3 Dec 2026, 14:05" (en) / "3 déc. 2026, 14:05" (fr) in Luxembourg time; "–" for a missing / invalid instant. */
export function formatMediaInstant(locale: TranslationLocale, iso: string | null | undefined): string {
  if (!iso) return '–';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '–';
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: BUSINESS_TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

/** Visible name of an item: its title, else the original file name, else the comment (comment items), else the kind. */
export function mediaTitle(locale: TranslationLocale, item: Pick<MediaItem, 'title' | 'comment' | 'file' | 'kind'>): string {
  return item.title || item.file?.originalName || (item.kind === 'comment' && item.comment ? item.comment.slice(0, 80) : translate(locale, `projectMedia.ui.kinds.${item.kind}`));
}
