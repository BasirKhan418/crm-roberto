import mongoose, { type Model } from "mongoose";

import { FLEET_DEADLINE_KINDS, FLEET_STATUSES } from "@/lib/fleet/constants";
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
    // Universal Planning spec (18 Dec 2026): internal reference (plate of a company vehicle, inventory number…) and
    // the department the resource belongs to (garage: mechanics, bodywork…; Settings → Planning).
    reference: { type: String, default: null, maxlength: 60, trim: true },
    departmentKey: { type: String, default: null, maxlength: 40 },
    // Fleet & equipment (client request 18 Dec 2026): manual status, where it is, brand / model, who it is
    // assigned to and its maintenance / inspection / insurance deadlines (reminded by the calendar cron).
    status: { type: String, enum: FLEET_STATUSES, default: "available" },
    location: { type: String, default: null, maxlength: 120, trim: true },
    brand: { type: String, default: null, maxlength: 60, trim: true },
    model: { type: String, default: null, maxlength: 60, trim: true },
    assignedUserIds: { type: [{ type: ObjectId, ref: "User" }], default: [] },
    // Client spec 21 Dec 2026 §3.6: the current assignment (copy of the open FleetAssignment, for the lists).
    currentAssignment: {
      type: new mongoose.Schema(
        {
          target: { type: String, enum: ["user", "project"], required: true },
          userId: { type: ObjectId, ref: "User", default: null },
          projectId: { type: ObjectId, ref: "Project", default: null },
          since: { type: Date, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    deadlines: {
      type: [
        new mongoose.Schema(
          {
            kind: { type: String, enum: FLEET_DEADLINE_KINDS, required: true },
            label: { type: String, default: null, maxlength: 80 },
            dueDate: { type: Date, required: true },
            leadDays: { type: Number, default: 30, min: 0, max: 365 },
            intervalMonths: { type: Number, default: 0, min: 0, max: 120 },
            notes: { type: String, default: null, maxlength: 500 },
            notifiedAt: { type: Date, default: null },
          },
          { _id: true }
        ),
      ],
      default: [],
    },
    order: { type: Number, default: 0 },
    archivedAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

WorkshopResourceSchema.index({ companyId: 1, archivedAt: 1, order: 1 });
// Fleet deadline reminders: candidates by due date.
WorkshopResourceSchema.index({ "deadlines.dueDate": 1 }, { partialFilterExpression: { archivedAt: null } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WorkshopResource: Model<any> = mongoose.models.WorkshopResource || mongoose.model("WorkshopResource", WorkshopResourceSchema);
export default WorkshopResource;
