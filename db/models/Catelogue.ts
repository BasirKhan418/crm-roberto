import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

export type CatalogueItemType = "product" | "service";

const CatalogueItemSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Required since M10/B2 (scripts/migrations/20261206-finalize-company-scope.ts verifies no record lacks it).
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true, // M10/B2: closes the M01 transition (every legacy record carries its company)
      default: null,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    name: {
      type: String,
      required: [true, "Item name is required"],
      trim: true,
      maxlength: [200, "Name cannot exceed 200 characters"],
    },
    priceExcludingTax: {
      type: Number,
      required: [true, "Price is required"],
      min: [0, "Price cannot be negative"],
    },
    // M03/B6: purchase/cost price excl. VAT, same unit as priceExcludingTax (cents). Stripped from responses
    // without projectFinancials:view and without catalogue:manage (lib/financials/catalogue.ts).
    costPriceExcludingTax: {
      type: Number,
      default: null,
      min: [0, "Cost price cannot be negative"],
    },
    priceIncludingTax: {
      type: Number,
      required: [true, "Price including tax is required"],
      min: [0, "Price including tax cannot be negative"],
    },
    // Client report 16 Dec 2026: the unit the item is sold in (m², heure…), copied onto a quote line when the item is
    // picked. Free text like the quote line's unit (lib/units/catalog.ts suggests); null = no unit.
    unit: {
      type: String,
      trim: true,
      default: null,
      maxlength: [20, "Unit cannot exceed 20 characters"],
    },
    vatRate: {
      type: Number,
      required: [true, "VAT rate is required"],
      default: 17,
      min: [0, "VAT rate cannot be negative"],
      max: [100, "VAT rate cannot exceed 100"],
    },
    currency: {
      type: String,
      required: true,
      default: "EUR",
      enum: {
        values: ["EUR"],
        message: "Currency must be EUR",
      },
    },
    type: {
      type: String,
      required: [true, "Item type is required"],
      enum: {
        values: ["product", "service"],
        message: "Type must be either 'product' or 'service'",
      },
    },
    description: {
      type: String,
      trim: true,
      default: null,
      maxlength: [1000, "Description cannot exceed 1000 characters"],
    },
    attachmentUrl: {
      type: String,
      trim: true,
      default: null,
    },
    attachmentKey: {
      type: String,
      trim: true,
      default: null,
    },
    attachmentMimeType: {
      type: String,
      trim: true,
      default: null,
    },
    attachmentName: {
      type: String,
      trim: true,
      default: null,
    },
    // M02 §4.2: per-company custom field values { [key]: value } (validated by lib/custom-fields/server.ts).
    customFields: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // M02 §4.4: internal workflow step, ADDITIONAL to any status field (never replaces it).
    workflowStep: {
      type: String,
      default: null,
    },
    workflowHistory: {
      type: [
        {
          _id: false,
          from: { type: String, default: null },
          to: { type: String, required: true },
          by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
          at: { type: Date, default: Date.now },
          comment: { type: String, default: null, maxlength: 1000 },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);
CatalogueItemSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

// M02 §4.4: records per workflow step.
CatalogueItemSchema.index({ companyId: 1, workflowStep: 1, updatedAt: -1 });

CatalogueItemSchema.index({ user: 1, createdAt: -1 });

CatalogueItemSchema.index({ user: 1, type: 1 });

CatalogueItemSchema.index(
  { name: "text", description: "text" },
  { name: "catalogue_search_index" }
);
CatalogueItemSchema.index({ companyId: 1, createdAt: -1 });

export default mongoose.models.Catalogue ||
  mongoose.model("Catalogue", CatalogueItemSchema);