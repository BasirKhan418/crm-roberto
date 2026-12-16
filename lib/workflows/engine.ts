/**
 * M02/B7: pure workflow engine (no DB). Shared by the API (repository) and the builder UI (F6), so the
 * browser validates a draft with exactly the rules the server applies.
 */
import {
  MAX_AUTOMATIONS_PER_STEP,
  MAX_WORKFLOW_STEPS,
  MIN_WORKFLOW_STEPS,
  WORKFLOW_STEP_KEY_PATTERN,
  type WorkflowDefinitionLike,
  type WorkflowStepLike,
  type WorkflowTransitionLike,
} from "./constants";

export type WorkflowIssue = { path: string; code: string };
export type WorkflowValidation = { ok: true } | { ok: false; issues: WorkflowIssue[] };

export type TransitionCheck =
  | { ok: true; transition: WorkflowTransitionLike }
  | { ok: false; code: "workflow.invalidTransition" | "workflow.roleNotAllowed" | "workflow.commentRequired" };

/**
 * Structural rules: ≥2 steps (≤30), valid and unique step keys, exactly one initial step, ≥1 final
 * step, transitions between existing steps, no transition leaving a final step, no self or duplicate
 * transition, automations on existing steps and at most 10 automations per step.
 */
export function validateDefinition(def: WorkflowDefinitionLike): WorkflowValidation {
  const issues: WorkflowIssue[] = [];
  const steps = def.steps ?? [];
  const transitions = def.transitions ?? [];
  const automations = def.automations ?? [];

  if (steps.length < MIN_WORKFLOW_STEPS) issues.push({ path: "steps", code: "workflow.minSteps" });
  if (steps.length > MAX_WORKFLOW_STEPS) issues.push({ path: "steps", code: "workflow.maxSteps" });

  const keys = new Set<string>();
  steps.forEach((step, index) => {
    if (!WORKFLOW_STEP_KEY_PATTERN.test(step.key)) issues.push({ path: `steps.${index}.key`, code: "workflow.invalidStepKey" });
    if (keys.has(step.key)) issues.push({ path: `steps.${index}.key`, code: "workflow.duplicateStepKey" });
    keys.add(step.key);
  });

  const initialCount = steps.filter((step) => step.isInitial).length;
  if (steps.length > 0 && initialCount !== 1) issues.push({ path: "steps", code: "workflow.initialStepCount" });
  if (steps.length > 0 && !steps.some((step) => step.isFinal)) issues.push({ path: "steps", code: "workflow.finalStepRequired" });

  const finals = new Set(steps.filter((step) => step.isFinal).map((step) => step.key));
  const edges = new Set<string>();
  transitions.forEach((transition, index) => {
    const path = `transitions.${index}`;
    if (!keys.has(transition.from) || !keys.has(transition.to)) {
      issues.push({ path, code: "workflow.unknownStep" });
      return;
    }
    if (transition.from === transition.to) issues.push({ path, code: "workflow.selfTransition" });
    if (finals.has(transition.from)) issues.push({ path, code: "workflow.transitionFromFinal" });
    const edge = `${transition.from}→${transition.to}`;
    if (edges.has(edge)) issues.push({ path, code: "workflow.duplicateTransition" });
    edges.add(edge);
  });

  const perStep = new Map<string, number>();
  automations.forEach((automation, index) => {
    const step = automation.trigger?.onEnterStep;
    if (!step || !keys.has(step)) {
      issues.push({ path: `automations.${index}.trigger.onEnterStep`, code: "workflow.unknownStep" });
      return;
    }
    const count = (perStep.get(step) ?? 0) + 1;
    perStep.set(step, count);
    if (count === MAX_AUTOMATIONS_PER_STEP + 1) issues.push({ path: `automations.${index}`, code: "workflow.tooManyAutomations" });
  });

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

export function initialStep(def: Pick<WorkflowDefinitionLike, "steps">): WorkflowStepLike | null {
  return (def.steps ?? []).find((step) => step.isInitial) ?? null;
}

export function findStep(def: Pick<WorkflowDefinitionLike, "steps">, key: string | null | undefined): WorkflowStepLike | null {
  if (!key) return null;
  return (def.steps ?? []).find((step) => step.key === key) ?? null;
}

/**
 * The step a record is effectively in: its stored step when the workflow knows it, otherwise the
 * initial step (records created before the workflow was activated, or kept from a previous workflow).
 */
export function effectiveStep(def: Pick<WorkflowDefinitionLike, "steps">, stored: string | null | undefined): string | null {
  return findStep(def, stored)?.key ?? initialStep(def)?.key ?? null;
}

/** super_admin acts as administrator inside a company (00-GROUND-RULES §4). */
function companyRole(role: string | null | undefined): string {
  return role === "super_admin" ? "administrator" : (role ?? "");
}

/** Role rule of one transition: needs the module's edit permission, and a listed role when the list is not empty. */
export function roleMayUse(transition: WorkflowTransitionLike, role: string | null | undefined, hasEditPermission: boolean): boolean {
  if (!hasEditPermission) return false;
  const allowed = transition.allowedRoles ?? [];
  return allowed.length === 0 || allowed.includes(companyRole(role));
}

export function canTransition(params: {
  def: Pick<WorkflowDefinitionLike, "steps" | "transitions">;
  from: string | null | undefined;
  to: string;
  role: string | null | undefined;
  hasEditPermission: boolean;
  comment?: string | null;
}): TransitionCheck {
  const transition = (params.def.transitions ?? []).find((item) => item.from === params.from && item.to === params.to);
  if (!transition || !findStep(params.def, params.to)) return { ok: false, code: "workflow.invalidTransition" };
  if (!roleMayUse(transition, params.role, params.hasEditPermission)) return { ok: false, code: "workflow.roleNotAllowed" };
  if (transition.requireComment && !(params.comment ?? "").trim()) return { ok: false, code: "workflow.commentRequired" };
  return { ok: true, transition };
}

/**
 * Client report B8: a job site does not always follow its steps one by one (a signed job may start at once, a step may
 * need to be undone). For projects every step can be reached from every other one; a transition the company defined
 * keeps its own rules (roles, required comment). Other entities keep their strict transitions.
 */
export function withFreeMoves<T extends Pick<WorkflowDefinitionLike, "steps" | "transitions">>(def: T): T {
  const transitions = [...(def.transitions ?? [])];
  const known = new Set(transitions.map((item) => `${item.from}\u0000${item.to}`));
  for (const from of def.steps ?? []) {
    for (const to of def.steps ?? []) {
      if (from.key === to.key || known.has(`${from.key}\u0000${to.key}`)) continue;
      transitions.push({ from: from.key, to: to.key } as (typeof transitions)[number]);
    }
  }
  return { ...def, transitions };
}

/** Next steps the role may move a record to from `from` (the step control only offers these). */
export function allowedNextSteps(params: {
  def: Pick<WorkflowDefinitionLike, "steps" | "transitions">;
  from: string | null | undefined;
  role: string | null | undefined;
  hasEditPermission: boolean;
}): Array<{ step: WorkflowStepLike; requireComment: boolean }> {
  const result: Array<{ step: WorkflowStepLike; requireComment: boolean }> = [];
  for (const transition of params.def.transitions ?? []) {
    if (transition.from !== params.from) continue;
    if (!roleMayUse(transition, params.role, params.hasEditPermission)) continue;
    const step = findStep(params.def, transition.to);
    if (step) result.push({ step, requireComment: Boolean(transition.requireComment) });
  }
  return result.sort((a, b) => a.step.order - b.step.order);
}
