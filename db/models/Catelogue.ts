import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

export type CatalogueItemType = "product" | "service";

const CatalogueItemSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Not required during the transition; M10 makes it required after production verification.
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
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
    priceIncludingTax: {
      type: Number,
      required: [true, "Price including tax is required"],
      min: [0, "Price including tax cannot be negative"],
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
  },
  { timestamps: true }
);
CatalogueItemSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

CatalogueItemSchema.index({ user: 1, createdAt: -1 });

CatalogueItemSchema.index({ user: 1, type: 1 });

CatalogueItemSchema.index(
  { name: "text", description: "text" },
  { name: "catalogue_search_index" }
);
CatalogueItemSchema.index({ companyId: 1, createdAt: -1 });

export default mongoose.models.Catalogue ||
  mongoose.model("Catalogue", CatalogueItemSchema);