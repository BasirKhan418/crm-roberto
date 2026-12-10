/**
 * Garage sector (Olavo's report §4): a customer's vehicle. A customer can own several vehicles; quotes, invoices and
 * repair orders (projects) point to one (vehicleId + a snapshot printed on the documents). The vehicle page shows its
 * maintenance history (repair orders, quotes, invoices) and its maintenance reminders (VehicleReminder).
 *
 * Shown only to companies whose industry template lists the "vehicles" capability (lib/industry/modules.ts);
 * permissions follow the clients module (a vehicle is part of the customer record).
 */
import mongoose from "mongoose";

const ObjectId = mongoose.Schema.Types.ObjectId;

const MileageEntrySchema = new mongoose.Schema(
  {
    km: { type: Number, required: true, min: 0 },
    at: { type: Date, required: true },
    /** Where the reading comes from: typed on the vehicle, a quote, an invoice or a repair order. */
    source: { type: String, enum: ["vehicle", "quote", "invoice", "project", "reminder"], default: "vehicle" },
    sourceId: { type: ObjectId, default: null },
  },
  { _id: false }
);

const VehicleSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    clientId: { type: ObjectId, ref: "Client", required: true },
    /** Registration plate, stored upper case without surrounding spaces ("AB 1234"). */
    plate: { type: String, required: true, trim: true, maxlength: 20 },
    /** The plate without spaces or dashes, for search and duplicate checks. */
    plateKey: { type: String, required: true },
    make: { type: String, default: null, trim: true, maxlength: 60 },
    model: { type: String, default: null, trim: true, maxlength: 60 },
    /** Vehicle identification number (17 characters for modern vehicles; older ones may be shorter). */
    vin: { type: String, default: null, trim: true, maxlength: 17 },
    firstRegistration: { type: Date, default: null },
    fuel: { type: String, enum: ["petrol", "diesel", "hybrid", "electric", "lpg", "other", null], default: null },
    /** Latest known mileage (km) and when it was read. */
    mileageKm: { type: Number, default: null, min: 0 },
    mileageAt: { type: Date, default: null },
    mileageHistory: { type: [MileageEntrySchema], default: [] },
    notes: { type: String, default: null, maxlength: 2000 },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

VehicleSchema.index({ companyId: 1, clientId: 1, archivedAt: 1 });
VehicleSchema.index({ companyId: 1, plateKey: 1 });

export type VehicleFuel = "petrol" | "diesel" | "hybrid" | "electric" | "lpg" | "other";

export type VehicleDocument = mongoose.InferSchemaType<typeof VehicleSchema> & { _id: mongoose.Types.ObjectId };

export default (mongoose.models.Vehicle as mongoose.Model<VehicleDocument>) || mongoose.model<VehicleDocument>("Vehicle", VehicleSchema);
