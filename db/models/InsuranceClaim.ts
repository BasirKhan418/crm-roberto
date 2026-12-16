import mongoose, { type Model } from "mongoose";

import { CLAIM_DOCUMENT_KINDS, CLAIM_HISTORY_KINDS, CLAIM_STATUSES, CLAIM_TEXT_MAX, CLAIM_TYPES, CLAIM_VAT_TREATMENTS } from "@/lib/garage/claims";

/**
 * Garage sector, phase 3 (automotive requirements §9): an insurance claim (accident, bodywork, glass, vandalism, hail…)
 * of a customer's vehicle, optionally tied to its repair order. Insurer and expert are contacts of the company (Client
 * records with those roles). Money in integer cents excl. VAT. `history` is the chronological, append-only record of
 * decisions, documents and communications (internal: never shown to insurers or customers). Number SIN-YYYY-NNN
 * (Counter "insuranceClaim:<Luxembourg year>"). Every query is filtered by companyId.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const DocumentRefSchema = new mongoose.Schema(
  {
    documentId: { type: ObjectId, ref: "Document", required: true },
    kind: { type: String, enum: CLAIM_DOCUMENT_KINDS, default: "other" },
    source: { type: String, enum: ["upload", "email", "project_media"], default: "upload" },
    // Phase 5 (§19): the kind was suggested by the classifier and not confirmed by a user yet.
    suggested: { type: Boolean, default: false },
    addedBy: { type: ObjectId, ref: "User", required: true },
    addedAt: { type: Date, required: true },
  },
  { _id: false }
);

const HistorySchema = new mongoose.Schema(
  {
    kind: { type: String, enum: CLAIM_HISTORY_KINDS, required: true },
    at: { type: Date, required: true },
    by: { type: ObjectId, ref: "User", default: null },
    from: { type: String, default: null },
    to: { type: String, default: null },
    note: { type: String, default: null, maxlength: CLAIM_TEXT_MAX },
    /** Structured details (amounts of a decision, recipients of a sending, documents of an import…). */
    data: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: true }
);

const InsuranceClaimSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    number: { type: String, required: true },
    type: { type: String, enum: CLAIM_TYPES, required: true },
    status: { type: String, enum: CLAIM_STATUSES, default: "new" },
    clientId: { type: ObjectId, ref: "Client", required: true },
    vehicleId: { type: ObjectId, ref: "Vehicle", required: true },
    projectId: { type: ObjectId, ref: "Project", default: null },
    insurerId: { type: ObjectId, ref: "Client", default: null },
    policyNumber: { type: String, default: null, trim: true, maxlength: 80 },
    claimReference: { type: String, default: null, trim: true, maxlength: 80 },
    accidentDate: { type: Date, default: null },
    accidentPlace: { type: String, default: null, trim: true, maxlength: 200 },
    circumstances: { type: String, default: null, maxlength: CLAIM_TEXT_MAX },
    thirdParty: {
      type: new mongoose.Schema(
        {
          name: { type: String, default: null, trim: true, maxlength: 120 },
          plate: { type: String, default: null, trim: true, maxlength: 20 },
          insurer: { type: String, default: null, trim: true, maxlength: 120 },
          policyNumber: { type: String, default: null, trim: true, maxlength: 80 },
        },
        { _id: false }
      ),
      default: null,
    },
    expertId: { type: ObjectId, ref: "Client", default: null },
    expertReference: { type: String, default: null, trim: true, maxlength: 80 },
    expertiseAt: { type: Date, default: null },
    /** Total repair amount (cents excl. VAT): the quotation submitted to the insurer, then the final repair. */
    repairAmount: { type: Number, default: null, min: 0 },
    vatTreatment: { type: String, enum: CLAIM_VAT_TREATMENTS, default: "insurer_pays_vat" },
    decision: {
      type: new mongoose.Schema(
        {
          kind: { type: String, enum: ["partially_approved", "approved", "refused"], required: true },
          decidedAt: { type: Date, required: true },
          decidedBy: { type: ObjectId, ref: "User", required: true },
          approvedAmount: { type: Number, default: null, min: 0 },
          deductibleAmount: { type: Number, default: null, min: 0 },
          insurerAmount: { type: Number, default: 0, min: 0 },
          customerAmount: { type: Number, default: 0, min: 0 },
          reason: { type: String, default: null, maxlength: CLAIM_TEXT_MAX },
        },
        { _id: false }
      ),
      default: null,
    },
    documents: { type: [DocumentRefSchema], default: [] },
    /** Photos of the repair order chosen for the claim (ProjectMedia of `projectId`, never copied). */
    mediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    history: { type: [HistorySchema], default: [] },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

InsuranceClaimSchema.index({ companyId: 1, number: 1 }, { unique: true, name: "claim_company_number" });
InsuranceClaimSchema.index({ companyId: 1, deletedAt: 1, status: 1, updatedAt: -1 });
InsuranceClaimSchema.index({ companyId: 1, projectId: 1 }, { partialFilterExpression: { projectId: { $type: "objectId" } } });
InsuranceClaimSchema.index({ companyId: 1, vehicleId: 1, createdAt: -1 });
InsuranceClaimSchema.index({ companyId: 1, clientId: 1, createdAt: -1 });
InsuranceClaimSchema.index({ companyId: 1, insurerId: 1 }, { partialFilterExpression: { insurerId: { $type: "objectId" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const InsuranceClaim: Model<any> = mongoose.models.InsuranceClaim || mongoose.model("InsuranceClaim", InsuranceClaimSchema);
export default InsuranceClaim;
