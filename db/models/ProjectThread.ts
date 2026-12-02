import mongoose, { type Model } from "mongoose";

import { THREAD_TITLE_MAX, THREAD_VISIBILITIES } from "@/lib/media/constants";

/**
 * M06 §4.3: a project conversation. internal = team only (never accepts external participants); external = shared
 * explicitly with ExternalParticipants. memberUserIds empty = every user with projectChat:view on the project.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ProjectThreadSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    title: { type: String, required: true, trim: true, maxlength: THREAD_TITLE_MAX },
    visibility: { type: String, enum: THREAD_VISIBILITIES, required: true },
    memberUserIds: [{ type: ObjectId, ref: "User" }],
    externalParticipantIds: [{ type: ObjectId, ref: "ExternalParticipant" }],
    lastMessageAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

ProjectThreadSchema.index({ companyId: 1, projectId: 1, lastMessageAt: -1 });
// M06/B6: thread list sorted by last activity with an _id tiebreak (pagination), served without a blocking sort.
ProjectThreadSchema.index({ companyId: 1, projectId: 1, lastMessageAt: -1, _id: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ProjectThread: Model<any> = mongoose.models.ProjectThread || mongoose.model("ProjectThread", ProjectThreadSchema);
export default ProjectThread;
