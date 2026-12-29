import mongoose, { type Model } from "mongoose";

import { PAY_KINDS, PAY_PERIODS } from "@/lib/hr/constants";

/**
 * Human resources (29 Dec 2026): a salary, a bonus or a benefit of an employee. A raise is a NEW row, so the list is the
 * salary history. CONFIDENTIAL (hrConfidential:view, and the employee for their own). Amounts in cents, gross.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const EmployeePaySchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    employeeId: { type: ObjectId, ref: "Employee", required: true },
    kind: { type: String, enum: PAY_KINDS, required: true },
    label: { type: String, default: null, trim: true, maxlength: 160 },
    amountCents: { type: Number, required: true, min: 0 },
    period: { type: String, enum: PAY_PERIODS, required: true },
    startsOn: { type: Date, required: true },
    endsOn: { type: Date, default: null },
    notes: { type: String, default: null, trim: true, maxlength: 1000 },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);
EmployeePaySchema.index({ companyId: 1, employeeId: 1, startsOn: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const EmployeePay: Model<any> = mongoose.models.EmployeePay || mongoose.model("EmployeePay", EmployeePaySchema);
export default EmployeePay;
