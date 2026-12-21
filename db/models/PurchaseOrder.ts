import mongoose, { type Model } from "mongoose";

import {
  DEFAULT_MATERIAL_VAT_RATE,
  MIN_QUANTITY,
  PURCHASE_ORDER_NOTES_MAX,
  PURCHASE_ORDER_RISK_FLAGS,
  PURCHASE_ORDER_STATUSES,
} from "@/lib/materials/constants";

/**
 * M06 §4.1: supplier purchase order. number "BC-YYYY-NNN" is allocated once at creation (Counter "po:<YYYY>",
 * M06-D7) and never reused, even when cancelled. Money is euros, rounded once per line (roundMoney) then summed.
 * Transitions: lib/materials/po-state.ts.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const PurchaseOrderLineSchema = new mongoose.Schema(
  {
    materialId: { type: ObjectId, ref: "Material", required: true },
    requirementId: { type: ObjectId, ref: "MaterialRequirement", default: null },
    description: { type: String, default: "" },
    unit: { type: String, default: "" },
    quantity: { type: Number, required: true, min: MIN_QUANTITY },
    receivedQty: { type: Number, default: 0, min: 0 },
    unitPriceExclTax: { type: Number, default: 0, min: 0 },
    vatRate: { type: Number, default: DEFAULT_MATERIAL_VAT_RATE },
    totalExclTax: { type: Number, default: 0 },
    vatAmount: { type: Number, default: 0 },
    totalInclTax: { type: Number, default: 0 },
  },
  { _id: true }
);

const PurchaseOrderReceiptSchema = new mongoose.Schema(
  {
    receivedAt: { type: Date, default: () => new Date() },
    receivedBy: { type: ObjectId, ref: "User", required: true },
    note: { type: String, default: null },
    deliveryNoteMediaId: { type: ObjectId, ref: "ProjectMedia", default: null },
    /**
     * Client spec 21 Dec 2026 §5.5 (mobile goods receipt): photo of the supplier's signed delivery note (filed with the
     * order for the supplier invoice check), complete / missing / damaged + remark, the receiver's finger signature.
     */
    condition: { type: String, enum: ["complete", "missing", "damaged", null], default: null },
    remark: { type: String, default: null, maxlength: 1000 },
    photo: {
      type: new mongoose.Schema({ storageKey: { type: String, required: true }, fileName: { type: String, default: "bon-de-livraison.jpg" }, mimeType: { type: String, default: "image/jpeg" } }, { _id: false }),
      default: null,
    },
    signatureKey: { type: String, default: null },
    signedByName: { type: String, default: null, maxlength: 200 },
    lines: [
      new mongoose.Schema({ lineId: { type: ObjectId, required: true }, quantity: { type: Number, required: true } }, { _id: false }),
    ],
  },
  { _id: true }
);

const PurchaseOrderSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    number: { type: String, required: true },
    supplierId: { type: ObjectId, ref: "Supplier", required: true },
    projectId: { type: ObjectId, ref: "Project", default: null },
    status: { type: String, enum: PURCHASE_ORDER_STATUSES, default: "draft" },
    lines: { type: [PurchaseOrderLineSchema], default: [] },
    totalExclTax: { type: Number, default: 0 },
    totalVat: { type: Number, default: 0 },
    totalInclTax: { type: Number, default: 0 },
    expectedDeliveryDate: { type: Date, default: null },
    deliveryAddress: { type: String, default: null },
    /**
     * Client spec 21 Dec 2026 §5.4 « Livrer à »: the depot (company profile address) or a site (project address + name
     * and phone of the site lead, copied when the order is written and printed on the PDF). Null = legacy order.
     */
    deliveryTarget: { type: String, enum: ["depot", "project", null], default: null },
    deliveryContact: {
      type: new mongoose.Schema({ name: { type: String, default: null }, phone: { type: String, default: null } }, { _id: false }),
      default: null,
    },
    /** §5.3: the price request whose accepted offer created this order. */
    priceRequestId: { type: ObjectId, ref: "PriceRequest", default: null },
    notes: { type: String, default: null, maxlength: PURCHASE_ORDER_NOTES_MAX },
    requestedBy: { type: ObjectId, ref: "User", default: null },
    submittedBy: { type: ObjectId, ref: "User", default: null },
    submittedAt: { type: Date, default: null },
    approvedBy: { type: ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: null },
    rejectedReason: { type: String, default: null },
    sentAt: { type: Date, default: null },
    sentTo: { type: [String], default: [] },
    pdfStorageKey: { type: String, default: null },
    receipts: { type: [PurchaseOrderReceiptSchema], default: [] },
    riskFlags: [{ type: String, enum: PURCHASE_ORDER_RISK_FLAGS }],
    /** Flags already announced to the managers (delivery-risk pass dedupe, M06 B4). */
    notifiedRiskFlags: [{ type: String, enum: PURCHASE_ORDER_RISK_FLAGS }],
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: null },
    createdBy: { type: ObjectId, ref: "User", default: null },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

PurchaseOrderSchema.index({ companyId: 1, number: 1 }, { unique: true });
PurchaseOrderSchema.index({ companyId: 1, status: 1, expectedDeliveryDate: 1 });
PurchaseOrderSchema.index({ companyId: 1, supplierId: 1, createdAt: -1 });
PurchaseOrderSchema.index({ companyId: 1, projectId: 1 });
// List sort (newest first) with a stable tiebreak (M04-D37 pattern).
PurchaseOrderSchema.index({ companyId: 1, createdAt: -1, _id: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PurchaseOrder: Model<any> = mongoose.models.PurchaseOrder || mongoose.model("PurchaseOrder", PurchaseOrderSchema);
export default PurchaseOrder;
