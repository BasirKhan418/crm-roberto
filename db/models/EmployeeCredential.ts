import mongoose, { type Model } from "mongoose";

import { CREDENTIAL_KINDS, CREDENTIAL_LEAD_DAYS, CREDENTIAL_STATUSES, LEAD_DAYS_MAX, LICENCE_CATEGORIES } from "@/lib/hr/constants";

/** Human resources (29 Dec 2026): a qualification, a training or a driving licence of an employee, with its expiry reminder. */
const ObjectId = mongoose.Schema.Types.ObjectId;
const text = (maxlength: number) => ({ type: String, default: null, trim: true, maxlength });

const EmployeeCredentialSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    employeeId: { type: ObjectId, ref: "Employee", required: true },
    kind: { type: String, enum: CREDENTIAL_KINDS, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    issuer: text(160),
    reference: text(80),
    categories: { type: [{ type: String, enum: LICENCE_CATEGORIES }], default: [] },
    status: { type: String, enum: CREDENTIAL_STATUSES, default: "completed" },
    /** Date obtained; for a planned training, the day it takes place. */
    obtainedOn: { type: Date, default: null },
    expiresOn: { type: Date, default: null },
    leadDays: { type: Number, default: CREDENTIAL_LEAD_DAYS, min: 0, max: LEAD_DAYS_MAX },
    notifiedAt: { type: Date, default: null },
    notes: text(1000),
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);
EmployeeCredentialSchema.index({ companyId: 1, employeeId: 1, kind: 1 });
EmployeeCredentialSchema.index({ notifiedAt: 1, expiresOn: 1 }, { partialFilterExpression: { expiresOn: { $type: "date" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const EmployeeCredential: Model<any> = mongoose.models.EmployeeCredential || mongoose.model("EmployeeCredential", EmployeeCredentialSchema);
export default EmployeeCredential;
