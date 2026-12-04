/**
 * M07/B3: atomic "at most one per window" claim (NotificationThrottle). Returns true for exactly one caller per
 * (companyId, key) and window, even when several requests race: the upsert either updates a stale marker, inserts a
 * missing one, or fails on the unique index because a recent marker exists (E11000 → false). Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import NotificationThrottle from "@/db/models/NotificationThrottle";

export async function claimNotificationSlot(params: { companyId: mongoose.Types.ObjectId | string; key: string; windowMs: number; now?: Date }): Promise<boolean> {
  await ConnectDb();
  // The unique index is what makes the claim atomic: make sure it exists (cached after the first call).
  await NotificationThrottle.init();
  const now = params.now ?? new Date();
  const companyId = new mongoose.Types.ObjectId(String(params.companyId));
  try {
    await NotificationThrottle.updateOne(
      { companyId, key: params.key, lastSentAt: { $lte: new Date(now.getTime() - params.windowMs) } },
      { $set: { lastSentAt: now } },
      { upsert: true }
    );
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false;
    throw error;
  }
}
