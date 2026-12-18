import mongoose, { type Model } from "mongoose";

import {
  COMPLETION_SIGNATURE_METHODS,
  COMPLETION_STATUSES,
  COMPLETION_TEXT_MAX,
} from "@/lib/construction/constants";

/**
 * M07 §4.2: completion report (procès-verbal de réception), versioned. A SIGNED report is never altered: corrections
 * are a new version (supersedesId). The signed PDF is written once; pdfSha256 is verified on every download.
 * signature.tokenHash = SHA-256 hex of the 32-byte remote-signature token. Money in amendmentSnapshot is cents and
 * is left out of the PDF when CompanySettings.billing.hideAmountsOnCompletion is true.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const WorkSnapshotSchema = new mongoose.Schema(
  {
    workItemId: { type: ObjectId, ref: "WorkItem", required: true },
    number: { type: String, default: null },
    description: { type: String, default: "" },
    unit: { type: String, default: null },
    contractQuantity: { type: Number, default: 0 },
    completedQuantity: { type: Number, default: 0 },
    completedPercent: { type: Number, default: 0 },
    // M07/B6: contract amount of the line at snapshot time (cents; shown in the PDF unless
    // hideAmountsOnCompletion, stripped from API responses without projectFinancials:view).
    contractAmountExclTax: { type: Number, default: null },
  },
  { _id: false }
);

const AmendmentSnapshotSchema = new mongoose.Schema(
  {
    amendmentId: { type: ObjectId, ref: "Amendment", required: true },
    number: { type: String, default: null },
    title: { type: String, default: "" },
    netExclTax: { type: Number, default: 0 },
  },
  { _id: false }
);

const ReservationSchema = new mongoose.Schema(
  {
    description: { type: String, required: true, maxlength: 2000 },
    mediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    dueDate: { type: Date, default: null },
    /** "company" = written by the team, "customer" = added by the customer while signing (shown in the PDF). */
    addedBy: { type: String, enum: ["company", "customer"], default: "company" },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: ObjectId, ref: "User", default: null },
  },
  { _id: true }
);

const SignatureSchema = new mongoose.Schema(
  {
    method: { type: String, enum: [...COMPLETION_SIGNATURE_METHODS, null], default: null },
    signerName: { type: String, default: null, maxlength: 200 },
    signerEmail: { type: String, default: null, lowercase: true, trim: true, maxlength: 320 },
    signatureStorageKey: { type: String, default: null },
    signedAt: { type: Date, default: null },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 500 },
    geo: {
      type: new mongoose.Schema({ lat: { type: Number, min: -90, max: 90 }, lng: { type: Number, min: -180, max: 180 } }, { _id: false }),
      default: null,
    },
    tokenHash: { type: String, default: null },
    tokenExpiresAt: { type: Date, default: null },
    usedAt: { type: Date, default: null },
    refusalReason: { type: String, default: null, maxlength: 2000 },
  },
  { _id: false }
);

/** Garage sector (automotive requirements §14): restitution data of a repair order's quality-control report. */
const GarageRestitutionSchema = new mongoose.Schema(
  {
    finalMileageKm: { type: Number, default: null, min: 0, max: 5_000_000 },
    testDrive: { type: Boolean, default: null },
    testDriveNotes: { type: String, default: null, maxlength: 2000 },
    /** Garage QA report 18 Dec 2026 (G1): keys handed back to the customer. */
    keysHandedOver: { type: Boolean, default: null },
    recommendations: { type: String, default: null, maxlength: COMPLETION_TEXT_MAX },
  },
  { _id: false }
);

const CompletionReportSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    clientId: { type: ObjectId, ref: "Client", required: true },
    version: { type: Number, default: 1, min: 1 },
    supersedesId: { type: ObjectId, ref: "CompletionReport", default: null },
    status: { type: String, enum: COMPLETION_STATUSES, default: "draft" },
    completionDate: { type: Date, required: true },
    summary: { type: String, default: null, maxlength: COMPLETION_TEXT_MAX },
    workSnapshot: { type: [WorkSnapshotSchema], default: [] },
    amendmentSnapshot: { type: [AmendmentSnapshotSchema], default: [] },
    mediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    reservations: { type: [ReservationSchema], default: [] },
    customerComments: { type: String, default: null, maxlength: COMPLETION_TEXT_MAX },
    garage: { type: GarageRestitutionSchema, default: null },
    signature: { type: SignatureSchema, default: () => ({}) },
    sentAt: { type: Date, default: null },
    sentTo: { type: [String], default: [] },
    pdfStorageKey: { type: String, default: null },
    pdfSha256: { type: String, default: null },
    archivedDocumentIds: {
      type: new mongoose.Schema(
        { project: { type: ObjectId, ref: "Document", default: null }, client: { type: ObjectId, ref: "Document", default: null } },
        { _id: false }
      ),
      default: () => ({}),
    },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

CompletionReportSchema.index({ companyId: 1, projectId: 1, version: -1 });
CompletionReportSchema.index({ companyId: 1, projectId: 1, version: 1 }, { unique: true, name: "completion_company_project_version" });
CompletionReportSchema.index(
  { "signature.tokenHash": 1 },
  { unique: true, name: "completion_signature_token", partialFilterExpression: { "signature.tokenHash": { $type: "string" } } }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CompletionReport: Model<any> = mongoose.models.CompletionReport || mongoose.model("CompletionReport", CompletionReportSchema);
export default CompletionReport;
