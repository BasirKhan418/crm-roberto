import mongoose, { type InferSchemaType, type Model } from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const StripeConnectSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Required since M10/B2 (scripts/migrations/20261206-finalize-company-scope.ts verifies no record lacks it).
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true, // M10/B2: closes the M01 transition (every legacy record carries its company)
      default: null,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },
    stripeAccountId: {
      type: String,
      required: true,
      trim: true,
    },
    chargesEnabled: {
      type: Boolean,
      default: false,
    },
    payoutsEnabled: {
      type: Boolean,
      default: false,
    },
    onboardingComplete: {
      type: Boolean,
      default: false,
    },
    connectedAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { timestamps: true }
);

StripeConnectSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "userId" });

StripeConnectSchema.index({ userId: 1 }, { unique: true, name: "unique_stripe_connect_user" });
StripeConnectSchema.index({ stripeAccountId: 1 }, { unique: true, name: "unique_stripe_account_id" });

export type StripeConnectDocument = InferSchemaType<typeof StripeConnectSchema>;

const StripeConnectModel =
  (mongoose.models.StripeConnect as Model<StripeConnectDocument>) ||
  mongoose.model<StripeConnectDocument>("StripeConnect", StripeConnectSchema);

export default StripeConnectModel;
