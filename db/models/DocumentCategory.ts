import mongoose, { type Model } from "mongoose";

import { DOCUMENT_CATEGORY_NAME_MAX, DOCUMENT_CATEGORY_SCOPES } from "@/lib/documents/categories";

/**
 * Client spec 21 Dec 2026 §3.7: a document category of the company (company area or site area), optionally under a
 * parent (one level: TVA › Déclarations 2026). Defaults carry a `systemKey` (seeded once; `name` null = the default
 * name in the user's language). Deleting soft-deletes (the default is never re-seeded) and moves its documents to
 * « Autres » (categoryId null).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const DocumentCategorySchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    scope: { type: String, enum: DOCUMENT_CATEGORY_SCOPES, required: true },
    name: { type: String, default: null, trim: true, maxlength: DOCUMENT_CATEGORY_NAME_MAX },
    systemKey: { type: String, default: null },
    parentId: { type: ObjectId, ref: "DocumentCategory", default: null },
    order: { type: Number, default: 0 },
    createdBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

DocumentCategorySchema.index({ companyId: 1, scope: 1, parentId: 1, order: 1 });
DocumentCategorySchema.index({ companyId: 1, scope: 1, systemKey: 1 }, { unique: true, partialFilterExpression: { systemKey: { $type: "string" } }, name: "document_category_system_key" });

export type DocumentCategoryDoc = mongoose.InferSchemaType<typeof DocumentCategorySchema> & { _id: mongoose.Types.ObjectId };

const DocumentCategoryModel: Model<DocumentCategoryDoc> =
  (mongoose.models.DocumentCategory as Model<DocumentCategoryDoc>) || mongoose.model<DocumentCategoryDoc>("DocumentCategory", DocumentCategorySchema);
export default DocumentCategoryModel;
