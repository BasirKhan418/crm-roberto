import mongoose, { type Model } from "mongoose";

import { ABSENCE_NOTE_MAX, ABSENCE_REASON_MAX, ABSENCE_STATUSES, ABSENCE_TYPES } from "@/lib/absences/constants";

/**
 * M05 §4.2: holiday / sickness / other absence of an employee. startDate / endDate are calendar days (inclusive)
 * stored at 00:00 UTC of the Luxembourg date (M05-D3). The attachment (e.g. a sick note) is private: downloaded only
 * by its owner or a user with absences:manage (GET /api/absences/[id]/attachment).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const AbsenceRequestSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    /** Null only for an employee without a user account (employeeId): kept in the HR file, set once it is linked. */
    userId: { type: ObjectId, ref: "User", default: null, required: function (this: { employeeId?: unknown }) { return !this.employeeId; } },
    employeeId: { type: ObjectId, ref: "Employee", default: null },
    type: { type: String, enum: ABSENCE_TYPES, required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    halfDayStart: { type: Boolean, default: false },
    halfDayEnd: { type: Boolean, default: false },
    reason: { type: String, default: "", maxlength: ABSENCE_REASON_MAX },
    attachment: {
      type: new mongoose.Schema(
        { storageKey: { type: String, required: true }, fileName: { type: String, required: true }, mimeType: { type: String, required: true }, sizeBytes: { type: Number, default: null } },
        { _id: false }
      ),
      default: null,
    },
    status: { type: String, enum: ABSENCE_STATUSES, default: "pending", index: true },
    reviewedBy: { type: ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: "", maxlength: ABSENCE_NOTE_MAX },
    createdBy: { type: ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

AbsenceRequestSchema.index({ companyId: 1, userId: 1, startDate: 1 });
AbsenceRequestSchema.index({ companyId: 1, status: 1, startDate: 1 });
AbsenceRequestSchema.index({ companyId: 1, employeeId: 1, startDate: 1 }, { partialFilterExpression: { employeeId: { $type: "objectId" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const AbsenceRequest: Model<any> = mongoose.models.AbsenceRequest || mongoose.model("AbsenceRequest", AbsenceRequestSchema);
export default AbsenceRequest;
