import mongoose, { type Model } from "mongoose";

/**
 * Client report 27 Dec 2026: one document is e-mailed by one request at a time (a double click, two open tabs).
 * `_id` is "<docType>:<docId>"; the unique key makes the lock atomic. A lock left by a crashed request expires.
 * No customer data: not part of the company export.
 */
export type SendLockDoc = { _id: string; lockedUntil: Date; owner: string };

const SendLockSchema = new mongoose.Schema<SendLockDoc>(
  {
    _id: { type: String, required: true },
    lockedUntil: { type: Date, required: true },
    owner: { type: String, required: true },
  },
  { versionKey: false }
);

SendLockSchema.index({ lockedUntil: 1 }, { expireAfterSeconds: 3600 });

const SendLock = (mongoose.models.SendLock as Model<SendLockDoc> | undefined) || mongoose.model<SendLockDoc>("SendLock", SendLockSchema);
export default SendLock;
