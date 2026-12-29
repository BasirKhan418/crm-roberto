import mongoose, { type Model } from "mongoose";

/**
 * Client spec 21 Dec 2026 §5.3: a request for prices sent to N suppliers (usually 3) for some articles, a quantity, an
 * optional project and a « Besoin pour le » day. Suppliers answer by e-mail with their own PDF, or by phone: each
 * supplier card holds the offer read from the PDF (OCR, checked by the user) or typed in. The user accepts one card
 * (e-mail + purchase order PDF) and declines the others; the CRM never chooses. Money: euros excl. VAT.
 * number "DP-YYYY-NNN" (Counter price-request:<year>), allocated once.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

export const PRICE_REQUEST_STATUSES = ["sent", "accepted", "closed", "cancelled"] as const;
export const PRICE_REQUEST_SUPPLIER_STATUSES = ["sent", "answered", "accepted", "declined"] as const;

const ItemSchema = new mongoose.Schema(
  {
    materialId: { type: ObjectId, ref: "Material", default: null },
    supplierItemId: { type: ObjectId, ref: "SupplierCatalogueItem", default: null },
    /** Client report 27 Dec 2026 UX-25: picked in the company's own catalogue (false = typed freely). */
    fromCatalogue: { type: Boolean, default: false },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    quantity: { type: Number, required: true, min: 0.001 },
    unit: { type: String, trim: true, maxlength: 30, default: "" },
  },
  { _id: true }
);

const OfferSchema = new mongoose.Schema(
  {
    /** One unit price per request item (same order as `items`); null = not quoted. */
    unitPrices: { type: [Number], default: [] },
    totalExclTax: { type: Number, default: null, min: 0 },
    deliveryDate: { type: Date, default: null },
    validUntil: { type: Date, default: null },
    note: { type: String, default: null, maxlength: 1000 },
    source: { type: String, enum: ["ocr", "manual"], default: "manual" },
    enteredBy: { type: ObjectId, ref: "User", default: null },
    enteredAt: { type: Date, default: null },
  },
  { _id: false }
);

const SupplierEntrySchema = new mongoose.Schema(
  {
    supplierId: { type: ObjectId, ref: "Supplier", required: true },
    name: { type: String, default: "" },
    email: { type: String, default: null, lowercase: true, trim: true },
    status: { type: String, enum: PRICE_REQUEST_SUPPLIER_STATUSES, default: "sent" },
    sentAt: { type: Date, default: null },
    offer: { type: OfferSchema, default: null },
    /** The supplier's offer PDF (stays attached, for the supplier invoice check). */
    offerFile: {
      type: new mongoose.Schema({ storageKey: { type: String, required: true }, fileName: { type: String, default: "offre.pdf" }, mimeType: { type: String, default: "application/pdf" }, size: { type: Number, default: 0 } }, { _id: false }),
      default: null,
    },
    decidedAt: { type: Date, default: null },
    decidedBy: { type: ObjectId, ref: "User", default: null },
    declineEmailSentAt: { type: Date, default: null },
    purchaseOrderId: { type: ObjectId, ref: "PurchaseOrder", default: null },
  },
  { _id: false }
);

const PriceRequestSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    number: { type: String, required: true },
    projectId: { type: ObjectId, ref: "Project", default: null },
    neededBy: { type: Date, default: null },
    items: { type: [ItemSchema], default: [] },
    suppliers: { type: [SupplierEntrySchema], default: [] },
    message: { type: String, default: null, maxlength: 5000 },
    subject: { type: String, default: null, maxlength: 300 },
    status: { type: String, enum: PRICE_REQUEST_STATUSES, default: "sent" },
    acceptedSupplierId: { type: ObjectId, ref: "Supplier", default: null },
    createdBy: { type: ObjectId, ref: "User", default: null },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

PriceRequestSchema.index({ companyId: 1, number: 1 }, { unique: true });
PriceRequestSchema.index({ companyId: 1, createdAt: -1, _id: -1 });
PriceRequestSchema.index({ companyId: 1, "items.materialId": 1 });
PriceRequestSchema.index({ companyId: 1, projectId: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PriceRequest: Model<any> = mongoose.models.PriceRequest || mongoose.model("PriceRequest", PriceRequestSchema);
export default PriceRequest;
