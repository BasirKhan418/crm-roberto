import mongoose, { type Model } from "mongoose";

import { ADMIN_DOCUMENT_TYPES, DOCUMENT_CATEGORIES } from "@/lib/documents/constants";

/**
 * M03 §4.4: a logical file with append-only versions (max 100). Bytes live in private storage under
 * companies/<companyId>/documents/…; downloads go through an authorized route (presigned GET ≤ 300 s).
 * Bind the model as `DocumentModel` in code (`Document` is a DOM global).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const VersionSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true, min: 1 },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true, maxlength: 255 },
    size: { type: Number, required: true, min: 0 },
    sha256: { type: String, default: null },
    uploadedBy: { type: ObjectId, ref: "User", required: true },
    uploadedAt: { type: Date, required: true },
    note: { type: String, default: null, maxlength: 500 },
  },
  { _id: true }
);

const DocumentSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    name: { type: String, required: true, maxlength: 200, trim: true },
    category: { type: String, enum: DOCUMENT_CATEGORIES, default: "other" },
    /** Client spec 21 Dec 2026 §3.7: the company's own category (null = by the legacy `category`, else « Autres »). */
    categoryId: { type: ObjectId, ref: "DocumentCategory", default: null },
    projectId: { type: ObjectId, ref: "Project", default: null },
    clientId: { type: ObjectId, ref: "Client", default: null },
    supplierId: { type: ObjectId, ref: "Supplier", default: null },
    // Garage sector (§9): the insurance claim this file belongs to (also linked to the customer and the repair order).
    claimId: { type: ObjectId, ref: "InsuranceClaim", default: null },
    // Fleet & equipment (client request 18 Dec 2026): the vehicle / machine / tool this file or photo belongs to.
    resourceId: { type: ObjectId, ref: "WorkshopResource", default: null },
    versions: { type: [VersionSchema], default: [] },
    currentVersion: { type: Number, default: 1 },
    tags: { type: [String], default: [] },
    // M07/B6: archived signed documents (signed completion report / amendment) are immutable: no new version, no
    // rename, no delete (document routes answer 409 documents.immutable).
    immutable: { type: Boolean, default: false },
    // Client spec 21 Dec 2026 §2.6: a company administrative document (insurance, certificate) and its expiry date.
    adminType: { type: String, enum: [...ADMIN_DOCUMENT_TYPES, null], default: null },
    expiresAt: { type: Date, default: null },
    // Expiry reminders already sent for the current date ("30", "7"); cleared when the date changes.
    expiryReminders: { type: [String], default: [] },
    /**
     * Client report 28 Dec 2026 BUG-10: what a file made by the application is about (« statement:<invoiceId> »). One
     * live document per key: making the file again adds a version (v2, v3…), never a second record. Null: any other file.
     */
    originKey: { type: String, default: null, maxlength: 200 },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

DocumentSchema.index({ companyId: 1, projectId: 1, updatedAt: -1 });
DocumentSchema.index({ companyId: 1, clientId: 1, updatedAt: -1 });
DocumentSchema.index({ companyId: 1, category: 1 });
DocumentSchema.index({ companyId: 1, categoryId: 1 }, { partialFilterExpression: { categoryId: { $type: "objectId" } } });
DocumentSchema.index({ companyId: 1, claimId: 1, updatedAt: -1 }, { partialFilterExpression: { claimId: { $type: "objectId" } } });
DocumentSchema.index({ companyId: 1, resourceId: 1, updatedAt: -1 }, { partialFilterExpression: { resourceId: { $type: "objectId" } } });
// Client spec 21 Dec 2026 §2.6: expiry reminders of the company documents.
DocumentSchema.index({ expiresAt: 1 }, { partialFilterExpression: { adminType: { $type: "string" }, deletedAt: null } });
// M03-D29 (additive): the global Documents list (sorted by updatedAt) and the "storage key used once" check.
DocumentSchema.index({ companyId: 1, updatedAt: -1 });
DocumentSchema.index({ companyId: 1, "versions.storageKey": 1 });
// Client report 28 Dec 2026 BUG-10: two requests at the same moment cannot file the same generated document twice.
DocumentSchema.index({ companyId: 1, originKey: 1 }, { unique: true, partialFilterExpression: { originKey: { $type: "string" }, deletedAt: null } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DocumentModel: Model<any> = mongoose.models.Document || mongoose.model("Document", DocumentSchema);
export default DocumentModel;
