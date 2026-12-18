import mongoose, { type Model } from "mongoose";

import { TYRE_CONDITIONS, TYRE_HISTORY_KINDS, TYRE_QUANTITY_MAX, TYRE_SEASONS, TYRE_SET_STATUSES } from "@/lib/garage/tyres";

/**
 * Garage sector (automotive requirements §12): a set of tyres of a customer, usually for one vehicle. Mounted on the
 * vehicle, stored at the garage (storage location), returned to the customer or disposed of. Every action goes to the
 * set's history (capped). Sizes and locations keep a search key for the quick search.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const HistorySchema = new mongoose.Schema(
  {
    kind: { type: String, enum: TYRE_HISTORY_KINDS, required: true },
    at: { type: Date, required: true },
    by: { type: ObjectId, ref: "User", default: null },
    from: { type: String, default: null },
    to: { type: String, default: null },
    location: { type: String, default: null },
    mileageKm: { type: Number, default: null },
    projectId: { type: ObjectId, ref: "Project", default: null },
    note: { type: String, default: null, maxlength: 1000 },
    data: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: true }
);

const TyreSetSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    number: { type: String, required: true },
    clientId: { type: ObjectId, ref: "Client", required: true },
    vehicleId: { type: ObjectId, ref: "Vehicle", default: null },
    season: { type: String, enum: TYRE_SEASONS, required: true },
    brand: { type: String, default: null, trim: true, maxlength: 60 },
    model: { type: String, default: null, trim: true, maxlength: 80 },
    /** "205/55 R16" (normalized) and its search key "20555R16". */
    size: { type: String, default: null, trim: true, maxlength: 30 },
    sizeKey: { type: String, default: null },
    /** Load and speed index as written on the tyre ("91V"). */
    loadSpeedIndex: { type: String, default: null, trim: true, maxlength: 12 },
    quantity: { type: Number, default: 4, min: 1, max: TYRE_QUANTITY_MAX },
    withRims: { type: Boolean, default: false },
    condition: { type: String, enum: TYRE_CONDITIONS, default: "good" },
    /** Measured tread depth per tyre (mm), in the order front-left, front-right, rear-left, rear-right, spare… */
    treadDepthsMm: { type: [Number], default: [] },
    treadMeasuredAt: { type: Date, default: null },
    /** DOT manufacturing code (week + year, "2423"). */
    dot: { type: String, default: null, trim: true, maxlength: 20 },
    status: { type: String, enum: TYRE_SET_STATUSES, default: "stored" },
    /** Storage location at the garage ("A-03-2") and its search key; storedAt = start of the current storage. */
    location: { type: String, default: null, trim: true, maxlength: 40 },
    locationKey: { type: String, default: null },
    storedAt: { type: Date, default: null },
    /** Seasonal storage fee in cents excl. VAT (the garage's storage service), informative for quotes and invoices. */
    storageFeeCents: { type: Number, default: null, min: 0 },
    /**
     * Garage report 18 Dec 2026 (FG3): storage periods already invoiced (periodStart = storedAt of that storage), so
     * the same season is never billed twice.
     */
    storageInvoices: {
      type: [
        new mongoose.Schema(
          {
            periodStart: { type: Date, required: true },
            invoiceId: { type: ObjectId, ref: "Invoice", required: true },
            at: { type: Date, required: true },
            by: { type: ObjectId, ref: "User", default: null },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    notes: { type: String, default: null, maxlength: 2000 },
    history: { type: [HistorySchema], default: [] },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

TyreSetSchema.index({ companyId: 1, number: 1 }, { unique: true });
TyreSetSchema.index({ companyId: 1, deletedAt: 1, status: 1, locationKey: 1 });
TyreSetSchema.index({ companyId: 1, vehicleId: 1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });
TyreSetSchema.index({ companyId: 1, clientId: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TyreSet: Model<any> = mongoose.models.TyreSet || mongoose.model("TyreSet", TyreSetSchema);
export default TyreSet;
