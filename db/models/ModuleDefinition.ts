import mongoose from "mongoose";

/**
 * M09 §4.1: platform-level module catalogue entry (NO companyId; admin-only collection).
 * `key` equals a company feature key (lib/company-features.ts COMPANY_FEATURE_KEYS) or a core module key
 * (lib/modules/catalogue.ts). Prices are integer cents. Stripe ids are M11 placeholders (never used in M09).
 */
export const MODULE_CATEGORIES = ["core", "addon", "premium"] as const;
export type ModuleCategory = (typeof MODULE_CATEGORIES)[number];
export const CATALOGUE_VISIBILITIES = ["public", "private", "company_specific"] as const;
export type CatalogueVisibility = (typeof CATALOGUE_VISIBILITIES)[number];

const LocalizedSchema = new mongoose.Schema({ en: { type: String, default: "" }, fr: { type: String, default: "" } }, { _id: false });

export const PricesSchema = new mongoose.Schema(
  {
    monthlyCents: { type: Number, default: null, min: 0 },
    yearlyCents: { type: Number, default: null, min: 0 },
    currency: { type: String, default: "EUR" },
  },
  { _id: false }
);

export const PriceHistorySchema = new mongoose.Schema(
  {
    monthlyCents: { type: Number, default: null },
    yearlyCents: { type: Number, default: null },
    changedAt: { type: Date, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { _id: false }
);

export const StripePriceIdsSchema = new mongoose.Schema(
  { monthly: { type: String, default: null }, yearly: { type: String, default: null } },
  { _id: false }
);

const ModuleDefinitionSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    name: { type: LocalizedSchema, default: () => ({}) },
    description: { type: LocalizedSchema, default: () => ({}) },
    category: { type: String, enum: MODULE_CATEGORIES, required: true },
    moduleKeys: { type: [String], default: [] },
    dependsOn: { type: [String], default: [] },
    visibility: { type: String, enum: CATALOGUE_VISIBILITIES, default: "public" },
    allowedCompanyIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    prices: { type: PricesSchema, default: () => ({}) },
    trialDays: { type: Number, default: 0, min: 0 },
    quota: {
      storageGb: { type: Number, default: null, min: 0 },
      voiceMinutes: { type: Number, default: null, min: 0 },
      videoMinutes: { type: Number, default: null, min: 0 },
      aiTranscriptionMinutes: { type: Number, default: null, min: 0 },
    },
    // M11 placeholders (do not use yet)
    stripeProductId: { type: String, default: null },
    stripePriceIds: { type: StripePriceIdsSchema, default: () => ({}) },
    priceHistory: { type: [PriceHistorySchema], default: [] },
    metadata: { type: Map, of: String, default: () => new Map() },
  },
  { timestamps: true }
);

ModuleDefinitionSchema.index({ isActive: 1, sortOrder: 1 });

export default mongoose.models.ModuleDefinition || mongoose.model("ModuleDefinition", ModuleDefinitionSchema);
