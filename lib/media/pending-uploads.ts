/**
 * Client report 17 Dec 2026 I13/R27: a form that embeds the media uploader (site journal report) uploads the files
 * still queued in the uploader BEFORE it saves, then saves with the ids of the media just created. A file that could
 * not be uploaded blocks the save with an error naming it: no file may stay "queued" after a successful save.
 * Pure (no React, no fetch): unit tested in tests/unit/media/pending-uploads.test.ts.
 */

/** Result of MediaUploaderHandle.uploadPending(). */
export type PendingUploadOutcome = {
  /** Media created by this run (kept by the caller even when another file failed). */
  mediaIds: string[];
  /** Names of the files that are still not uploaded (failed or refused). */
  failedNames: string[];
  /** A blocking problem with the shared details (phase / category / work item / comment), already translated. */
  error: string | null;
};

export const NO_PENDING_UPLOAD: PendingUploadOutcome = { mediaIds: [], failedNames: [], error: null };

export type UploadThenSaveResult<T> =
  | { status: "saved"; mediaIds: string[]; result: T }
  | { status: "uploadFailed"; mediaIds: string[]; failedNames: string[]; error: string | null };

const unique = (ids: readonly string[]) => [...new Set(ids)];

/**
 * Uploads the pending files (when there is an uploader), merges the created media ids into `mediaIds` (order kept,
 * no duplicates) and calls `save` with the merged ids. When a file failed, `save` is NOT called.
 */
export async function uploadPendingThenSave<T>(params: {
  mediaIds: readonly string[];
  uploadPending: (() => Promise<PendingUploadOutcome>) | null | undefined;
  save: (mediaIds: string[]) => Promise<T>;
}): Promise<UploadThenSaveResult<T>> {
  const outcome = params.uploadPending ? await params.uploadPending() : NO_PENDING_UPLOAD;
  const mediaIds = unique([...params.mediaIds, ...outcome.mediaIds]);
  if (outcome.failedNames.length > 0 || outcome.error) {
    return { status: "uploadFailed", mediaIds, failedNames: outcome.failedNames, error: outcome.error };
  }
  return { status: "saved", mediaIds, result: await params.save(mediaIds) };
}

// ── Client report 18 Dec 2026 I13: no file may be lost between the uploader and the report ──────────────────────

/** The part of an upload chip the gating needs. */
export type PendingChip = { id: string; name: string; status: "queued" | "uploading" | "saving" | "done" | "failed" };

/**
 * Uploads everything the uploader still holds, for a parent form that is about to save:
 *  1. waits for the uploads ALREADY running (a per-file "Retry" clicked just before "Save"): the save can never
 *     overtake them, and the media they create are part of the result;
 *  2. reads the chips again (their latest status) and uploads every file that is not done;
 *  3. reads the chips once more: ANY file that is still not "done" (failed, refused, or skipped for any reason) is
 *     named in `failedNames`, which blocks the save (uploadPendingThenSave). Nothing is removed from the list here.
 * `invalidDetails` (phase / category / comment of the uploader) is checked after step 1, only when a file is waiting.
 */
export async function uploadAllPending<C extends PendingChip>(params: {
  /** Waits for the runs in flight; resolves with the media ids they created. */
  settleInFlight: () => Promise<string[]>;
  /** Latest chips of the uploader (never a render snapshot). */
  chips: () => readonly C[];
  /** Translated problem with the shared details, or null when they are valid. */
  invalidDetails: () => string | null;
  run: (targets: C[]) => Promise<{ mediaIds: string[] }>;
}): Promise<PendingUploadOutcome> {
  const notDone = () => params.chips().filter((chip) => chip.status !== "done");
  const mediaIds = [...(await params.settleInFlight())];
  const targets = notDone();
  if (targets.length === 0) return { mediaIds: unique(mediaIds), failedNames: [], error: null };
  const error = params.invalidDetails();
  if (error) return { mediaIds: unique(mediaIds), failedNames: targets.map((chip) => chip.name), error };
  const result = await params.run(targets);
  mediaIds.push(...result.mediaIds);
  // A run started meanwhile by someone else (should not happen: the buttons are disabled) is awaited too.
  mediaIds.push(...(await params.settleInFlight()));
  return { mediaIds: unique(mediaIds), failedNames: notDone().map((chip) => chip.name), error: null };
}

/**
 * How many photos of a report form would be lost if the panel closed now: files picked but not uploaded
 * (`pendingFiles`) plus media uploaded in this session that the report was not saved with (`unsavedMedia`).
 */
export function unsavedPhotoCount(params: { pendingFiles: number; mediaIds: readonly string[]; savedMediaIds: readonly string[] }): number {
  const saved = new Set(params.savedMediaIds);
  const unsavedMedia = params.mediaIds.filter((id) => !saved.has(id)).length;
  return Math.max(0, params.pendingFiles) + unsavedMedia;
}
