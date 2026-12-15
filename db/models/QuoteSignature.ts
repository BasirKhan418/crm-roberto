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
    // v3 I4/I26: who signed (typed by the signer), in what capacity, and the "Lu et approuvé" mention they ticked.
    signerName: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    signerRole: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    approvalText: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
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

// M10/B1: the `token` field already declares `unique: true` (index token_1, the one every database holds). A second
// declaration { token: 1 } named "unique_quote_signature_token" was removed: MongoDB refused it ("Index already exists
// with a different name: token_1"), so it was never built and only made Model.init() / syncIndexes() fail.
QuoteSignatureSchema.index({ quoteId: 1, userId: 1, createdAt: -1 });

export type QuoteSignatureDocument = InferSchemaType<typeof QuoteSignatureSchema>;

const QuoteSignatureModel =
  (mongoose.models.QuoteSignature as Model<QuoteSignatureDocument>) ||
  mongoose.model<QuoteSignatureDocument>("QuoteSignature", QuoteSignatureSchema);

export default QuoteSignatureModel;
