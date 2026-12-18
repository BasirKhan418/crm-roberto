import mongoose, { type Model } from "mongoose";

import { TEAM_NAME_MAX, TEAM_NOTES_MAX } from "@/lib/planning/resources";

/**
 * Universal Planning spec (18 Dec 2026, §4 / §5): a team (crew, workshop team…) of company members. Planning groups
 * people by team, a team can be booked as a whole (its members are planned) and internal events can invite a team.
 * Members are read at use time, so changing a team never rewrites past allocations. Archived teams keep their history.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const TeamSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    name: { type: String, required: true, maxlength: TEAM_NAME_MAX, trim: true },
    color: { type: String, default: null, maxlength: 20 },
    leaderUserId: { type: ObjectId, ref: "User", default: null },
    memberUserIds: { type: [{ type: ObjectId, ref: "User" }], default: [] },
    departmentKey: { type: String, default: null, maxlength: 40 },
    notes: { type: String, default: null, maxlength: TEAM_NOTES_MAX },
    order: { type: Number, default: 0 },
    archivedAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

TeamSchema.index({ companyId: 1, archivedAt: 1, order: 1 });
TeamSchema.index({ companyId: 1, memberUserIds: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Team: Model<any> = mongoose.models.Team || mongoose.model("Team", TeamSchema);
export default Team;
