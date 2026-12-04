import mongoose from "mongoose";

/**
 * M09 §4.3: one licence per company (tenant collection, companyId unique). `history` is append-only.
 * Company.status stays the single field checkMe uses for suspension; the subscription repository keeps both in sync.
 * Stripe ids, promotions and referral are M11 placeholders (no logic in M09).
 */
export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "grace", "cancelled", "suspended"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const BILLING_CYCLES = ["monthly", "yearly", "custom"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export const SUBSCRIPTION_SOURCES = ["manual", "stripe"] as const;

const AddonSchema = new mongoose.Schema(
  {
    moduleKey: { type: String, required: true },
    quantity: { type: Number, default: 1, min: 1 },
    addedAt: { type: Date, default: () => new Date() },
    addedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    source: { type: String, enum: SUBSCRIPTION_SOURCES, default: "manual" },
  },
  { _id: false }
);

const OverrideSchema = new mongoose.Schema(
  {
    moduleKey: { type: String, required: true },
    enabled: { type: Boolean, required: true },
    reason: { type: String, default: "" },
    setBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    setAt: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const PromotionSchema = new mongoose.Schema(
  {
    code: { type: String, required: true },
    kind: { type: String, enum: ["percent", "amount", "free_months"], required: true },
    value: { type: Number, required: true },
    appliedAt: { type: Date, default: () => new Date() },
    expiresAt: { type: Date, default: null },
    source: { type: String, enum: SUBSCRIPTION_SOURCES, default: "manual" },
  },
  { _id: false }
);

const HistorySchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, default: null },
    action: { type: String, required: true },
    from: { type: mongoose.Schema.Types.Mixed, default: null },
    to: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false }
);

const CompanySubscriptionSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, unique: true, index: true },
    planKey: { type: String, default: null },
    billingCycle: { type: String, enum: BILLING_CYCLES, default: "custom" },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: "active" },
    source: { type: String, enum: SUBSCRIPTION_SOURCES, default: "manual" },
    addons: { type: [AddonSchema], default: [] },
    extraUsers: { type: Number, default: 0, min: 0 },
    extraStorageGb: { type: Number, default: 0, min: 0 },
    overrides: { type: [OverrideSchema], default: [] },
    hiddenModuleKeys: { type: [String], default: [] },
    trialEndsAt: { type: Date, default: null },
    currentPeriodStart: { type: Date, default: null },
    currentPeriodEnd: { type: Date, default: null },
    renewalDate: { type: Date, default: null },
    graceDays: { type: Number, default: 14, min: 0 },
    cancelAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancellationReason: { type: String, default: null },
    suspendedAt: { type: Date, default: null },
    // M09-D: idempotency markers of the daily licence cron (never sent twice for the same date).
    lastRenewalReminderFor: { type: Date, default: null },
    // M09/B4: the end date of a cancelled licence the cron already recorded / announced (once per date).
    cancelExpiredFor: { type: Date, default: null },
    // M09/B4: users the licence suspension switched to account_status "suspended" (updateCompanyStatus suspends every
    // member); reactivating the licence restores exactly these users, never one an admin suspended on purpose.
    suspendedUserIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    // M11 placeholders
    stripeCustomerId: { type: String, default: null },
    stripeSubscriptionId: { type: String, default: null },
    stripeItemIds: { type: Map, of: String, default: () => new Map() },
    // promotion-ready (no logic in M09)
    appliedPromotions: { type: [PromotionSchema], default: [] },
    referral: {
      referredByCompanyId: { type: mongoose.Schema.Types.ObjectId, default: null },
      referralCode: { type: String, default: null },
    },
    history: { type: [HistorySchema], default: [] },
  },
  { timestamps: true }
);

CompanySubscriptionSchema.index({ status: 1, currentPeriodEnd: 1 });
CompanySubscriptionSchema.index({ planKey: 1 });
CompanySubscriptionSchema.index({ trialEndsAt: 1 });

export default mongoose.models.CompanySubscription || mongoose.model("CompanySubscription", CompanySubscriptionSchema);
