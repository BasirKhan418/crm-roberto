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
