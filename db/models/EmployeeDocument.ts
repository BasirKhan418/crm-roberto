import mongoose, { type Model } from "mongoose";

import { HR_DOCUMENT_CATEGORIES, HR_RELATED_TYPES } from "@/lib/hr/constants";

/**
 * Human resources (29 Dec 2026): a private file of an employee. A collection of its own, on purpose: the documents
 * module, its search, its share links and its project tabs never see it. Bytes live under companies/<companyId>/hr/….
 * `confidential` (always for health and accident files): hrConfidential:view only. `visibleToEmployee`: shown in the
 * employee's self-service page.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const EmployeeDocumentSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    employeeId: { type: ObjectId, ref: "Employee", required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    category: { type: String, enum: HR_DOCUMENT_CATEGORIES, default: "other" },
    /** Payslips: the month it is for (YYYY-MM). */
    period: { type: String, default: null, maxlength: 7 },
    confidential: { type: Boolean, default: false },
    visibleToEmployee: { type: Boolean, default: false },
    submittedByEmployee: { type: Boolean, default: false },
    relatedType: { type: String, enum: [...HR_RELATED_TYPES, null], default: null },
    relatedId: { type: ObjectId, default: null },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true, maxlength: 255 },
    size: { type: Number, required: true, min: 0 },
    sha256: { type: String, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
EmployeeDocumentSchema.index({ companyId: 1, employeeId: 1, createdAt: -1 });
EmployeeDocumentSchema.index({ companyId: 1, storageKey: 1 }, { unique: true, name: "employee_document_key" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const EmployeeDocument: Model<any> = mongoose.models.EmployeeDocument || mongoose.model("EmployeeDocument", EmployeeDocumentSchema);
export default EmployeeDocument;
