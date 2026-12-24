import mongoose, { type Model } from "mongoose";

import { MATERIAL_REQUIREMENT_NOTES_MAX, MATERIAL_REQUIREMENT_STATUSES, MIN_QUANTITY } from "@/lib/materials/constants";

/**
 * M06 §4.1: what a project physically needs (separate from the quoted work items, which are never changed).
 * reservedQty / orderedQty / receivedQty / consumedQty and status are maintained by the stock ledger and PO services.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const MaterialRequirementSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    workItemId: { type: ObjectId, ref: "WorkItem", default: null },
    materialId: { type: ObjectId, ref: "Material", required: true },
    requiredQty: { type: Number, required: true, min: MIN_QUANTITY },
    reservedQty: { type: Number, default: 0, min: 0 },
    orderedQty: { type: Number, default: 0, min: 0 },
    receivedQty: { type: Number, default: 0, min: 0 },
    consumedQty: { type: Number, default: 0, min: 0 },
    // Client report 24 Dec 2026 P1-09: delivered on the site itself for this requirement and still there.
    siteQty: { type: Number, default: 0, min: 0 },
    neededBy: { type: Date, default: null },
    status: { type: String, enum: MATERIAL_REQUIREMENT_STATUSES, default: "open" },
    notes: { type: String, default: null, maxlength: MATERIAL_REQUIREMENT_NOTES_MAX },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

MaterialRequirementSchema.index({ companyId: 1, projectId: 1, status: 1 });
MaterialRequirementSchema.index({ companyId: 1, materialId: 1, status: 1 });
MaterialRequirementSchema.index({ companyId: 1, neededBy: 1, status: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MaterialRequirement: Model<any> = mongoose.models.MaterialRequirement || mongoose.model("MaterialRequirement", MaterialRequirementSchema);
export default MaterialRequirement;
