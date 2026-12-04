import mongoose from "mongoose";

import { CATALOGUE_VISIBILITIES, PriceHistorySchema, PricesSchema, StripePriceIdsSchema } from "@/db/models/ModuleDefinition";

/** M09 §4.2: platform-level plan (NO companyId). Prices integer cents; null limits = unlimited. */
const LocalizedSchema = new mongoose.Schema({ en: { type: String, default: "" }, fr: { type: String, default: "" } }, { _id: false });

const PlanSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    name: { type: LocalizedSchema, default: () => ({}) },
    description: { type: LocalizedSchema, default: () => ({}) },
    includedModuleKeys: { type: [String], default: [] },
    limits: {
      maxUsers: { type: Number, default: null, min: 1 },
      storageGb: { type: Number, default: null, min: 1 },
    },
    prices: { type: PricesSchema, default: () => ({}) },
    trialDays: { type: Number, default: 14, min: 0 },
    visibility: { type: String, enum: CATALOGUE_VISIBILITIES, default: "public" },
    allowedCompanyIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    highlight: { type: Boolean, default: false },
    // M11 placeholders (do not use yet)
    stripeProductId: { type: String, default: null },
    stripePriceIds: { type: StripePriceIdsSchema, default: () => ({}) },
    priceHistory: { type: [PriceHistorySchema], default: [] },
    metadata: { type: Map, of: String, default: () => new Map() },
  },
  { timestamps: true }
);

PlanSchema.index({ isActive: 1, sortOrder: 1 });

export default mongoose.models.Plan || mongoose.model("Plan", PlanSchema);
