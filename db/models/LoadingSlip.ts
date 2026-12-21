import mongoose, { type Model } from "mongoose";

/**
 * Client spec 21 Dec 2026 §3.5: « bon de chargement » — what the site lead loads at the depot for a project (direction
 * "out" → stock exits, one consumption movement per line) or brings back (direction "return" → stock in, one return
 * movement per line). Never edited: a mistake is corrected by a slip in the other direction. Numbered per company.
 */
export const LOADING_SLIP_DIRECTIONS = ["out", "return"] as const;
export type LoadingSlipDirection = (typeof LOADING_SLIP_DIRECTIONS)[number];
export const LOADING_SLIP_LINES_MAX = 100;
export const LOADING_SLIP_NOTE_MAX = 2000;

const ObjectId = mongoose.Schema.Types.ObjectId;

const LoadingSlipLineSchema = new mongoose.Schema(
  {
    materialId: { type: ObjectId, ref: "Material", required: true },
    /** Name / unit of that moment (the slip stays readable if the material is renamed). */
    name: { type: String, required: true, maxlength: 300 },
    unit: { type: String, default: "", maxlength: 40 },
    /** In the material's base unit (what moved). */
    quantity: { type: Number, required: true, min: 0 },
    /** What was typed: base unit, or packs (palettes, rolls…) × the material's pack content. */
    unitInput: { type: String, enum: ["base", "pack"], default: "base" },
    packCount: { type: Number, default: null },
    movementId: { type: ObjectId, ref: "StockMovement", default: null },
  },
  { _id: true }
);

const LoadingSlipSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    number: { type: Number, required: true, min: 1 },
    direction: { type: String, enum: LOADING_SLIP_DIRECTIONS, required: true },
    lines: { type: [LoadingSlipLineSchema], default: [] },
    note: { type: String, default: null, maxlength: LOADING_SLIP_NOTE_MAX },
    createdBy: { type: ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

LoadingSlipSchema.index({ companyId: 1, number: 1 }, { unique: true, name: "loading_slip_company_number" });
LoadingSlipSchema.index({ companyId: 1, projectId: 1, createdAt: -1 });

export type LoadingSlipDoc = mongoose.InferSchemaType<typeof LoadingSlipSchema> & { _id: mongoose.Types.ObjectId };

const LoadingSlip: Model<LoadingSlipDoc> = (mongoose.models.LoadingSlip as Model<LoadingSlipDoc>) || mongoose.model<LoadingSlipDoc>("LoadingSlip", LoadingSlipSchema);
export default LoadingSlip;
