/**
 * M07/B4 (M07-D14): daily amendment pass, called from /api/cron/reminders (daily on Vercel and in the scheduler).
 * 1. Expiry: every "sent" amendment whose validity day is before today (Luxembourg; validUntil is stored as the
 *    day's 00:00 UTC, the link works until the end of that day) → "expired". One conditional updateMany on the
 *    status, so running the pass twice changes nothing the second time (idempotent).
 * 2. Retry: accepted amendments whose signed PDF / archive failed after the acceptance (archivedDocumentId still
 *    null) are finalised (the signed PDF is written once, see db/repository/amendment-public.ts).
 * Redis-optional lock (lib/cron/optional-lock.ts); without Redis it runs unlocked, which stays safe (conditional
 * updates only).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import AuditLog from "@/db/models/AuditLog";
import { finalizeAcceptedAmendment } from "@/db/repository/amendment-public";
import { businessToday, dayDate } from "@/lib/calendar/view";
import { withOptionalLock } from "@/lib/cron/optional-lock";

export const AMENDMENT_EXPIRY_LOCK_KEY = "cron:amendment-expiry";
const LOCK_TTL_SECONDS = 300;
const BATCH = 500;

export type AmendmentExpiryTotals = { expired: number; finalized: number; skipped?: "locked" };

/** The filter of amendments to expire at `now` (index { status, validUntil }). */
export function expiredAmendmentFilter(now: Date) {
  return { status: "sent", validUntil: { $lt: dayDate(businessToday(now)) }, deletedAt: null };
}

async function runPass(now: Date): Promise<AmendmentExpiryTotals> {
  await ConnectDb();
  let expired = 0;
  // Batches; one conditional update per amendment (status still "sent" and the token unused): a concurrent accept or
  // cancel wins cleanly and is never overwritten.
  for (;;) {
    const rows = await Amendment.find(expiredAmendmentFilter(now)).select("_id companyId projectId createdBy").limit(BATCH).lean<Array<{ _id: mongoose.Types.ObjectId; companyId: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; createdBy: mongoose.Types.ObjectId }>>();
    if (rows.length === 0) break;
    const changed: typeof rows = [];
    for (const row of rows) {
      const result = await Amendment.updateOne({ _id: row._id, companyId: row.companyId, "signing.usedAt": null, ...expiredAmendmentFilter(now) }, { $set: { status: "expired" } });
      if (result.modifiedCount === 1) changed.push(row);
    }
    expired += changed.length;
    if (changed.length > 0) await AuditLog.insertMany(
      changed.map((row) => ({
        entityType: "amendment",
        entityId: String(row._id),
        companyId: row.companyId,
        action: "status_changed",
        fieldName: "status",
        oldValue: "sent",
        newValue: { status: "expired", projectId: String(row.projectId) },
        performedBy: row.createdBy,
        source: "system",
        performedAt: now,
      }))
    ).catch((error) => console.error("[amendment-expiry] audit failed", error));
    if (rows.length < BATCH || changed.length === 0) break;
  }

  let finalized = 0;
  const pending = await Amendment.find({ status: "accepted", archivedDocumentId: null, "signing.signatureStorageKey": { $type: "string" }, deletedAt: null }).select("_id companyId").limit(50).lean<Array<{ _id: mongoose.Types.ObjectId; companyId: mongoose.Types.ObjectId }>>();
  for (const row of pending) {
    try {
      if (await finalizeAcceptedAmendment({ companyId: row.companyId, amendmentId: row._id })) finalized += 1;
    } catch (error) {
      console.error("[amendment-expiry] finalize failed", { amendmentId: String(row._id), error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { expired, finalized };
}

export async function runAmendmentExpiryPass(now: Date = new Date()): Promise<AmendmentExpiryTotals> {
  const outcome = await withOptionalLock(AMENDMENT_EXPIRY_LOCK_KEY, LOCK_TTL_SECONDS, () => runPass(now));
  if (!outcome.ran) return { expired: 0, finalized: 0, skipped: "locked" };
  return outcome.result;
}
