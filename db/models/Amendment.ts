import mongoose, { type Model } from "mongoose";

import {
  AMENDMENT_DESCRIPTION_MAX,
  AMENDMENT_LINE_ACTIONS,
  AMENDMENT_ORIGINS,
  AMENDMENT_PARENT_TYPES,
  AMENDMENT_STATUSES,
  AMENDMENT_TITLE_MAX,
} from "@/lib/construction/constants";

/**
 * M07 §4.2: amendment (avenant) of a project's contract. Generic through parentType (garages / maintenance later).
 * The original accepted quote is NEVER modified: accepting an amendment changes work items only (M07/B4).
 * Money is integer cents (M07-D1); line totals and totals are SIGNED (removals negative) and always recomputed
 * server-side. number "AVN-YYYY-NNN" is allocated at first send (Counter "amendment:<Luxembourg year>") and kept.
 * signing.tokenHash = SHA-256 hex of the 32-byte public token (lib/chat/token.ts helpers); the raw token is only
 * in the email. Signed PDFs are written once (sha256 stored) and never regenerated. Responses never contain keys.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const AmendmentLineSchema = new mongoose.Schema(
  {
    action: { type: String, enum: AMENDMENT_LINE_ACTIONS, required: true },
    workItemId: { type: ObjectId, ref: "WorkItem", default: null },
    number: { type: String, default: null, maxlength: 40 },
    description: { type: String, required: true, maxlength: 4000 },
    unit: { type: String, default: null, maxlength: 20 },
    quantityDelta: { type: Number, required: true },
    unitPriceExclTax: { type: Number, required: true, min: 0 },
    vatRate: { type: Number, required: true, min: 0, max: 100 },
    totalExclTax: { type: Number, default: 0 },
    vatAmount: { type: Number, default: 0 },
    totalInclTax: { type: Number, default: 0 },
    // Client list 23 Dec 2026 §4: contract quantities of the touched work item. null = new item, or a line saved before.
    originalQuantity: { type: Number, default: null },
    quantityBefore: { type: Number, default: null },
    quantityAfter: { type: Number, default: null },
  },
  { _id: true }
);

AmendmentLineSchema.path("quantityDelta").validate(function validateDelta(this: { action?: string }, value: number) {
  if (!Number.isFinite(value) || value === 0) return false;
  if (this?.action === "add") return value > 0;
  if (this?.action === "remove") return value < 0;
  return true;
}, "quantityDelta must be > 0 for add, < 0 for remove and non-zero for modify_quantity");

AmendmentLineSchema.path("workItemId").validate(function validateWorkItem(this: { action?: string }, value: unknown) {
  return this?.action === "add" || Boolean(value);
}, "workItemId is required for remove and modify_quantity lines");

const TotalsSchema = new mongoose.Schema(
  { netExclTax: { type: Number, default: 0 }, vat: { type: Number, default: 0 }, netInclTax: { type: Number, default: 0 } },
  { _id: false }
);
const ContractTotalsSchema = new mongoose.Schema(
  { exclTax: { type: Number, default: null }, inclTax: { type: Number, default: null } },
  { _id: false }
);

const SigningSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, default: null },
    tokenExpiresAt: { type: Date, default: null },
    usedAt: { type: Date, default: null },
    decision: { type: String, enum: [...["accepted", "refused"], null], default: null },
    signerName: { type: String, default: null, maxlength: 200 },
    signatureStorageKey: { type: String, default: null },
    signedAt: { type: Date, default: null },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 500 },
    refusalReason: { type: String, default: null, maxlength: 2000 },
  },
  { _id: false }
);

const AmendmentSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    parentType: { type: String, enum: AMENDMENT_PARENT_TYPES, default: "project" },
    projectId: { type: ObjectId, ref: "Project", required: true },
    number: { type: String, default: null },
    // M07/B4: sequence of the allocated number (Counter value), used to number amendment-born work items "A<seq>.<n>".
    numberSequence: { type: Number, default: null },
    title: { type: String, required: true, maxlength: AMENDMENT_TITLE_MAX, trim: true },
    description: { type: String, default: null, maxlength: AMENDMENT_DESCRIPTION_MAX },
    origin: { type: String, enum: AMENDMENT_ORIGINS, default: "manager" },
    reportedBy: { type: ObjectId, ref: "User", default: null },
    reportMediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    /** Suggested lines of a field report (no prices; field staff never price). */
    suggestedLines: {
      type: [
        new mongoose.Schema(
          {
            description: { type: String, required: true, maxlength: 4000 },
            unit: { type: String, default: null, maxlength: 20 },
            quantity: { type: Number, default: null, min: 0 },
            // Client spec 21 Dec 2026 §3.4: price excl. VAT (cents) when the reporter may see prices, else filled by
            // the office; the catalogue item it came from; the contract line it extends (overrun).
            unitPriceExclTax: { type: Number, default: null, min: 0 },
            catalogueItemId: { type: ObjectId, default: null },
            workItemId: { type: ObjectId, default: null },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    status: { type: String, enum: AMENDMENT_STATUSES, default: "draft" },
    lines: { type: [AmendmentLineSchema], default: [] },
    totals: { type: TotalsSchema, default: () => ({}) },
    contractTotalsBefore: { type: ContractTotalsSchema, default: () => ({}) },
    contractTotalsAfter: { type: ContractTotalsSchema, default: () => ({}) },
    validUntil: { type: Date, default: null },
    sentAt: { type: Date, default: null },
    sentTo: { type: [String], default: [] },
    signing: { type: SigningSchema, default: () => ({}) },
    pdfStorageKey: { type: String, default: null },
    pdfSha256: { type: String, default: null },
    signedPdfStorageKey: { type: String, default: null },
    signedPdfSha256: { type: String, default: null },
    appliedAt: { type: Date, default: null },
    // M07/B4: the immutable "contract" Document archiving the signed PDF (null until archived; the daily pass retries).
    archivedDocumentId: { type: ObjectId, ref: "Document", default: null },
    cancelledAt: { type: Date, default: null },
    // Garage sector (§8): the invoice billing this accepted additional work (field-service trades have no work items).
    invoiceId: { type: ObjectId, ref: "Invoice", default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

AmendmentSchema.index({ companyId: 1, projectId: 1, status: 1, createdAt: -1, _id: -1 });
AmendmentSchema.index({ companyId: 1, projectId: 1, createdAt: -1, _id: -1 });
AmendmentSchema.index(
  { "signing.tokenHash": 1 },
  { unique: true, name: "amendment_signing_token", partialFilterExpression: { "signing.tokenHash": { $type: "string" } } }
);
AmendmentSchema.index(
  { companyId: 1, number: 1 },
  { unique: true, name: "amendment_company_number", partialFilterExpression: { number: { $type: "string" } } }
);
// Expiry pass (cron): sent amendments past validUntil.
AmendmentSchema.index({ status: 1, validUntil: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Amendment: Model<any> = mongoose.models.Amendment || mongoose.model("Amendment", AmendmentSchema);
export default Amendment;
