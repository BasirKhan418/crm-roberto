import mongoose, { type Model } from "mongoose";

import { PROGRESS_MODES, PROGRESS_NOTE_MAX } from "@/lib/construction/constants";

/**
 * M07 §4.2: append-only progress history of a work item. WorkItem.completedQuantity / completedPercent /
 * lastProgressAt are caches of the LAST entry, written in the same transaction (M07/B3). Never updated or deleted:
 * a lower value is a new entry with isCorrection = true.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ProgressEntrySchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    workItemId: { type: ObjectId, ref: "WorkItem", required: true },
    mode: { type: String, enum: PROGRESS_MODES, required: true },
    inputValue: { type: Number, required: true, min: 0 },
    cumulativeQuantity: { type: Number, required: true, min: 0 },
    cumulativePercent: { type: Number, required: true, min: 0 },
    previousCumulativeQuantity: { type: Number, required: true, min: 0 },
    recordedAt: { type: Date, default: () => new Date() },
    recordedBy: { type: ObjectId, ref: "User", required: true },
    note: { type: String, default: null, maxlength: PROGRESS_NOTE_MAX },
    mediaIds: { type: [{ type: ObjectId, ref: "ProjectMedia" }], default: [] },
    isCorrection: { type: Boolean, default: false },
    overrun: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// History of one item and of a project, newest first (list indexes end with _id: -1, M04-D37).
ProgressEntrySchema.index({ companyId: 1, workItemId: 1, recordedAt: -1, _id: -1 });
ProgressEntrySchema.index({ companyId: 1, projectId: 1, recordedAt: -1, _id: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ProgressEntry: Model<any> = mongoose.models.ProgressEntry || mongoose.model("ProgressEntry", ProgressEntrySchema);
export default ProgressEntry;
