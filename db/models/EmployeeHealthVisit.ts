import mongoose, { type Model } from "mongoose";

import { VISIT_KINDS, VISIT_OUTCOMES, VISIT_STATUSES } from "@/lib/hr/constants";

/**
 * Human resources (29 Dec 2026): an occupational health appointment and what the certificate says about fitness for
 * work. CONFIDENTIAL (hrConfidential:view, and the employee for their own). No diagnosis is recorded.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;
const text = (maxlength: number) => ({ type: String, default: null, trim: true, maxlength });

const EmployeeHealthVisitSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    employeeId: { type: ObjectId, ref: "Employee", required: true },
    kind: { type: String, enum: VISIT_KINDS, required: true },
    status: { type: String, enum: VISIT_STATUSES, default: "planned" },
    visitDate: { type: Date, required: true },
    /** HH:MM, local time. */
    visitTime: { type: String, default: null },
    provider: text(160),
    location: text(200),
    outcome: { type: String, enum: [...VISIT_OUTCOMES, null], default: null },
    restrictions: text(1000),
    nextDueDate: { type: Date, default: null },
    visitNotifiedAt: { type: Date, default: null },
    nextNotifiedAt: { type: Date, default: null },
    notes: text(1000),
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);
EmployeeHealthVisitSchema.index({ companyId: 1, employeeId: 1, visitDate: -1 });
EmployeeHealthVisitSchema.index({ status: 1, visitNotifiedAt: 1, visitDate: 1 });
EmployeeHealthVisitSchema.index({ nextNotifiedAt: 1, nextDueDate: 1 }, { partialFilterExpression: { nextDueDate: { $type: "date" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const EmployeeHealthVisit: Model<any> = mongoose.models.EmployeeHealthVisit || mongoose.model("EmployeeHealthVisit", EmployeeHealthVisitSchema);
export default EmployeeHealthVisit;
