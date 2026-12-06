import mongoose, { type Model } from "mongoose";

/**
 * Trial quota ledger: one row per counted thing (a created client, quote, invoice, project, a generated document, an
 * OCR analysis, an AI call, a sent email…) of a company during its free trial. The unique (companyId, metric, key)
 * makes counting idempotent: generating the same document's PDF twice counts once. Deleting a record does not give
 * the quota back (the ledger is never decremented).
 */
const TrialUsageSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    metric: { type: String, required: true },
    key: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

TrialUsageSchema.index({ companyId: 1, metric: 1, key: 1 }, { unique: true });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TrialUsage: Model<any> = mongoose.models.TrialUsage || mongoose.model("TrialUsage", TrialUsageSchema);
export default TrialUsage;
