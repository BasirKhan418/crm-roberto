import mongoose, { type Model } from "mongoose";

/**
 * Client spec 21 Dec 2026 §3.6: who / what a vehicle (or a machine) is assigned to over time — an employee (the team
 * lead, whose phone is shown) OR a site. At most one open assignment per resource (`to` null); assigning again
 * closes the previous one. Kept as the history of the record.
 */
export const FLEET_ASSIGNMENT_TARGETS = ["user", "project"] as const;
export type FleetAssignmentTarget = (typeof FLEET_ASSIGNMENT_TARGETS)[number];

const ObjectId = mongoose.Schema.Types.ObjectId;

const FleetAssignmentSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    resourceId: { type: ObjectId, ref: "WorkshopResource", required: true },
    target: { type: String, enum: FLEET_ASSIGNMENT_TARGETS, required: true },
    userId: { type: ObjectId, ref: "User", default: null },
    projectId: { type: ObjectId, ref: "Project", default: null },
    from: { type: Date, required: true },
    to: { type: Date, default: null },
    note: { type: String, default: null, maxlength: 300 },
    createdBy: { type: ObjectId, ref: "User", required: true },
    endedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

FleetAssignmentSchema.index({ companyId: 1, resourceId: 1, from: -1 });
FleetAssignmentSchema.index({ companyId: 1, resourceId: 1 }, { unique: true, partialFilterExpression: { to: null }, name: "fleet_assignment_open" });
FleetAssignmentSchema.index({ companyId: 1, projectId: 1, to: 1 }, { partialFilterExpression: { projectId: { $type: "objectId" } } });

export type FleetAssignmentDoc = mongoose.InferSchemaType<typeof FleetAssignmentSchema> & { _id: mongoose.Types.ObjectId };

const FleetAssignment: Model<FleetAssignmentDoc> = (mongoose.models.FleetAssignment as Model<FleetAssignmentDoc>) || mongoose.model<FleetAssignmentDoc>("FleetAssignment", FleetAssignmentSchema);
export default FleetAssignment;
