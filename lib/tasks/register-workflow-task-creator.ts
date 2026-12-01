/**
 * M03/B2 (M03-D2): activates the M02 workflow automation "create_task" by registering the Task module.
 * Server-only side-effect module, imported by app/api/workflows/transition/route.ts and the task routes.
 * It is deliberately NOT imported by lib/workflows/automations.ts or db/repository/workflow.ts, so calling
 * transitionRecord() alone keeps the M02 fallback (skipped with "task_module_unavailable").
 */
import { createTaskFromWorkflow } from "@/db/repository/task";
import { registerWorkflowTaskCreator } from "@/lib/workflows/automations";

registerWorkflowTaskCreator(createTaskFromWorkflow);

export const WORKFLOW_TASK_CREATOR_REGISTERED = true;
