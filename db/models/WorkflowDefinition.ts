import mongoose, { type InferSchemaType, type Model } from "mongoose";

import { COMPANY_ASSIGNABLE_ROLES } from "@/lib/permissions";
import {
  WORKFLOW_ACTION_TYPES,
  WORKFLOW_ENTITIES,
  WORKFLOW_STEP_COLORS,
  WORKFLOW_STEP_KEY_PATTERN,
} from "@/lib/workflows/constants";

/** M02 §4.4: per-company workflow (internal steps, ADDITIONAL to the records' status fields). */
const LocalizedRequired = {
  en: { type: String, required: true, trim: true, maxlength: 80 },
  fr: { type: String, required: true, trim: true, maxlength: 80 },
};

const StepSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, match: WORKFLOW_STEP_KEY_PATTERN },
    label: LocalizedRequired,
    color: { type: String, enum: WORKFLOW_STEP_COLORS, default: "gray" },
    order: { type: Number, required: true },
    isInitial: { type: Boolean, default: false },
    isFinal: { type: Boolean, default: false },
  },
  { _id: false }
);

const TransitionSchema = new mongoose.Schema(
  {
    from: { type: String, required: true },
    to: { type: String, required: true },
    // Empty = anyone with the entity module's "edit" permission.
    allowedRoles: { type: [{ type: String, enum: COMPANY_ASSIGNABLE_ROLES }], default: [] },
    requireComment: { type: Boolean, default: false },
  },
  { _id: false }
);

const AutomationSchema = new mongoose.Schema(
  {
    trigger: { onEnterStep: { type: String, required: true } },
    action: {
      type: { type: String, enum: WORKFLOW_ACTION_TYPES, required: true },
      userIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
      roles: { type: [String], default: [] },
      taskTitle: { en: { type: String, default: null }, fr: { type: String, default: null } },
      taskAssigneeId: { type: mongoose.Schema.Types.ObjectId, default: null },
      taskDueInDays: { type: Number, default: null },
    },
    isActive: { type: Boolean, default: true },
  },
  { _id: false }
);

const WorkflowDefinitionSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    entity: { type: String, required: true, enum: WORKFLOW_ENTITIES },
    name: LocalizedRequired,
    isActive: { type: Boolean, default: true },
    steps: { type: [StepSchema], default: [] },
    transitions: { type: [TransitionSchema], default: [] },
    automations: { type: [AutomationSchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

WorkflowDefinitionSchema.index({ companyId: 1, entity: 1, isActive: 1 }, { name: "workflow_company_entity_active" });
// Safety net for "at most ONE active workflow per entity per company" (the repository also enforces it
// inside a transaction): a second active row for the same company + entity is a duplicate key.
WorkflowDefinitionSchema.index(
  { companyId: 1, entity: 1 },
  { unique: true, partialFilterExpression: { isActive: true }, name: "workflow_one_active_per_entity" }
);

export type WorkflowDefinitionDocument = InferSchemaType<typeof WorkflowDefinitionSchema>;

const WorkflowDefinition =
  (mongoose.models.WorkflowDefinition as Model<WorkflowDefinitionDocument>) ||
  mongoose.model<WorkflowDefinitionDocument>("WorkflowDefinition", WorkflowDefinitionSchema);

export default WorkflowDefinition;
