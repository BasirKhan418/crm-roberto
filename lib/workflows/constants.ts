/**
 * M02 §4.4 workflow constants. Pure (no mongoose import) so client components can use them.
 */
import { CUSTOM_FIELD_ENTITY_MODULE } from "@/lib/custom-fields/constants";

export const WORKFLOW_ENTITIES = ["client", "supplier", "quote", "invoice", "project", "task"] as const;
export const WORKFLOW_STEP_COLORS = ["gray", "blue", "amber", "green", "red", "purple"] as const;
export const WORKFLOW_ACTION_TYPES = ["notify_users", "notify_roles", "create_task"] as const;
export const WORKFLOW_STEP_KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

export const MAX_WORKFLOW_STEPS = 30;
export const MIN_WORKFLOW_STEPS = 2;
/** M02/B8: at most 10 automations per step. */
export const MAX_AUTOMATIONS_PER_STEP = 10;
export const MAX_WORKFLOW_COMMENT_LENGTH = 1000;

export type WorkflowEntity = (typeof WORKFLOW_ENTITIES)[number];
export type WorkflowStepColor = (typeof WORKFLOW_STEP_COLORS)[number];
export type WorkflowActionType = (typeof WORKFLOW_ACTION_TYPES)[number];

/** Role-matrix module that owns each entity's records (same map as custom fields). */
export const WORKFLOW_ENTITY_MODULE = {
  client: CUSTOM_FIELD_ENTITY_MODULE.client,
  supplier: CUSTOM_FIELD_ENTITY_MODULE.supplier,
  quote: CUSTOM_FIELD_ENTITY_MODULE.quote,
  invoice: CUSTOM_FIELD_ENTITY_MODULE.invoice,
  project: CUSTOM_FIELD_ENTITY_MODULE.project,
  task: CUSTOM_FIELD_ENTITY_MODULE.task,
} as const satisfies Record<WorkflowEntity, string>;

export type LocalizedName = { en: string; fr: string };

export type WorkflowStepLike = {
  key: string;
  label: LocalizedName;
  color?: WorkflowStepColor | string;
  order: number;
  isInitial?: boolean;
  isFinal?: boolean;
};

export type WorkflowTransitionLike = {
  from: string;
  to: string;
  allowedRoles?: string[];
  requireComment?: boolean;
};

export type WorkflowAutomationLike = {
  trigger: { onEnterStep: string };
  action: {
    type: WorkflowActionType | string;
    userIds?: unknown[];
    roles?: string[];
    taskTitle?: { en?: string | null; fr?: string | null } | null;
    taskAssigneeId?: unknown;
    taskDueInDays?: number | null;
  };
  isActive?: boolean;
};

/** Plain shape of a workflow definition (lean document, API JSON or builder draft). */
export type WorkflowDefinitionLike = {
  _id?: unknown;
  entity?: WorkflowEntity | string;
  name?: LocalizedName;
  isActive?: boolean;
  steps: WorkflowStepLike[];
  transitions: WorkflowTransitionLike[];
  automations?: WorkflowAutomationLike[];
};

export type WorkflowHistoryEntry = {
  from: string | null;
  to: string;
  by?: unknown;
  at?: Date | string;
  comment?: string | null;
};
