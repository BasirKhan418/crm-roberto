import mongoose, { type Model } from "mongoose";

import { CHECKLIST_CATEGORIES, CHECKLIST_ITEM_SOURCES, CHECKLIST_LABEL_MAX, CHECKLIST_NOTE_MAX, CHECKLIST_STATUSES } from "@/lib/checklists/constants";

/**
 * M05 §4.3: the preparation checklist of one project for one day (unique per company + project + day; the day is
 * stored at 00:00 UTC of the Luxembourg date, M05-D3). Items are copied from a template (or added by M06 material
 * requirements); confirmedBy / confirmedAt are set server-side. `photo` (additive) keeps the checklist photo's private
 * storage object until M06 media exist (photoMediaId stays null until then).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ChecklistItemSchema = new mongoose.Schema(
  {
    itemId: { type: String, required: true },
    category: { type: String, enum: CHECKLIST_CATEGORIES, required: true },
    label: { type: String, required: true, maxlength: CHECKLIST_LABEL_MAX },
    required: { type: Boolean, default: true },
    source: { type: String, enum: CHECKLIST_ITEM_SOURCES, default: "manual" },
    sourceRefId: { type: ObjectId, default: null },
    confirmed: { type: Boolean, default: false },
    confirmedBy: { type: ObjectId, ref: "User", default: null },
    confirmedAt: { type: Date, default: null },
    note: { type: String, default: "", maxlength: CHECKLIST_NOTE_MAX },
    photoMediaId: { type: ObjectId, default: null },
    photo: {
      type: new mongoose.Schema({ storageKey: { type: String, required: true }, fileName: { type: String, required: true }, mimeType: { type: String, required: true } }, { _id: false }),
      default: null,
    },
  },
  { _id: false }
);

const ProjectChecklistSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    date: { type: Date, required: true },
    templateId: { type: ObjectId, ref: "ChecklistTemplate", default: null },
    title: { type: String, default: "" },
    items: { type: [ChecklistItemSchema], default: [] },
    status: { type: String, enum: CHECKLIST_STATUSES, default: "open" },
    completedAt: { type: Date, default: null },
    completedBy: { type: ObjectId, ref: "User", default: null },
    createdBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

ProjectChecklistSchema.index({ companyId: 1, projectId: 1, date: 1 }, { unique: true, name: "project_checklist_company_project_day" });
ProjectChecklistSchema.index({ companyId: 1, date: 1, status: 1 });
// M05-D40: photo key reuse check (only items with a photo are indexed).
ProjectChecklistSchema.index(
  { companyId: 1, "items.photo.storageKey": 1 },
  { name: "project_checklist_photo_key", partialFilterExpression: { "items.photo.storageKey": { $exists: true } } }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ProjectChecklist: Model<any> = mongoose.models.ProjectChecklist || mongoose.model("ProjectChecklist", ProjectChecklistSchema);
export default ProjectChecklist;
