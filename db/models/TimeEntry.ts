import mongoose, { type Model } from "mongoose";

/**
 * M03 §4.5: hours worked by one user on one project on one calendar day (basic time tracking).
 * `date` is the calendar day at 00:00 UTC (same convention as all-day calendar items, M03-D21).
 * `costRateSnapshot` = the user's hourlyCostRate when the entry was created (never taken from the request);
 * it and the computed `cost` are stripped from responses without projectFinancials (lib/financials/strip.ts).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const TimeEntrySchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    taskId: { type: ObjectId, ref: "Task", default: null },
    userId: { type: ObjectId, ref: "User", required: true },
    date: { type: Date, required: true },
    hours: { type: Number, required: true, min: 0.25, max: 24 },
    note: { type: String, maxlength: 500, default: null },
    billable: { type: Boolean, default: true },
    costRateSnapshot: { type: Number, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

TimeEntrySchema.index({ companyId: 1, projectId: 1, date: -1 });
TimeEntrySchema.index({ companyId: 1, userId: 1, date: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TimeEntry: Model<any> = mongoose.models.TimeEntry || mongoose.model("TimeEntry", TimeEntrySchema);
export default TimeEntry;
