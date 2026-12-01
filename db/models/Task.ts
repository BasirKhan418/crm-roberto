import mongoose, { type Model } from "mongoose";

import { TASK_PRIORITIES, TASK_RELATED_TYPES, TASK_STATUSES } from "@/lib/tasks/constants";

/**
 * M03 §4.2: a task of a company, optionally inside a project and/or related to another record
 * (relatedType + relatedId). Assignment changes are delegations (append-only `delegation` log).
 * Comments are embedded (max 500, validator); deleting one replaces its body with "[deleted]".
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const WorkflowHistoryEntrySchema = new mongoose.Schema(
  {
    from: { type: String, default: null },
    to: { type: String, required: true },
    by: { type: ObjectId, ref: "User" },
    at: { type: Date, default: Date.now },
    comment: { type: String, default: null, maxlength: 1000 },
  },
  { _id: false }
);

const DelegationSchema = new mongoose.Schema(
  {
    fromUserId: { type: ObjectId, ref: "User", default: null },
    toUserId: { type: ObjectId, ref: "User", required: true },
    byUserId: { type: ObjectId, ref: "User", default: null },
    at: { type: Date, default: Date.now },
    note: { type: String, default: null, maxlength: 500 },
  },
  { _id: false }
);

const CommentSchema = new mongoose.Schema({
  authorId: { type: ObjectId, ref: "User", required: true },
  body: { type: String, required: true, maxlength: 4000 },
  createdAt: { type: Date, default: Date.now },
  editedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
});

const ChecklistItemSchema = new mongoose.Schema({
  label: { type: String, required: true, maxlength: 200 },
  done: { type: Boolean, default: false },
});

const TaskSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", default: null },
    relatedType: { type: String, enum: [...TASK_RELATED_TYPES, null], default: null },
    relatedId: { type: ObjectId, default: null },
    title: { type: String, required: true, maxlength: 200, trim: true },
    description: { type: String, default: null, maxlength: 5000 },
    status: { type: String, enum: TASK_STATUSES, default: "todo" },
    priority: { type: String, enum: TASK_PRIORITIES, default: "normal" },
    assigneeId: { type: ObjectId, ref: "User", default: null },
    delegation: { type: [DelegationSchema], default: [] },
    dueDate: { type: Date, default: null },
    startDate: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    comments: { type: [CommentSchema], default: [] },
    checklist: { type: [ChecklistItemSchema], default: [] },
    workflowStep: { type: String, default: null },
    workflowHistory: { type: [WorkflowHistoryEntrySchema], default: [] },
    customFields: { type: mongoose.Schema.Types.Mixed, default: {} },
    /** Set when a workflow automation created the task (M02 create_task). */
    source: { type: String, enum: ["manual", "workflow"], default: "manual" },
    /** M03/B3 reminder pass: task_due_soon sent once (reset when the due date changes). */
    dueSoonNotifiedAt: { type: Date, default: null },
    /** M03/B3 reminder pass: Europe/Luxembourg day (YYYY-MM-DD) of the last task_overdue (once per day). */
    overdueNotifiedOn: { type: String, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

TaskSchema.index({ companyId: 1, assigneeId: 1, status: 1, dueDate: 1 });
TaskSchema.index({ companyId: 1, projectId: 1, status: 1 });
TaskSchema.index({ companyId: 1, dueDate: 1, status: 1 });
TaskSchema.index({ companyId: 1, relatedType: 1, relatedId: 1 });
TaskSchema.index({ companyId: 1, createdBy: 1, updatedAt: -1 });
TaskSchema.index({ companyId: 1, workflowStep: 1, updatedAt: -1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Task: Model<any> = mongoose.models.Task || mongoose.model("Task", TaskSchema);
export default Task;
