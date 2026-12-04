import mongoose, { type InferSchemaType, type Model } from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

export const PAYMENT_TYPE = ["deposit", "full", "remaining_balance"] as const;
export const PAYMENT_STATUS = ["pending", "succeeded", "failed"] as const;
export const PAYMENT_SOURCE = ["stripe", "manual"] as const;

const PaymentSchema = new mongoose.Schema(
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
      index: true,
    },
    // KI-001: indexed only by the named "payment_invoice_lookup" index below (a field-level
    // index: true duplicated it under another name and broke the index build on fresh DBs).
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Invoice",
      required: true,
    },
    stripePaymentId: {
      type: String,
      required: true,
      trim: true,
    },
    amount: {
      type: Number,
      required: true,
      min: [0, "Amount cannot be negative"],
    },
    currency: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      default: "eur",
    },
    type: {
      type: String,
      required: true,
      enum: {
        values: PAYMENT_TYPE,
        message: "Type must be deposit, full, or remaining_balance",
      },
      default: "full",
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: PAYMENT_STATUS,
        message: "Status must be pending, succeeded, or failed",
      },
      default: "pending",
    },
    method: {
      type: String,
      required: true,
      trim: true,
    },
    source: {
      type: String,
      required: true,
      enum: {
        values: PAYMENT_SOURCE,
        message: "Source must be stripe or manual",
      },
      default: "stripe",
      index: true,
    },
    paidAt: {
      type: Date,
      default: null,
    },
    receiptSentAt: {
      type: Date,
      default: null,
    },
    receiptDispatchingAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

PaymentSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "userId" });

PaymentSchema.index({ invoiceId: 1 }, { name: "payment_invoice_lookup" });
PaymentSchema.index({ stripePaymentId: 1 }, { unique: true, name: "unique_stripe_payment_id" });
PaymentSchema.index({ userId: 1, createdAt: -1 });
PaymentSchema.index({ companyId: 1, createdAt: -1 });

export type PaymentDocument = InferSchemaType<typeof PaymentSchema>;

const PAYMENT_MODEL_VERSION = 4;

type VersionedPaymentModel = Model<PaymentDocument> & { __schemaVersion?: number };

const existingPaymentModel = mongoose.models.Payment as VersionedPaymentModel | undefined;

if (
  existingPaymentModel &&
  (!existingPaymentModel.schema.path("receiptSentAt") ||
    !existingPaymentModel.schema.path("receiptDispatchingAt") ||
    existingPaymentModel.__schemaVersion !== PAYMENT_MODEL_VERSION)
) {
  delete (mongoose.models as Record<string, VersionedPaymentModel>).Payment;
}

const PaymentModel =
  ((mongoose.models.Payment as VersionedPaymentModel | undefined) ||
    mongoose.model<PaymentDocument>("Payment", PaymentSchema)) as VersionedPaymentModel;

PaymentModel.__schemaVersion = PAYMENT_MODEL_VERSION;

export default PaymentModel;
