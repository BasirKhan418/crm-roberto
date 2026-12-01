import { z } from "zod";

import { COMPANY_ASSIGNABLE_ROLES } from "@/lib/permissions";
import {
  MAX_WORKFLOW_COMMENT_LENGTH,
  MAX_WORKFLOW_STEPS,
  WORKFLOW_ACTION_TYPES,
  WORKFLOW_ENTITIES,
  WORKFLOW_STEP_COLORS,
  WORKFLOW_STEP_KEY_PATTERN,
} from "@/lib/workflows/constants";
import { validateDefinition, type WorkflowIssue } from "@/lib/workflows/engine";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "workflow.invalidId");

const requiredName = z.string().trim().min(1, "workflow.labelRequired").max(80, "workflow.labelTooLong");
export const workflowNameSchema = z.object({ en: requiredName, fr: requiredName });

const stepKey = z.string().trim().regex(WORKFLOW_STEP_KEY_PATTERN, "workflow.invalidStepKey");

export const workflowStepSchema = z.object({
  key: stepKey,
  label: workflowNameSchema,
  color: z.enum(WORKFLOW_STEP_COLORS).optional().default("gray"),
  order: z.number().int().min(0).max(1000),
  isInitial: z.boolean().optional().default(false),
  isFinal: z.boolean().optional().default(false),
});

export const workflowTransitionSchema = z.object({
  from: stepKey,
  to: stepKey,
  allowedRoles: z
    .array(z.enum(COMPANY_ASSIGNABLE_ROLES))
    .max(COMPANY_ASSIGNABLE_ROLES.length)
    .optional()
    .default([])
    .refine((roles) => new Set(roles).size === roles.length, "workflow.duplicateRole"),
  requireComment: z.boolean().optional().default(false),
});

const optionalTitle = z
  .string()
  .trim()
  .max(200, "workflow.taskTitleTooLong")
  .nullish()
  .transform((value) => (value ? value : null));

export const workflowAutomationSchema = z
  .object({
    trigger: z.object({ onEnterStep: stepKey }),
    action: z.object({
      type: z.enum(WORKFLOW_ACTION_TYPES),
      userIds: z.array(objectId).max(50).optional().default([]),
      roles: z.array(z.enum(COMPANY_ASSIGNABLE_ROLES)).max(COMPANY_ASSIGNABLE_ROLES.length).optional().default([]),
      taskTitle: z.object({ en: optionalTitle, fr: optionalTitle }).optional(),
      taskAssigneeId: objectId.nullish().transform((value) => value ?? null),
      taskDueInDays: z.number().int().min(0).max(365).nullish().transform((value) => value ?? null),
    }),
    isActive: z.boolean().optional().default(true),
  })
  .superRefine((automation, ctx) => {
    const { action } = automation;
    if (action.type === "notify_users" && action.userIds.length === 0) {
      ctx.addIssue({ code: "custom", path: ["action", "userIds"], message: "workflow.usersRequired" });
    }
    if (action.type === "notify_roles" && action.roles.length === 0) {
      ctx.addIssue({ code: "custom", path: ["action", "roles"], message: "workflow.rolesRequired" });
    }
    if (action.type === "create_task" && (!action.taskTitle?.en || !action.taskTitle?.fr)) {
      ctx.addIssue({ code: "custom", path: ["action", "taskTitle"], message: "workflow.taskTitleRequired" });
    }
  });

const stepsSchema = z.array(workflowStepSchema).max(MAX_WORKFLOW_STEPS, "workflow.maxSteps");
const transitionsSchema = z.array(workflowTransitionSchema).max(200);
const automationsSchema = z.array(workflowAutomationSchema).max(100);

/** "steps.0.key" → ["steps", 0, "key"] for a Zod issue path. */
function issuePath(path: string): Array<string | number> {
  return path.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

export function addWorkflowIssues(ctx: z.RefinementCtx, issues: WorkflowIssue[]) {
  for (const issue of issues) ctx.addIssue({ code: "custom", path: issuePath(issue.path), message: issue.code });
}

export const createWorkflowSchema = z
  .object({
    entity: z.enum(WORKFLOW_ENTITIES),
    name: workflowNameSchema,
    steps: stepsSchema,
    transitions: transitionsSchema.optional().default([]),
    automations: automationsSchema.optional().default([]),
    /** Activate right away (deactivates the entity's current workflow). Default: created inactive. */
    isActive: z.boolean().optional().default(false),
  })
  .superRefine((value, ctx) => {
    const result = validateDefinition(value);
    if (!result.ok) addWorkflowIssues(ctx, result.issues);
  });

/**
 * PATCH body. `entity` is NOT updatable (not part of this schema, so it is stripped). The merged
 * definition is re-validated with validateDefinition in the repository.
 */
export const updateWorkflowSchema = z
  .object({
    name: workflowNameSchema.optional(),
    steps: stepsSchema.optional(),
    transitions: transitionsSchema.optional(),
    automations: automationsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "validation.updateAtLeastOneField" });

export const listWorkflowsQuerySchema = z.object({
  entity: z.enum(WORKFLOW_ENTITIES).optional(),
  activeOnly: z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((value) => value === "true" || value === "1"),
});

export const workflowIdParamsSchema = z.object({ id: objectId });

/** M02/F6: GET /api/workflows/history?entity=&recordId= */
export const workflowHistoryQuerySchema = z.object({
  entity: z.enum(WORKFLOW_ENTITIES),
  recordId: objectId,
});

export const transitionRecordSchema = z.object({
  entity: z.enum(WORKFLOW_ENTITIES),
  recordId: objectId,
  to: stepKey,
  comment: z
    .string()
    .trim()
    .max(MAX_WORKFLOW_COMMENT_LENGTH, "workflow.commentTooLong")
    .nullish()
    .transform((value) => (value ? value : null)),
});

export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;
export type TransitionRecordInput = z.infer<typeof transitionRecordSchema>;
