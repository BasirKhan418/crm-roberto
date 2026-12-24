import mongoose, { type Model } from "mongoose";

import { TENDER_ZONE_KINDS } from "@/lib/tenders/zones";

/**
 * Client spec 21 Dec 2026 §4.2: « Si l'entreprise générale impose son propre modèle de décompte » — the GC's template
 * (a project document, never modified) filled with free-text zones placed like on a tender (§2.4), one per situation.
 * The filled copy is a new project document.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const StatementZoneSchema = new mongoose.Schema(
  {
    zoneId: { type: String, required: true },
    rowId: { type: String, default: null },
    kind: { type: String, enum: TENDER_ZONE_KINDS, required: true },
    page: { type: Number, required: true, min: 1 },
    // [x, y, width, height] in PDF points, origin at the TOP-LEFT corner of the page.
    bbox: { type: [Number], required: true },
    userPlaced: { type: Boolean, default: true },
    fontSize: { type: Number, default: null, min: 4, max: 24 },
    text: { type: String, default: null, maxlength: 300 },
    // Client report 24 Dec 2026 P2-10: a figure of the situation, read again for each situation.
    valueKey: { type: String, default: null, maxlength: 40 },
  },
  { _id: false }
);

const StatementTemplateSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    invoiceId: { type: ObjectId, ref: "Invoice", required: true },
    sourceDocumentId: { type: ObjectId, ref: "Document", required: true },
    zones: { type: [StatementZoneSchema], default: [] },
    filledDocumentId: { type: ObjectId, ref: "Document", default: null },
    filledAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", default: null },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

StatementTemplateSchema.index({ companyId: 1, invoiceId: 1 }, { unique: true });
// The latest template of a project, else of a general contractor (P2-11).
StatementTemplateSchema.index({ companyId: 1, projectId: 1, updatedAt: -1 });

export type StatementTemplateDoc = mongoose.InferSchemaType<typeof StatementTemplateSchema> & { _id: mongoose.Types.ObjectId };

const StatementTemplate: Model<StatementTemplateDoc> =
  (mongoose.models.StatementTemplate as Model<StatementTemplateDoc>) || mongoose.model<StatementTemplateDoc>("StatementTemplate", StatementTemplateSchema);

export default StatementTemplate;
