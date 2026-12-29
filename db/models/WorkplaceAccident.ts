import mongoose, { type Model } from "mongoose";

import { ACCIDENT_SEVERITIES, ACCIDENT_STATUSES } from "@/lib/hr/constants";

/**
 * Human resources (29 Dec 2026): a workplace accident, reported by HR or by the employee, followed until it is declared
 * and closed. CONFIDENTIAL (hrConfidential:view, and the employee for their own).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;
const text = (maxlength: number) => ({ type: String, default: null, trim: true, maxlength });

const WorkplaceAccidentSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    employeeId: { type: ObjectId, ref: "Employee", required: true },
    status: { type: String, enum: ACCIDENT_STATUSES, default: "reported" },
    severity: { type: String, enum: ACCIDENT_SEVERITIES, default: "first_aid" },
    occurredOn: { type: Date, required: true },
    occurredTime: { type: String, default: null },
    place: text(200),
    projectId: { type: ObjectId, ref: "Project", default: null },
    description: { type: String, required: true, trim: true, maxlength: 3000 },
    injury: text(500),
    witnesses: text(500),
    stoppageFrom: { type: Date, default: null },
    stoppageTo: { type: Date, default: null },
    /** The absence recorded for the work stoppage (Team → Absences). */
    absenceId: { type: ObjectId, ref: "AbsenceRequest", default: null },
    declaredOn: { type: Date, default: null },
    declarationReference: text(80),
    notes: text(2000),
    selfReported: { type: Boolean, default: false },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);
WorkplaceAccidentSchema.index({ companyId: 1, employeeId: 1, occurredOn: -1 });
WorkplaceAccidentSchema.index({ companyId: 1, status: 1, occurredOn: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WorkplaceAccident: Model<any> = mongoose.models.WorkplaceAccident || mongoose.model("WorkplaceAccident", WorkplaceAccidentSchema);
export default WorkplaceAccident;
