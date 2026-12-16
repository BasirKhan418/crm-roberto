/**
 * Garage sector: a maintenance reminder on a vehicle (servicing, technical inspection, tyres, other).
 *
 * Due on a date (and optionally at a mileage). Recurring when an interval is set: completing it creates the next one
 * (dueDate + intervalMonths, dueMileage + intervalKm). The calendar reminder cron (lib/vehicles/reminder-pass.ts)
 * tells the company's managers once, `leadDays` before the due date, and emails the customer once when
 * `notifyCustomer` is on; each send is claimed with a conditional update so it never repeats.
 */
import mongoose from "mongoose";

const ObjectId = mongoose.Schema.Types.ObjectId;

import { VEHICLE_REMINDER_KINDS, VEHICLE_REMINDER_STATUSES } from "@/lib/vehicles/format";

export { VEHICLE_REMINDER_KINDS, VEHICLE_REMINDER_STATUSES };
export type { VehicleReminderKind, VehicleReminderStatus } from "@/lib/vehicles/format";

const VehicleReminderSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    vehicleId: { type: ObjectId, ref: "Vehicle", required: true },
    clientId: { type: ObjectId, ref: "Client", required: true },
    kind: { type: String, enum: VEHICLE_REMINDER_KINDS, required: true },
    /** Free label for "other", or a precision ("Contrôle technique", "Pneus hiver"). */
    label: { type: String, default: null, trim: true, maxlength: 120 },
    dueDate: { type: Date, required: true },
    dueMileageKm: { type: Number, default: null, min: 0 },
    /**
     * When the vehicle should reach `dueMileageKm` at the pace of its mileage readings, only when that comes before
     * `dueDate` (requirements §13: "whichever comes first"). Refreshed when the mileage or the reminder changes; the
     * notifications use it instead of the due date when set.
     */
    estimatedDueDate: { type: Date, default: null },
    intervalMonths: { type: Number, default: null, min: 1, max: 120 },
    intervalKm: { type: Number, default: null, min: 100, max: 500000 },
    /** Days before the due date when the company (and the customer) are told. */
    leadDays: { type: Number, default: 14, min: 0, max: 90 },
    notifyCustomer: { type: Boolean, default: false },
    status: { type: String, enum: VEHICLE_REMINDER_STATUSES, default: "open" },
    companyNotifiedAt: { type: Date, default: null },
    customerNotifiedAt: { type: Date, default: null },
    /** Set when the customer email was due but the client had no email address (never retried for this occurrence). */
    customerSkippedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    completedMileageKm: { type: Number, default: null, min: 0 },
    /** The reminder this one follows (recurrence). */
    previousId: { type: ObjectId, ref: "VehicleReminder", default: null },
    notes: { type: String, default: null, maxlength: 1000 },
    createdBy: { type: ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

VehicleReminderSchema.index({ companyId: 1, vehicleId: 1, status: 1, dueDate: 1 });
VehicleReminderSchema.index({ status: 1, dueDate: 1, companyNotifiedAt: 1 });
VehicleReminderSchema.index({ status: 1, estimatedDueDate: 1 }, { partialFilterExpression: { estimatedDueDate: { $type: "date" } } });

export type VehicleReminderDocument = mongoose.InferSchemaType<typeof VehicleReminderSchema> & { _id: mongoose.Types.ObjectId };

export default (mongoose.models.VehicleReminder as mongoose.Model<VehicleReminderDocument>) ||
  mongoose.model<VehicleReminderDocument>("VehicleReminder", VehicleReminderSchema);
