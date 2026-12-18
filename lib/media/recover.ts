/**
 * Client report 18 Dec 2026 I13: a photo must never stay "processing" for ever because the background worker
 * (workers/project-media-worker.ts) or its queue is down.
 *
 * When the journal or the Photos tab is read, the items that are stuck are taken over by the web process:
 *   - "pending" for more than MEDIA_STALE_PENDING_MS (the worker had its chance), or
 *   - "failed" with the queueUnavailable error (the job was never queued).
 * At most MEDIA_RECOVERY_BATCH items per read. An item is CLAIMED with one atomic update (recoveryAt), so two requests
 * (or two web instances) never process the same item together; a claim is retried after MEDIA_RECOVERY_RETRY_MS.
 * The processing itself (lib/media/process.ts) is idempotent and only writes while the item is still "pending", so a
 * worker that wakes up at the same moment does no harm. The work runs after the response (Next.js after()).
 */
import mongoose from "mongoose";

import ProjectMedia from "@/db/models/ProjectMedia";
import { createI18nKey } from "@/lib/i18n/messages";
import { processProjectMedia } from "@/lib/media/process";
import { MEDIA_QUEUE_UNAVAILABLE, runMediaJobInProcess } from "@/lib/media/schedule";

export const MEDIA_STALE_PENDING_MS = 2 * 60 * 1000;
export const MEDIA_RECOVERY_RETRY_MS = 10 * 60 * 1000;
export const MEDIA_RECOVERY_BATCH = 3;

type ObjectIdT = mongoose.Types.ObjectId;

export type RecoverableMedia = {
  _id: unknown;
  kind?: string | null;
  processingStatus?: string | null;
  processingError?: string | null;
  original?: { storageKey?: string | null } | null;
  recoveryAt?: Date | string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
};

const time = (value: Date | string | null | undefined) => (value ? new Date(value).getTime() : NaN);
const QUEUE_UNAVAILABLE_KEY = createI18nKey(MEDIA_QUEUE_UNAVAILABLE);

/** Why an item should be taken over by the web process now, or null. Pure. */
export function mediaRecoveryReason(item: RecoverableMedia, now: number): "stalePending" | "queueUnavailable" | null {
  if (!item.original?.storageKey || item.kind === "comment") return null;
  const claimed = time(item.recoveryAt);
  if (Number.isFinite(claimed) && now - claimed < MEDIA_RECOVERY_RETRY_MS) return null;
  if (item.processingStatus === "failed") return item.processingError === QUEUE_UNAVAILABLE_KEY ? "queueUnavailable" : null;
  if (item.processingStatus !== "pending") return null;
  const since = time(item.updatedAt ?? item.createdAt);
  // An item without dates is treated as old (never left stuck).
  return !Number.isFinite(since) || now - since >= MEDIA_STALE_PENDING_MS ? "stalePending" : null;
}

/** The items of `rows` to take over, oldest first, at most `limit`. Pure. */
export function selectRecoverableMedia<T extends RecoverableMedia>(rows: readonly T[], now: number, limit = MEDIA_RECOVERY_BATCH): T[] {
  return rows
    .filter((row) => mediaRecoveryReason(row, now) !== null)
    .sort((a, b) => (time(a.createdAt) || 0) - (time(b.createdAt) || 0))
    .slice(0, Math.max(0, limit));
}

/**
 * Claims one stuck item for this process; false when another request already has it or it is no longer stuck.
 * A "failed (queueUnavailable)" item goes back to "pending" in the same update.
 */
export async function claimMediaForRecovery(params: { companyId: ObjectIdT; mediaId: ObjectIdT; now: Date }): Promise<boolean> {
  const retryBefore = new Date(params.now.getTime() - MEDIA_RECOVERY_RETRY_MS);
  const staleBefore = new Date(params.now.getTime() - MEDIA_STALE_PENDING_MS);
  const result = await ProjectMedia.updateOne(
    {
      _id: params.mediaId,
      companyId: params.companyId,
      deletedAt: null,
      $and: [
        { $or: [{ recoveryAt: null }, { recoveryAt: { $exists: false } }, { recoveryAt: { $lt: retryBefore } }] },
        { $or: [{ processingStatus: "pending", updatedAt: { $lte: staleBefore } }, { processingStatus: "failed", processingError: QUEUE_UNAVAILABLE_KEY }] },
      ],
    },
    { $set: { recoveryAt: params.now, processingStatus: "pending", processingError: null } }
  );
  return result.modifiedCount === 1;
}

/**
 * Takes over the stuck items of `rows` (already loaded by the caller: no extra read when nothing is stuck) and
 * processes them in this process after the response. Never throws; returns the ids that were claimed.
 */
export async function recoverStuckMedia(params: { companyId: ObjectIdT | string; rows: readonly RecoverableMedia[]; now?: Date; limit?: number }): Promise<string[]> {
  const now = params.now ?? new Date();
  const candidates = selectRecoverableMedia(params.rows, now.getTime(), params.limit);
  if (candidates.length === 0) return [];
  const companyId = typeof params.companyId === "string" ? new mongoose.Types.ObjectId(params.companyId) : params.companyId;
  const claimed: string[] = [];
  for (const row of candidates) {
    try {
      const mediaId = new mongoose.Types.ObjectId(String(row._id));
      if (!(await claimMediaForRecovery({ companyId, mediaId, now }))) continue;
      claimed.push(String(mediaId));
      runMediaJobInProcess(String(mediaId), () => processProjectMedia({ companyId: String(companyId), mediaId: String(mediaId), finalAttempt: true }));
    } catch (error) {
      console.error("[project-media:recover]", String(row._id), error);
    }
  }
  return claimed;
}

/**
 * The queue refused the job when the item was created (lib/media/schedule.ts marked it failed / queueUnavailable):
 * process it in the web process right away instead of waiting for a manager's retry.
 */
export async function recoverUnqueuedMedia(params: { companyId: ObjectIdT | string; mediaId: string; now?: Date }): Promise<boolean> {
  const claimed = await recoverStuckMedia({
    companyId: params.companyId,
    rows: [{ _id: params.mediaId, kind: "photo", processingStatus: "failed", processingError: QUEUE_UNAVAILABLE_KEY, original: { storageKey: "x" } }],
    now: params.now,
    limit: 1,
  });
  return claimed.length === 1;
}
