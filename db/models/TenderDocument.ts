import mongoose, { type Model } from "mongoose";

import { TENDER_ROW_KINDS, TENDER_SOURCE_TYPES, TENDER_STATUSES } from "@/lib/tenders/constants";

/**
 * M04 §4.1: an imported tender / bill of quantities (DPGF, DQE, bordereau). The ORIGINAL file is never modified
 * after upload (`original.*` is written once); extraction produces `rows` in the source order, the company reviews
 * them, then validates them into a quote. Additive to §4.1 (M04-D4): `rows[].hidden` (source rows are hidden,
 * never deleted, so the original structure can be restored), `rowsOriginal` (immutable extraction snapshot used by
 * reset-row), `extraction.progress` (status polling) and `extraction.removedHeaders` (repeated PDF page headers).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

export const TenderRowSchema = new mongoose.Schema(
  {
    rowId: { type: String, required: true },
    order: { type: Number, required: true },
    originalOrder: { type: Number, required: true },
    kind: { type: String, enum: TENDER_ROW_KINDS, required: true },
    number: { type: String, default: null, trim: true, maxlength: 40 },
    level: { type: Number, min: 0, max: 6, default: 0 },
    parentRowId: { type: String, default: null },
    description: { type: String, required: true, maxlength: 4000 },
    unit: { type: String, default: null, trim: true, maxlength: 20 },
    unitNormalized: { type: String, default: null },
    quantity: { type: Number, default: null, min: 0 },
    // Client report B3: a « moins-value » variant has a negative price (options only, checked by the row validator).
    unitPriceExcludingTax: { type: Number, default: null },
    vatRate: { type: Number, default: null, min: 0, max: 100 },
    sourceRef: {
      page: { type: Number, default: null },
      sheet: { type: String, default: null },
      cell: { type: String, default: null },
      line: { type: Number, default: null },
      bbox: { type: [Number], default: undefined },
    },
    confidence: { type: Number, min: 0, max: 1, default: 1 },
    issues: { type: [String], default: [] },
    editedByUser: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    // v3 I14: why the extraction hid the row (document_header / document_totals / document_conditions).
    hiddenReason: { type: String, default: null },
    // v3 I24: alerts checked by a person ("Vérifié").
    verified: { type: Boolean, default: false },
    // Client report B3: option / variant, out of the total; becomes a text line of the quote.
    option: { type: Boolean, default: false },
    // Client report 18 Dec 2026 B3: « PM » / « Inclus » printed instead of a price (a valid article at 0 €).
    mention: { type: String, enum: ["pm", "included", null], default: null },
  },
  { _id: false }
);

const TenderDocumentSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", default: null },
    clientId: { type: ObjectId, ref: "Client", default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    original: {
      storageKey: { type: String, required: true },
      fileName: { type: String, required: true },
      mimeType: { type: String, required: true },
      sizeBytes: { type: Number, required: true },
      sha256: { type: String, required: true },
      pageCount: { type: Number, default: null },
    },
    sourceType: { type: String, enum: TENDER_SOURCE_TYPES, required: true },
    status: { type: String, enum: TENDER_STATUSES, default: "uploaded", index: true },
    extraction: {
      method: { type: [String], default: [] },
      startedAt: Date,
      finishedAt: Date,
      durationMs: Number,
      ocrMeanConfidence: { type: Number, default: null },
      aiModel: { type: String, default: null },
      error: { type: String, default: null },
      attempts: { type: Number, default: 0 },
      columnMap: { type: mongoose.Schema.Types.Mixed, default: null },
      progress: { type: Number, default: 0, min: 0, max: 100 },
      removedHeaders: { type: [String], default: [] },
    },
    rows: { type: [TenderRowSchema], default: [] },
    // v3 I14: header / totals / conditions found in the document (lib/tenders/document-info.ts).
    documentInfo: { type: mongoose.Schema.Types.Mixed, default: null },
    rowsOriginal: { type: [TenderRowSchema], default: [] },
    stats: { rowCount: Number, itemCount: Number, sectionCount: Number, issueCount: Number },
    quoteId: { type: ObjectId, ref: "Quote", default: null },
    validatedAt: { type: Date, default: null },
    validatedBy: { type: ObjectId, ref: "User", default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// M04-D37: the list sorts by {createdAt: -1, _id: -1} (stable pages), so the list indexes end with _id: -1 and the
// page is read in index order (no blocking in-memory SORT of the company's tenders).
TenderDocumentSchema.index({ companyId: 1, status: 1, createdAt: -1, _id: -1 });
TenderDocumentSchema.index({ companyId: 1, projectId: 1 });
TenderDocumentSchema.index({ companyId: 1, "original.sha256": 1 });
// M04-D5 (additive): the unfiltered list (newest first) and the per-client filter.
TenderDocumentSchema.index({ companyId: 1, createdAt: -1, _id: -1 });
TenderDocumentSchema.index({ companyId: 1, clientId: 1, createdAt: -1, _id: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TenderDocument: Model<any> = mongoose.models.TenderDocument || mongoose.model("TenderDocument", TenderDocumentSchema);
export default TenderDocument;
