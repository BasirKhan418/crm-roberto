import mongoose, { type Model } from "mongoose";

/**
 * M03 §4.5: hours worked by one user on one project on one calendar day (basic time tracking).
 * `date` is the calendar day at 00:00 UTC (same convention as all-day calendar items, M03-D21).
 * `costRateSnapshot` = the user's hourlyCostRate when the entry was created (never taken from the request);
 * it and the computed `cost` are stripped from responses without projectFinancials (lib/financials/strip.ts).
 * 29 Dec 2026: an approved clock-in is one entry (`shiftId`, never two) with the exact minutes; its worker is `employeeId`,
 * and `userId` stays null for an employee without a user account.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const TimeEntrySchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    taskId: { type: ObjectId, ref: "Task", default: null },
    userId: { type: ObjectId, ref: "User", default: null, required: [function (this: { employeeId?: unknown }) { return !this.employeeId; }, "userId is required"] },
    employeeId: { type: ObjectId, ref: "Employee", default: null },
    shiftId: { type: ObjectId, ref: "WorkShift", default: null },
    date: { type: Date, required: true },
    hours: { type: Number, required: true, min: 0.01, max: 24 },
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
TimeEntrySchema.index({ companyId: 1, shiftId: 1 }, { unique: true, name: "one_entry_per_shift", partialFilterExpression: { shiftId: { $type: "objectId" }, deletedAt: null } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TimeEntry: Model<any> = mongoose.models.TimeEntry || mongoose.model("TimeEntry", TimeEntrySchema);
export default TimeEntry;
