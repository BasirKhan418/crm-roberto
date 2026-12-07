import mongoose, { type Model } from "mongoose";

import { PUSH_ENDPOINT_MAX, PUSH_KEY_MAX, PUSH_USER_AGENT_MAX } from "@/lib/push/constants";

/**
 * M05 §4.4: one browser push subscription of a user (Web Push, VAPID). One record per browser and membership: a person
 * in several companies is notified by each of them on the same phone. A browser that logs in with another ACCOUNT takes
 * its subscription with it (the previous person's records are removed, M05-D19).
 * Disabled after a 404/410 from the push service or 5 consecutive failures (lib/push/send.ts).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const PushSubscriptionSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    userId: { type: ObjectId, ref: "User", required: true, index: true },
    endpoint: { type: String, required: true, maxlength: PUSH_ENDPOINT_MAX },
    keys: {
      p256dh: { type: String, required: true, maxlength: PUSH_KEY_MAX },
      auth: { type: String, required: true, maxlength: PUSH_KEY_MAX },
    },
    userAgent: { type: String, default: "", maxlength: PUSH_USER_AGENT_MAX },
    lastSuccessAt: { type: Date, default: null },
    failureCount: { type: Number, default: 0 },
    disabledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

PushSubscriptionSchema.index({ endpoint: 1, userId: 1 }, { unique: true, name: "push_subscription_endpoint_user" });
PushSubscriptionSchema.index({ companyId: 1, userId: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PushSubscription: Model<any> = mongoose.models.PushSubscription || mongoose.model("PushSubscription", PushSubscriptionSchema);
export default PushSubscription;
