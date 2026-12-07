import mongoose, { type Model } from "mongoose";

/**
 * Codes sent by email to prove a mailbox (password reset, email check), one row per purpose + email (`key`). Only a hash
 * of the code is kept. Stored in MongoDB, which every request needs anyway: a reset must not depend on a cache server.
 * Rows are purged by the TTL index once the code and the rate-limit window are both over.
 */
const OneTimeCodeSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    codeHash: { type: String, default: null },
    expiresAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    windowStartedAt: { type: Date, required: true },
    windowCount: { type: Number, default: 0, min: 0 },
    cooldownUntil: { type: Date, default: null },
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true }
);

OneTimeCodeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0, name: "one_time_code_purge" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const OneTimeCode: Model<any> = mongoose.models.OneTimeCode || mongoose.model("OneTimeCode", OneTimeCodeSchema);
export default OneTimeCode;
