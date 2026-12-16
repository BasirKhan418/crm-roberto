/**
 * Garage sector (Olavo's report §4): a customer's vehicle. A customer can own several vehicles; quotes, invoices and
 * repair orders (projects) point to one (vehicleId + a snapshot printed on the documents). The vehicle page shows its
 * maintenance history (repair orders, quotes, invoices) and its maintenance reminders (VehicleReminder).
 *
 * Shown only to companies whose industry template lists the "vehicles" capability (lib/industry/modules.ts);
 * permissions follow the clients module (a vehicle is part of the customer record).
 *
 * Automotive requirements §3 (Vehicle 360°): identification (country, version, manufacturing year), technical data
 * (engine, power, transmission, colour), the people around the vehicle (main driver, billing customer, leasing company,
 * insurer and policy number) and the company's own custom fields. Every field but the plate is optional. The VIN is
 * the permanent identifier when known: one active vehicle per VIN and per company (checked in the repository).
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
    /** Country of registration (ISO 3166-1 alpha-2, e.g. "LU"). */
    registrationCountry: { type: String, default: null, uppercase: true, trim: true, maxlength: 2 },
    version: { type: String, default: null, trim: true, maxlength: 80 },
    manufactureYear: { type: Number, default: null, min: 1900, max: 2100 },
    firstRegistration: { type: Date, default: null },
    fuel: { type: String, enum: ["petrol", "diesel", "hybrid", "electric", "lpg", "other", null], default: null },
    /** Engine as written on the registration certificate or by the garage ("1.5 dCi", "2.0 TDI"). */
    engine: { type: String, default: null, trim: true, maxlength: 60 },
    powerKw: { type: Number, default: null, min: 0, max: 2000 },
    transmission: { type: String, enum: ["manual", "automatic", "semi_automatic", "other", null], default: null },
    colour: { type: String, default: null, trim: true, maxlength: 40 },
    /** Main driver when it is not the owner (a company car): name and phone, not a contact record. */
    driverName: { type: String, default: null, trim: true, maxlength: 120 },
    driverPhone: { type: String, default: null, trim: true, maxlength: 40 },
    /** Contacts of the company (Client records): who is invoiced, the leasing company and the insurer. */
    billingClientId: { type: ObjectId, ref: "Client", default: null },
    leasingCompanyId: { type: ObjectId, ref: "Client", default: null },
    insurerId: { type: ObjectId, ref: "Client", default: null },
    insurancePolicyNumber: { type: String, default: null, trim: true, maxlength: 60 },
    /** Latest known mileage (km) and when it was read. */
    mileageKm: { type: Number, default: null, min: 0 },
    mileageAt: { type: Date, default: null },
    mileageHistory: { type: [MileageEntrySchema], default: [] },
    notes: { type: String, default: null, maxlength: 2000 },
    /** Company custom fields (entity "vehicle", lib/custom-fields). */
    customFields: { type: mongoose.Schema.Types.Mixed, default: {} },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

VehicleSchema.index({ companyId: 1, clientId: 1, archivedAt: 1 });
VehicleSchema.index({ companyId: 1, plateKey: 1 });
VehicleSchema.index({ companyId: 1, vin: 1 }, { partialFilterExpression: { vin: { $type: "string" } } });
VehicleSchema.index({ companyId: 1, insurerId: 1 }, { partialFilterExpression: { insurerId: { $type: "objectId" } } });
VehicleSchema.index({ companyId: 1, leasingCompanyId: 1 }, { partialFilterExpression: { leasingCompanyId: { $type: "objectId" } } });
VehicleSchema.index({ companyId: 1, billingClientId: 1 }, { partialFilterExpression: { billingClientId: { $type: "objectId" } } });

export type VehicleFuel = "petrol" | "diesel" | "hybrid" | "electric" | "lpg" | "other";
export type VehicleTransmission = "manual" | "automatic" | "semi_automatic" | "other";

export type VehicleDocument = mongoose.InferSchemaType<typeof VehicleSchema> & { _id: mongoose.Types.ObjectId };

export default (mongoose.models.Vehicle as mongoose.Model<VehicleDocument>) || mongoose.model<VehicleDocument>("Vehicle", VehicleSchema);
