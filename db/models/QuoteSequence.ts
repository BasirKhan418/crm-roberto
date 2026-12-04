import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const QuoteSequenceSchema = new mongoose.Schema(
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
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    year: {
      type: Number,
      required: true,
      min: 2000,
      max: 9999,
    },
    lastCounter: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

QuoteSequenceSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

QuoteSequenceSchema.index(
  { user: 1, year: 1 },
  { unique: true, name: "unique_user_quote_sequence_by_year" }
);

export default mongoose.models.QuoteSequence ||
  mongoose.model("QuoteSequence", QuoteSequenceSchema);
