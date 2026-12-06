import mongoose, { type Model } from "mongoose";

/**
 * Monthly resource consumption per company (every company, trial or paying), for the Super Admin commercial
 * dashboard: OCR analyses, AI calls, AI tender imports, emails sent and generated documents. One row per company,
 * period ("YYYY-MM", Luxembourg month) and metric.
 */
export const CONSUMPTION_METRICS = ["ocrAnalyses", "aiCalls", "aiTenderImports", "emails", "documents"] as const;
export type ConsumptionMetric = (typeof CONSUMPTION_METRICS)[number];

const UsageCounterSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    metric: { type: String, enum: CONSUMPTION_METRICS, required: true },
    count: { type: Number, default: 0 },
  },
  { timestamps: true }
);

UsageCounterSchema.index({ companyId: 1, period: 1, metric: 1 }, { unique: true });
UsageCounterSchema.index({ period: 1, metric: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const UsageCounter: Model<any> = mongoose.models.UsageCounter || mongoose.model("UsageCounter", UsageCounterSchema);
export default UsageCounter;
