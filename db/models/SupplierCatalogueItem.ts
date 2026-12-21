import mongoose, { type Model } from "mongoose";

/**
 * Client spec 21 Dec 2026 §5.1: one article of a supplier's own catalogue (their price list, imported from Excel/CSV
 * on the supplier record). Kept apart from the sales catalogue (CatalogueItem) and from the stock (Material): the quote,
 * the extra-work report and the price requests search it with a supplier badge. Money is euros excl. VAT (like the
 * purchase side: Material.purchasePriceExclTax, PurchaseOrder lines). `negotiatedPriceExclTax` is the price obtained
 * through a price request (§5.3), kept next to the list price; `priceHistory` keeps every offer (price + lead time).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const PriceHistorySchema = new mongoose.Schema(
  {
    unitPriceExclTax: { type: Number, required: true, min: 0 },
    deliveryDate: { type: Date, default: null },
    leadDays: { type: Number, default: null, min: 0 },
    source: { type: String, enum: ["price_request", "manual", "import"], default: "manual" },
    priceRequestId: { type: ObjectId, ref: "PriceRequest", default: null },
    at: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const SupplierCatalogueItemSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    supplierId: { type: ObjectId, ref: "Supplier", required: true },
    reference: { type: String, trim: true, maxlength: 80, default: null },
    name: { type: String, required: true, trim: true, maxlength: 300 },
    unit: { type: String, trim: true, maxlength: 30, default: null },
    /** « Palette de 24 », « Rouleau de 10 m² »: free label + content in the article's unit. */
    packaging: {
      type: new mongoose.Schema({ label: { type: String, trim: true, maxlength: 60, required: true }, contentQty: { type: Number, default: null, min: 0 } }, { _id: false }),
      default: null,
    },
    listPriceExclTax: { type: Number, default: null, min: 0 },
    category: { type: String, trim: true, maxlength: 120, default: null },
    negotiatedPriceExclTax: { type: Number, default: null, min: 0 },
    negotiatedAt: { type: Date, default: null },
    priceHistory: { type: [PriceHistorySchema], default: [] },
    /** The stock article this supplier article supplies, when known (set by a price request or by hand). */
    materialId: { type: ObjectId, ref: "Material", default: null },
    createdBy: { type: ObjectId, ref: "User", default: null },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

SupplierCatalogueItemSchema.index({ companyId: 1, supplierId: 1, name: 1, _id: 1 });
// One article per supplier reference (re-importing a price list updates the same articles).
SupplierCatalogueItemSchema.index(
  { companyId: 1, supplierId: 1, reference: 1 },
  { unique: true, partialFilterExpression: { reference: { $type: "string" } }, name: "supplier_catalogue_reference" }
);
SupplierCatalogueItemSchema.index({ companyId: 1, name: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SupplierCatalogueItem: Model<any> = mongoose.models.SupplierCatalogueItem || mongoose.model("SupplierCatalogueItem", SupplierCatalogueItemSchema);
export default SupplierCatalogueItem;
