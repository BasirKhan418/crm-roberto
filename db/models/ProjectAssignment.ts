import mongoose, { type Model } from "mongoose";

import { ASSIGNMENT_ROLES, ASSIGNMENT_INSTRUCTIONS_MAX } from "@/lib/planning/constants";

/**
 * M05 §4.1: who works where and when. Project.supervisorId / teamUserIds stay the "default team"; assignments are
 * the dated truth used by planning, /field and the construction reminders.
 * startDate / endDate are calendar days (inclusive) stored at 00:00 UTC of the Europe/Luxembourg date (M03-D21,
 * M05-D3); startTime / departureTime are Luxembourg wall times "HH:mm".
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ProjectAssignmentSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    userId: { type: ObjectId, ref: "User", required: true },
    role: { type: String, enum: ASSIGNMENT_ROLES, default: "worker" },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    startTime: { type: String, default: null },
    departureTime: { type: String, default: null },
    instructions: { type: String, default: "", maxlength: ASSIGNMENT_INSTRUCTIONS_MAX },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

ProjectAssignmentSchema.index({ companyId: 1, userId: 1, startDate: 1, endDate: 1 });
ProjectAssignmentSchema.index({ companyId: 1, projectId: 1, startDate: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ProjectAssignment: Model<any> = mongoose.models.ProjectAssignment || mongoose.model("ProjectAssignment", ProjectAssignmentSchema);
export default ProjectAssignment;
