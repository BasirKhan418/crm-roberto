import mongoose, { type Model } from "mongoose";

import { REMINDER_CHANNELS, REMINDER_EVENTS, REMINDER_OFFSET_MAX, REMINDER_OFFSET_MIN, REMINDER_RECIPIENTS } from "@/lib/reminders/constants";

/**
 * M05 §4.4: reminder rule of a company (projectId null = company default) or a project override. One rule per
 * company, project and event (unique). Defaults are created lazily (db/repository/reminder-rule.ts).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ReminderRuleSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", default: null },
    event: { type: String, enum: REMINDER_EVENTS, required: true },
    offsetsMinutes: {
      type: [{ type: Number, min: REMINDER_OFFSET_MIN, max: REMINDER_OFFSET_MAX }],
      default: [120, 60],
    },
    channels: { type: [{ type: String, enum: REMINDER_CHANNELS }], default: ["push", "email"] },
    recipients: { type: String, enum: REMINDER_RECIPIENTS, default: "assignees" },
    isActive: { type: Boolean, default: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

ReminderRuleSchema.index({ companyId: 1, projectId: 1, event: 1 }, { unique: true, name: "reminder_rule_company_project_event" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ReminderRule: Model<any> = mongoose.models.ReminderRule || mongoose.model("ReminderRule", ReminderRuleSchema);
export default ReminderRule;
