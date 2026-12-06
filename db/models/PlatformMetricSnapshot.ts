import mongoose, { type Model } from "mongoose";

/**
 * One row per day ("YYYY-MM-DD", Luxembourg day), written by the daily licence pass: the commercial figures of that
 * day, so the Super Admin dashboard can draw the revenue evolution.
 */
const PlatformMetricSnapshotSchema = new mongoose.Schema(
  {
    day: { type: String, required: true, unique: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    mrrCents: { type: Number, default: 0 },
    payingCompanies: { type: Number, default: 0 },
    activeTrials: { type: Number, default: 0 },
    companies: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PlatformMetricSnapshot: Model<any> =
  mongoose.models.PlatformMetricSnapshot || mongoose.model("PlatformMetricSnapshot", PlatformMetricSnapshotSchema);
export default PlatformMetricSnapshot;
