/**
 * One path for a project whose trade has project steps (Prospect → Signé → … → Clôturé): the STEP is what people see and
 * move; Project.status follows it, because the planning, the reminders and the dashboards read the status.
 *
 *   first step → draft · last step(s) and "delivered" → completed · a "signed / planned / preparation" step → planned ·
 *   others → in progress
 *
 * "On hold" and "cancelled" are side states: they do not change the step. Pure and client-safe. A company without project
 * steps keeps the status machine of lib/projects/status.ts and never reaches this file.
 */
import type { ProjectStatusValue } from "@/lib/projects/status";
import { effectiveStep, findStep, initialStep } from "@/lib/workflows/engine";
import type { WorkflowDefinitionLike } from "@/lib/workflows/constants";

type Definition = Pick<WorkflowDefinitionLike, "steps">;

/** Steps of the trade templates where the work is agreed but has not started on site. */
const PLANNED_STEPS = new Set(["signed", "quote_signed", "planned", "preparation"]);

/**
 * Steps where the work is finished although the workflow goes on (garage: the vehicle is "delivered", the order is
 * "closed" afterwards). A final step cannot have a next step, so these are not marked final.
 */
const COMPLETED_STEPS = new Set(["delivered"]);

/** The status a project has in this step. null for a step the workflow does not know. */
export function statusForStep(def: Definition, stepKey: string | null | undefined): ProjectStatusValue | null {
  const step = findStep(def, stepKey);
  if (!step) return null;
  if (step.isFinal || COMPLETED_STEPS.has(step.key)) return "completed";
  if (PLANNED_STEPS.has(step.key)) return "planned";
  return step.isInitial ? "draft" : "in_progress";
}

const orderedSteps = (def: Definition) => [...(def.steps ?? [])].sort((a, b) => a.order - b.order);

/**
 * The step that goes with a status: the current one when it already does, else the first such step (the last one when a
 * finished project is reopened). null when no step of this trade has that status, or for a side state.
 */
export function stepForStatus(def: Definition, status: ProjectStatusValue, options: { current?: string | null; pick?: "first" | "last" } = {}): string | null {
  if (status === "on_hold" || status === "cancelled") return null;
  if (options.current && statusForStep(def, options.current) === status) return options.current;
  const matching = orderedSteps(def).filter((step) => statusForStep(def, step.key) === status);
  return (options.pick === "last" ? matching[matching.length - 1] : matching[0])?.key ?? null;
}

/**
 * The step a project is in: its stored step, or (a project older than the workflow) the one that goes with its status, so
 * a running job never reads "Prospect".
 */
export function projectStep(def: Definition, project: { workflowStep?: string | null; status?: string | null }): string | null {
  if (findStep(def, project.workflowStep)) return project.workflowStep as string;
  const byStatus = project.status ? stepForStatus(def, project.status as ProjectStatusValue) : null;
  return byStatus ?? effectiveStep(def, project.workflowStep) ?? initialStep(def)?.key ?? null;
}

const RANK: Partial<Record<ProjectStatusValue, number>> = { draft: 0, planned: 1, in_progress: 2, completed: 3 };

/**
 * Brings an existing project's step and status together without moving either backwards: whichever is further ahead wins.
 * Used by the migration. null when they already agree, or for a project on hold or cancelled.
 */
export function alignStepAndStatus(def: Definition, project: { workflowStep?: string | null; status: ProjectStatusValue }): { workflowStep: string; status: ProjectStatusValue } | null {
  const rank = RANK[project.status];
  if (rank === undefined) return null;
  const stored = findStep(def, project.workflowStep)?.key ?? null;
  const step = stored ?? projectStep(def, project);
  const stepStatus = statusForStep(def, step);
  if (!step || !stepStatus) return null;
  if (stepStatus === project.status) return stored === step ? null : { workflowStep: step, status: project.status };
  if ((RANK[stepStatus] as number) > rank) return { workflowStep: step, status: stepStatus };
  const ahead = stepForStatus(def, project.status);
  return ahead ? { workflowStep: ahead, status: project.status } : null;
}
