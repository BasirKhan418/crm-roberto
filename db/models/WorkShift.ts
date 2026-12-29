import mongoose, { type Model } from "mongoose";

import { SHIFT_STATUSES } from "@/lib/hr/constants";

/**
 * Human resources (29 Dec 2026): one clock-in to clock-out of an employee, with its breaks and, when given, the project
 * it was for. One shift can be open per employee. Approving a shift on a project adds its hours to that project
 * (TimeEntry, `timeEntryId`), where the labour cost already comes from. An approved shift with a project and neither
 * `timeEntryId` nor `transfer` still has to reach it: the page shows it and approving again sends it.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const WorkShiftSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    employeeId: { type: ObjectId, ref: "Employee", required: true },
    /** The Luxembourg day of the clock-in, at 00:00 UTC (a night shift belongs to the day it starts). */
    date: { type: Date, required: true },
    clockIn: { type: Date, required: true },
    clockOut: { type: Date, default: null },
    breaks: { type: [new mongoose.Schema({ start: { type: Date, required: true }, end: { type: Date, default: null } }, { _id: false })], default: [] },
    /** Break typed by HR (a shift entered or corrected by hand). */
    breakMinutes: { type: Number, default: 0, min: 0, max: 600 },
    projectId: { type: ObjectId, ref: "Project", default: null },
    note: { type: String, default: null, trim: true, maxlength: 500 },
    source: { type: String, enum: ["self", "hr"], default: "self" },
    status: { type: String, enum: SHIFT_STATUSES, default: "open" },
    approvedBy: { type: ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: null },
    timeEntryId: { type: ObjectId, ref: "TimeEntry", default: null },
    /** Why an approved shift adds nothing: the hours typed on the project were kept, or there were none to add. */
    transfer: { type: String, enum: ["typed_kept", "none", null], default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);
WorkShiftSchema.index({ companyId: 1, date: 1, employeeId: 1 });
WorkShiftSchema.index({ companyId: 1, employeeId: 1, clockIn: -1 });
WorkShiftSchema.index({ timeEntryId: 1 }, { partialFilterExpression: { timeEntryId: { $type: "objectId" } } });
WorkShiftSchema.index({ companyId: 1, employeeId: 1 }, { unique: true, name: "one_open_shift", partialFilterExpression: { status: "open" } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WorkShift: Model<any> = mongoose.models.WorkShift || mongoose.model("WorkShift", WorkShiftSchema);
export default WorkShift;
