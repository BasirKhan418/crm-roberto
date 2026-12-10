/**
 * Garage sector: the vehicle a quote, an invoice or a repair order (project) is for. `vehicleId` points to the
 * Vehicle; the snapshot keeps what was printed on the document (plate, make, model, VIN, mileage at the time), so a
 * later change on the vehicle never rewrites a sent document.
 */
import mongoose from "mongoose";

export const VehicleSnapshotSchema = new mongoose.Schema(
  {
    plate: { type: String, default: null },
    make: { type: String, default: null },
    model: { type: String, default: null },
    vin: { type: String, default: null },
    firstRegistration: { type: Date, default: null },
    mileageKm: { type: Number, default: null, min: 0 },
  },
  { _id: false }
);

/** Fields to spread into a schema definition. */
export const vehicleLinkFields = {
  vehicleId: { type: mongoose.Schema.Types.ObjectId, ref: "Vehicle", default: null },
  vehicleSnapshot: { type: VehicleSnapshotSchema, default: null },
};
