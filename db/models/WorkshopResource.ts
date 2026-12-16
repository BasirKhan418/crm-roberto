import mongoose, { type Model } from "mongoose";

import { WORKSHOP_RESOURCE_KINDS } from "@/lib/garage/constants";

/**
 * Garage sector (automotive requirements §5): a workshop resource (bay, lift, workstation) planned with the mechanics.
 * Repair orders (Project.repairOrder.resourceId) and appointments (CalendarEvent.resourceId) reserve it for a period;
 * the availability check (db/repository/workshop.ts) warns about overlaps. Archived resources keep their history.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const WorkshopResourceSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    name: { type: String, required: true, maxlength: 80, trim: true },
    kind: { type: String, enum: WORKSHOP_RESOURCE_KINDS, default: "bay" },
    notes: { type: String, default: null, maxlength: 500 },
    order: { type: Number, default: 0 },
    archivedAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

WorkshopResourceSchema.index({ companyId: 1, archivedAt: 1, order: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WorkshopResource: Model<any> = mongoose.models.WorkshopResource || mongoose.model("WorkshopResource", WorkshopResourceSchema);
export default WorkshopResource;
