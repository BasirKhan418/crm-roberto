import mongoose, { type Model } from "mongoose";

/**
 * M06 §4.3: one document per company per month ("YYYY-MM"). storageBytes is the company's running total, carried
 * forward lazily on the first write of a new period (lib/usage/quotas.ts); the other counters are per month.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const CompanyUsageSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    storageBytes: { type: Number, default: 0 },
    voiceSeconds: { type: Number, default: 0 },
    videoBytes: { type: Number, default: 0 },
    transcriptionSeconds: { type: Number, default: 0 },
  },
  { timestamps: true }
);

CompanyUsageSchema.index({ companyId: 1, period: 1 }, { unique: true });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CompanyUsage: Model<any> = mongoose.models.CompanyUsage || mongoose.model("CompanyUsage", CompanyUsageSchema);
export default CompanyUsage;
