import mongoose, { type Model } from "mongoose";

import { STOCK_MOVEMENT_NOTE_MAX, STOCK_MOVEMENT_TYPES } from "@/lib/materials/constants";

/**
 * M06 §4.1: append-only stock ledger (never updated or deleted). quantity is always positive; the sign comes from
 * the type (adjustment carries its sign in `quantity`, see lib/materials/stock-ledger.ts). Written only by
 * recordMovement() inside the same transaction as the Material caches and the requirement quantities.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const StockMovementSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    materialId: { type: ObjectId, ref: "Material", required: true },
    type: { type: String, enum: STOCK_MOVEMENT_TYPES, required: true },
    quantity: { type: Number, required: true },
    projectId: { type: ObjectId, ref: "Project", default: null },
    requirementId: { type: ObjectId, ref: "MaterialRequirement", default: null },
    purchaseOrderId: { type: ObjectId, ref: "PurchaseOrder", default: null },
    purchaseOrderLineId: { type: ObjectId, default: null },
    unitCostExclTax: { type: Number, default: null },
    /**
     * Client report 24 Dec 2026 P1-09: returns only: the goods came from the depot, or were delivered on site by a supplier
     * (null on older returns = the depot). site_receipt / site_consumption never touch the stock of the depot.
     */
    origin: { type: String, enum: ["depot", "site", null], default: null },
    note: { type: String, default: null, maxlength: STOCK_MOVEMENT_NOTE_MAX },
    performedBy: { type: ObjectId, ref: "User", required: true },
    occurredAt: { type: Date, default: () => new Date() },
    idempotencyKey: { type: String, default: null },
    /**
     * M06/B2: part of a consumption drawn from the requirement's reservation (0 for every other type). Stored so the
     * ledger replay (recomputeStock) does not depend on the order of the movements:
     * reserved = Σ reservation − Σ release − Σ fromReservedQty.
     */
    fromReservedQty: { type: Number, default: 0, min: 0 },
    /** M06/B3: optional site photo proving a consumption (ProjectMedia of the same company and project). */
    mediaId: { type: ObjectId, ref: "ProjectMedia", default: null },
  },
  { timestamps: true }
);

StockMovementSchema.index({ companyId: 1, materialId: 1, occurredAt: -1 });
StockMovementSchema.index({ companyId: 1, projectId: 1, type: 1 });
// M06/B3: GET /api/materials/[id]/movements sorts { occurredAt: -1, _id: -1 } (stable tiebreak, no SORT stage).
StockMovementSchema.index({ companyId: 1, materialId: 1, occurredAt: -1, _id: -1 }, { name: "stock_movement_material_history" });
// M06/B5: project timeline (receipts / consumption of a project, cursor (occurredAt, _id) desc, no SORT stage).
StockMovementSchema.index({ companyId: 1, projectId: 1, occurredAt: -1, _id: -1 }, { name: "stock_movement_project_timeline" });
StockMovementSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } }, name: "stock_movement_idempotency" }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const StockMovement: Model<any> = mongoose.models.StockMovement || mongoose.model("StockMovement", StockMovementSchema);
export default StockMovement;
