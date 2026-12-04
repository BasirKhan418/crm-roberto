import mongoose, { type InferSchemaType, type Model } from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const QuoteSignatureSchema = new mongoose.Schema(
  {
    quoteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Quote",
      required: true,
      index: true,
    },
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
    token: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    tokenExpiry: {
      type: Date,
      required: true,
    },
    signatureDataUrl: {
      type: String,
      required: true,
    },
    signedAt: {
      type: Date,
      default: () => new Date(),
    },
    clientIp: {
      type: String,
      default: null,
      trim: true,
    },
    clientUserAgent: {
      type: String,
      default: null,
      trim: true,
    },
    isUsed: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  { timestamps: true }
);

QuoteSignatureSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "userId" });

QuoteSignatureSchema.index({ token: 1 }, { unique: true, name: "unique_quote_signature_token" });
QuoteSignatureSchema.index({ quoteId: 1, userId: 1, createdAt: -1 });

export type QuoteSignatureDocument = InferSchemaType<typeof QuoteSignatureSchema>;

const QuoteSignatureModel =
  (mongoose.models.QuoteSignature as Model<QuoteSignatureDocument>) ||
  mongoose.model<QuoteSignatureDocument>("QuoteSignature", QuoteSignatureSchema);

export default QuoteSignatureModel;
