/**
 * M02/F6: list filter on the internal workflow step (`?workflowStep=<key>`). Pure: the server builds the
 * Mongo condition from the company's ACTIVE workflow, never from the raw query value.
 */
import { WORKFLOW_ENTITIES, WORKFLOW_STEP_KEY_PATTERN, type WorkflowDefinitionLike, type WorkflowEntity } from "./constants";
import { initialStep } from "./engine";

export const WORKFLOW_STEP_FILTER_PARAM = "workflowStep";

export function isWorkflowEntity(entity: string): entity is WorkflowEntity {
  return (WORKFLOW_ENTITIES as readonly string[]).includes(entity);
}

/**
 * Condition on `workflowStep` for records in step `stepKey`, or null when the key is not a step of `def`.
 * Records without a step, or with a step the workflow does not know, count as being in the initial step
 * (same rule as engine.effectiveStep, D24), so the initial step matches "every key except the others".
 */
export function workflowStepCondition(
  def: Pick<WorkflowDefinitionLike, "steps">,
  stepKey: string
): Record<string, unknown> | null {
  if (!WORKFLOW_STEP_KEY_PATTERN.test(stepKey)) return null;
  const steps = def.steps ?? [];
  if (!steps.some((step) => step.key === stepKey)) return null;
  if (initialStep(def)?.key !== stepKey) return { workflowStep: stepKey };
  const others = steps.filter((step) => step.key !== stepKey).map((step) => step.key);
  return { workflowStep: { $nin: others } };
}
