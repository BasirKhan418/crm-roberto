import mongoose, { type Model } from "mongoose";

import {
  DAILY_REPORT_NAME_MAX,
  DAILY_REPORT_STATUSES,
  DAILY_REPORT_TEXT_MAX,
  DAILY_REPORT_WEATHER,
} from "@/lib/daily-reports/constants";

/**
 * Site journal (« Journal de chantier »): ONE dated report per project and day (unique companyId + projectId + date;
 * date = 00:00 UTC of the Luxembourg day). Saving the same day again updates that report (upsert by day). A validated
 * report is locked (validatedBy / validatedAt) until a progress:manage holder unlocks it; only drafts are deleted
 * (hard delete, audited). Photos are ProjectMedia of the same project (the M06 uploader and storage), referenced by id.
 * staff[].name is a snapshot of the user's name at save time (the PDF keeps it after the user leaves).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ProjectDailyReportSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    date: { type: Date, required: true },
    weather: {
      condition: {
        type: String,
        enum: [...DAILY_REPORT_WEATHER, null],
        default: null,
      },
      temperatureMin: { type: Number, default: null },
      temperatureMax: { type: Number, default: null },
    },
    weatherStoppage: {
      stopped: { type: Boolean, default: false },
      hours: { type: Number, default: null, min: 0 },
    },
    staff: {
      type: [
        {
          _id: false,
          userId: { type: ObjectId, ref: "User", required: true },
          name: { type: String, default: "", maxlength: DAILY_REPORT_NAME_MAX },
        },
      ],
      default: [],
    },
    subcontractors: {
      type: [
        {
          _id: false,
          name: {
            type: String,
            required: true,
            maxlength: DAILY_REPORT_NAME_MAX,
          },
          headcount: { type: Number, required: true, min: 0 },
        },
      ],
      default: [],
    },
    workDone: { type: String, default: null, maxlength: DAILY_REPORT_TEXT_MAX },
    workItemIds: { type: [{ type: ObjectId, ref: "WorkItem" }], default: [] },
    // Client spec 21 Dec 2026 §3.2: « Travaux réalisés » per quote line — today's quantity or « terminé ». Applied to
    // the project's progress when the report is validated (appliedProgress = what is already counted, so validating
    // again after an unlock writes only the difference, as a correction when it went down).
    progressLines: {
      type: [
        {
          _id: false,
          workItemId: { type: ObjectId, ref: "WorkItem", required: true },
          quantity: { type: Number, default: null, min: 0 },
          completed: { type: Boolean, default: false },
        },
      ],
      default: [],
    },
    appliedProgress: {
      type: [
        {
          _id: false,
          workItemId: { type: ObjectId, ref: "WorkItem", required: true },
          quantity: { type: Number, default: 0 },
          completed: { type: Boolean, default: false },
          previousPercent: { type: Number, default: null },
        },
      ],
      default: [],
    },
    problems: { type: String, default: null, maxlength: DAILY_REPORT_TEXT_MAX },
    deliveries: {
      type: String,
      default: null,
      maxlength: DAILY_REPORT_TEXT_MAX,
    },
    visitors: { type: String, default: null, maxlength: DAILY_REPORT_TEXT_MAX },
    mediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    // Client report 18 Dec 2026 I13: same-day project photos the author removed from this report.
    excludedMediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    status: { type: String, enum: DAILY_REPORT_STATUSES, default: "draft" },
    authorId: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    validatedAt: { type: Date, default: null },
    validatedBy: { type: ObjectId, ref: "User", default: null },
    unlockedAt: { type: Date, default: null },
    unlockedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

// One report per project and day; also serves the month / range list (date ascending or descending).
ProjectDailyReportSchema.index(
  { companyId: 1, projectId: 1, date: 1 },
  { unique: true, name: "daily_report_project_day" },
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ProjectDailyReport: Model<any> =
  mongoose.models.ProjectDailyReport ||
  mongoose.model("ProjectDailyReport", ProjectDailyReportSchema);
export default ProjectDailyReport;
