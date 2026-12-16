import mongoose, { type Model } from "mongoose";

import {
  RECEPTION_ACCESSORIES,
  RECEPTION_DAMAGE_KINDS,
  RECEPTION_STATUSES,
  RECEPTION_TEXT_MAX,
  RECEPTION_WARNING_LIGHTS,
  RECEPTION_ZONES,
} from "@/lib/garage/constants";

/**
 * Garage sector (automotive requirements §6): the vehicle reception report of a repair order (one per order). A draft
 * is filled on the workshop tablet / phone; once the customer signs on site it is frozen: the PDF is written once
 * (pdfSha256 stored), archived as an immutable Document of the order and the customer, the mileage is recorded on the
 * vehicle and the order moves from "scheduled" to "received". Photos stay project media (reception / existing damage).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const DamageSchema = new mongoose.Schema(
  {
    zone: { type: String, enum: RECEPTION_ZONES, required: true },
    kind: { type: String, enum: RECEPTION_DAMAGE_KINDS, default: "scratch" },
    description: { type: String, default: null, maxlength: 500 },
    mediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
  },
  { _id: true }
);

const SignatureSchema = new mongoose.Schema(
  {
    signerName: { type: String, default: null, maxlength: 200 },
    signerEmail: { type: String, default: null, lowercase: true, trim: true, maxlength: 320 },
    signatureStorageKey: { type: String, default: null },
    signedAt: { type: Date, default: null },
    collectedBy: { type: ObjectId, ref: "User", default: null },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 500 },
  },
  { _id: false }
);

const VehicleReceptionSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    clientId: { type: ObjectId, ref: "Client", required: true },
    vehicleId: { type: ObjectId, ref: "Vehicle", default: null },
    status: { type: String, enum: RECEPTION_STATUSES, default: "draft" },
    arrivalAt: { type: Date, default: null },
    mileageKm: { type: Number, default: null, min: 0, max: 5_000_000 },
    /** Fuel gauge in eighths (0 = empty, 8 = full); batteryPercent for electric / hybrid vehicles. */
    fuelEighths: { type: Number, default: null, min: 0, max: 8 },
    batteryPercent: { type: Number, default: null, min: 0, max: 100 },
    warningLights: { type: [{ type: String, enum: RECEPTION_WARNING_LIGHTS }], default: [] },
    reportedIssues: { type: String, default: null, maxlength: RECEPTION_TEXT_MAX },
    requestedServices: { type: String, default: null, maxlength: RECEPTION_TEXT_MAX },
    damages: { type: [DamageSchema], default: [] },
    accessories: { type: [{ type: String, enum: RECEPTION_ACCESSORIES }], default: [] },
    belongings: { type: String, default: null, maxlength: 1000 },
    keysCount: { type: Number, default: null, min: 0, max: 20 },
    keysLocation: { type: String, default: null, maxlength: 200 },
    expectedPickupAt: { type: Date, default: null },
    notes: { type: String, default: null, maxlength: RECEPTION_TEXT_MAX },
    signature: { type: SignatureSchema, default: () => ({}) },
    pdfStorageKey: { type: String, default: null },
    pdfSha256: { type: String, default: null },
    documentId: { type: ObjectId, ref: "Document", default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true, minimize: false }
);

VehicleReceptionSchema.index({ companyId: 1, projectId: 1 }, { unique: true, name: "reception_company_project" });
VehicleReceptionSchema.index({ companyId: 1, vehicleId: 1, createdAt: -1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const VehicleReception: Model<any> = mongoose.models.VehicleReception || mongoose.model("VehicleReception", VehicleReceptionSchema);
export default VehicleReception;
