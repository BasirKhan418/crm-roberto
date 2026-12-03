import mongoose, { type Model } from "mongoose";

/**
 * M07/B3: "at most one notification per <key> per window" markers (e.g. key "progress_recorded:<projectId>", one
 * per project per 30 minutes). Claimed atomically by lib/notifications/throttle.ts: an upsert guarded by
 * lastSentAt ≤ now − window; a recent marker makes the upsert hit the unique index (E11000) = not claimed. Never
 * returned by any API.
 */
const NotificationThrottleSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    key: { type: String, required: true, maxlength: 200 },
    lastSentAt: { type: Date, required: true },
  },
  { timestamps: false }
);

NotificationThrottleSchema.index({ companyId: 1, key: 1 }, { unique: true, name: "notification_throttle_key" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const NotificationThrottle: Model<any> = mongoose.models.NotificationThrottle || mongoose.model("NotificationThrottle", NotificationThrottleSchema);
export default NotificationThrottle;
