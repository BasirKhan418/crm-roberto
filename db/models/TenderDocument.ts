import mongoose, { type Model } from "mongoose";

import { TENDER_ROW_KINDS, TENDER_SOURCE_TYPES, TENDER_STATUSES } from "@/lib/tenders/constants";
import { TENDER_ACCEPT_CHANNELS, TENDER_ATTACHMENT_KINDS, TENDER_RESPONSE_STATUSES } from "@/lib/tenders/response";
import { TENDER_SUBTOTAL_KINDS, TENDER_ZONE_KINDS } from "@/lib/tenders/zones";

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
      // Client report 24 Dec 2026: every line of the row ([page, x, y, width, height]) and the page of its quantity.
      boxes: { type: [[Number]], default: undefined },
      quantityPage: { type: Number, default: undefined },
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
    // Client spec 21 Dec 2026 §2.4: an option is printed « Variante » instead of « Option » (both out of the total).
    variant: { type: Boolean, default: false },
    // §2.3: « Marque et produit proposé : …… (fiche technique à joindre) » under the position.
    proposedProduct: { type: String, default: null, trim: true, maxlength: 300 },
    requiresDatasheet: { type: Boolean, default: false },
    // §2.3: « À REPORTER » (bottom of a page) / « REPORT » (top of the next page) / « TOTAL »: never a quote line.
    subtotalKind: { type: String, enum: [...TENDER_SUBTOTAL_KINDS, null], default: null },
    // §2.4: special line added by the user on the response screen (not in the original document).
    addedByUser: { type: Boolean, default: false },
  },
  { _id: false }
);

/** Client spec 21 Dec 2026 §2.3 / §2.4: a place on a page of the original PDF where a value is written. */
const TenderZoneSchema = new mongoose.Schema(
  {
    zoneId: { type: String, required: true },
    rowId: { type: String, default: null },
    kind: { type: String, enum: TENDER_ZONE_KINDS, required: true },
    page: { type: Number, required: true, min: 1 },
    // [x, y, width, height] in PDF points, origin at the TOP-LEFT corner of the page (like the screen).
    bbox: { type: [Number], required: true },
    userPlaced: { type: Boolean, default: false },
    fontSize: { type: Number, default: null, min: 4, max: 24 },
    // Free text of a zone with no row (e.g. a date or a signature place the user added).
    text: { type: String, default: null, maxlength: 300 },
  },
  { _id: false }
);

const TenderAttachmentSchema = new mongoose.Schema(
  {
    attachmentId: { type: String, required: true },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 0 },
    kind: { type: String, enum: TENDER_ATTACHMENT_KINDS, default: "plan" },
    rowId: { type: String, default: null },
    uploadedAt: { type: Date, default: null },
    uploadedBy: { type: ObjectId, ref: "User", default: null },
  },
  { _id: false }
);

const TenderStoredFileSchema = new mongoose.Schema(
  {
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, default: 0 },
    generatedAt: { type: Date, default: null },
    // Priced bordereau: fingerprint of the prices and positions it was made from (lib/tenders/priced-fingerprint.ts).
    fingerprint: { type: String, default: null },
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
    // ── Client spec 21 Dec 2026 §2 (AO): the answer to the general contractor ───────────────────────────────────
    responseStatus: { type: String, enum: TENDER_RESPONSE_STATUSES, default: "received" },
    // §2.2: typed by the user at import (nothing is read from the e-mail).
    response: {
      senderEmail: { type: String, default: null, trim: true, lowercase: true, maxlength: 254 },
      // Client list 23 Dec 2026 §1: who sent it, linked to an existing contact when there is one.
      senderName: { type: String, default: null, trim: true, maxlength: 120 },
      senderPhone: { type: String, default: null, trim: true, maxlength: 40 },
      senderClientId: { type: ObjectId, ref: "Client", default: null },
      senderSupplierId: { type: ObjectId, ref: "Supplier", default: null },
      ccEmails: { type: [String], default: [] },
      contact: {
        name: { type: String, default: null, trim: true, maxlength: 120 },
        email: { type: String, default: null, trim: true, lowercase: true, maxlength: 254 },
        phone: { type: String, default: null, trim: true, maxlength: 40 },
      },
      projectReference: { type: String, default: null, trim: true, maxlength: 120 },
      siteLocation: { type: String, default: null, trim: true, maxlength: 200 },
      lot: { type: String, default: null, trim: true, maxlength: 120 },
      submissionDeadline: { type: Date, default: null },
      plannedStartDate: { type: Date, default: null },
      attachments: { type: [TenderAttachmentSchema], default: [] },
      // Reminders already sent for the current deadline ("3", "1"); cleared when the deadline changes.
      deadlineReminders: { type: [String], default: [] },
    },
    // §2.3 / §2.4: the places where the prices are written on the original PDF.
    zones: { type: [TenderZoneSchema], default: [] },
    zonesDetectedAt: { type: Date, default: null },
    // Client list 23 Dec 2026 §1: every article has been given a position (lib/tenders/zones-backfill.ts).
    zonesFilledAt: { type: Date, default: null },
    // Client report 27 Dec 2026: rules the zones were made with (TENDER_ZONES_VERSION); an older tender is completed once.
    zonesVersion: { type: Number, default: 0 },
    // §2.4: global percentage under the TOTAL (negative = discount, positive = mark-up) and the cover letter.
    pricing: {
      adjustmentPercent: { type: Number, default: 0, min: -100, max: 1000 },
      vatRate: { type: Number, default: 17, min: 0, max: 100 },
      validityDays: { type: Number, default: 90, min: 1, max: 730 },
      leadTime: { type: String, default: null, maxlength: 300 },
      reservations: { type: String, default: null, maxlength: 4000 },
      // Client report 28 Dec 2026: the signatory chosen for the offer letter (full name and position).
      signatoryName: { type: String, default: null, maxlength: 120 },
      signatoryTitle: { type: String, default: null, maxlength: 120 },
      updatedAt: { type: Date, default: null },
    },
    pricedFile: { type: TenderStoredFileSchema, default: null },
    offerLetter: { type: TenderStoredFileSchema, default: null },
    // Client report 24 Dec 2026 P1-05: the prices of the last offer sent, and when someone confirmed changing them.
    sentOffer: { type: mongoose.Schema.Types.Mixed, default: null },
    sentOfferUnlockedAt: { type: Date, default: null },
    answeredAt: { type: Date, default: null },
    answerSendId: { type: ObjectId, ref: "DocumentSend", default: null },
    // §2.5 « Marquer comme accepté ».
    acceptance: {
      channel: { type: String, enum: [...TENDER_ACCEPT_CHANNELS, null], default: null },
      date: { type: Date, default: null },
      contactName: { type: String, default: null, maxlength: 120 },
      contactPhone: { type: String, default: null, maxlength: 40 },
      contactEmail: { type: String, default: null, maxlength: 254 },
      location: { type: String, default: null, maxlength: 300 },
      orderReference: { type: String, default: null, maxlength: 120 },
      note: { type: String, default: null, maxlength: 2000 },
      attachmentId: { type: String, default: null },
      recordedAt: { type: Date, default: null },
      recordedBy: { type: ObjectId, ref: "User", default: null },
    },
    // §2.5 « Refusé » / « Sans suite » with an optional reason.
    closure: {
      reason: { type: String, default: null, maxlength: 2000 },
      at: { type: Date, default: null },
      by: { type: ObjectId, ref: "User", default: null },
    },
    responseHistory: {
      type: [new mongoose.Schema({ status: String, at: Date, by: { type: ObjectId, ref: "User" } }, { _id: false })],
      default: [],
    },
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
// Client spec 21 Dec 2026 §2.2: the daily deadline reminder pass.
TenderDocumentSchema.index({ "response.submissionDeadline": 1, responseStatus: 1 }, { partialFilterExpression: { "response.submissionDeadline": { $type: "date" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TenderDocument: Model<any> = mongoose.models.TenderDocument || mongoose.model("TenderDocument", TenderDocumentSchema);
export default TenderDocument;
