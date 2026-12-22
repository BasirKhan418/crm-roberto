import mongoose, { type Model } from "mongoose";

import {
  DEFAULT_MATERIAL_VAT_RATE,
  MATERIAL_CATEGORY_MAX,
  MATERIAL_DESCRIPTION_MAX,
  MATERIAL_NAME_MAX,
  MATERIAL_SKU_MAX,
  MATERIAL_UNIT_MAX,
} from "@/lib/materials/constants";

/**
 * M06 §4.1: a purchasing / stock material (separate from the sales catalogue, optionally linked to it).
 * stockOnHand / stockReserved are DERIVED caches maintained ONLY by lib/materials/stock-ledger.ts inside a transaction.
 * purchasePriceExclTax is euros (catalogue cost rule, M06-D5: hidden and not writable without the right).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const MaterialSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    sku: { type: String, trim: true, maxlength: MATERIAL_SKU_MAX, default: null },
    name: { type: String, required: true, trim: true, maxlength: MATERIAL_NAME_MAX },
    description: { type: String, default: null, maxlength: MATERIAL_DESCRIPTION_MAX },
    unit: { type: String, required: true, trim: true, maxlength: MATERIAL_UNIT_MAX },
    category: { type: String, default: null, maxlength: MATERIAL_CATEGORY_MAX },
    catalogueItemId: { type: ObjectId, ref: "CatalogueItem", default: null },
    defaultSupplierId: { type: ObjectId, ref: "Supplier", default: null },
    // Client spec 21 Dec 2026 §5.2: depot stock without a mandatory price — null = no price typed (shown « – »).
    purchasePriceExclTax: { type: Number, default: null, min: 0 },
    vatRate: { type: Number, default: DEFAULT_MATERIAL_VAT_RATE, min: 0, max: 100 },
    reorderLevel: { type: Number, default: 0, min: 0 },
    stockOnHand: { type: Number, default: 0 },
    stockReserved: { type: Number, default: 0 },
    /**
     * Client spec 21 Dec 2026 §5.2: stock is kept in the base unit (`unit`); a pack (palette, roll, bucket…) holds
     * `contentQty` base units — « 3 palettes » received = 3 × contentQty. Null = no pack.
     */
    packaging: {
      type: new mongoose.Schema({ label: { type: String, trim: true, maxlength: 40, required: true }, contentQty: { type: Number, required: true, min: 0.001 } }, { _id: false }),
      default: null,
    },
    /** §5.2: wastage added when a quote quantity becomes a purchase (10 → 250 m² ordered as 275 m²). */
    wastagePercent: { type: Number, default: 0, min: 0, max: 100 },
    /** §5.2: where it is stored at the depot (aisle, shelf…). */
    location: { type: String, default: null, trim: true, maxlength: 120 },
    /**
     * §5.3: price and delivery of each supplier offer for this article (price requests), newest last, at most 50.
     * Purchase money (euros excl. VAT): hidden like purchasePriceExclTax from users without the cost right.
     */
    priceHistory: {
      type: [
        new mongoose.Schema(
          {
            supplierId: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier", required: true },
            supplierName: { type: String, default: "" },
            unitPriceExclTax: { type: Number, required: true, min: 0 },
            deliveryDate: { type: Date, default: null },
            leadDays: { type: Number, default: null },
            accepted: { type: Boolean, default: false },
            priceRequestId: { type: mongoose.Schema.Types.ObjectId, ref: "PriceRequest", default: null },
            at: { type: Date, default: () => new Date() },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    externalRef: {
      provider: { type: String, default: null },
      id: { type: String, default: null },
    },
    isActive: { type: Boolean, default: true },
    createdBy: { type: ObjectId, ref: "User", default: null },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

MaterialSchema.index({ companyId: 1, name: 1 });
MaterialSchema.index({ companyId: 1, sku: 1 }, { unique: true, partialFilterExpression: { sku: { $type: "string" } }, name: "material_company_sku" });
MaterialSchema.index({ companyId: 1, isActive: 1, updatedAt: -1 });
// M06/B3: GET /api/materials sorts { name: 1, _id: 1 } (stable tiebreak served by the index, no SORT stage).
MaterialSchema.index({ companyId: 1, name: 1, _id: 1 }, { name: "material_list" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Material: Model<any> = mongoose.models.Material || mongoose.model("Material", MaterialSchema);
export default Material;
