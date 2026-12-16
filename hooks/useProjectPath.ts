'use client';

import { useMemo } from 'react';

import { useAuthMe } from '@/hooks/useAuthMe';
import { sendBusinessRequest, type BusinessRequestResult } from '@/hooks/business-query';
import { useActiveWorkflow, type WorkflowItem } from '@/hooks/useWorkflows';
import { allowedProjectStatuses, type ProjectStatusValue } from '@/lib/projects/status';
import { projectStep } from '@/lib/projects/step-status';
import { hasModuleActionAccess } from '@/lib/route-access';
import { allowedNextSteps, findStep, withFreeMoves } from '@/lib/workflows/engine';
import { localizedName } from '@/components/workflows/workflow-ui';

/** A place on the path: a step of the trade, or one of the two side states. */
export type SideState = 'on_hold' | 'cancelled';
export const SIDE_STATES: readonly SideState[] = ['on_hold', 'cancelled'];
/** Side states share names with no step, but a company may name a step anything: the prefix keeps them apart. */
export const sideId = (state: SideState) => `side:${state}`;

type ProjectLike = { _id: string; status: ProjectStatusValue; workflowStep?: string | null };

const isSide = (status: ProjectStatusValue): status is SideState => status === 'on_hold' || status === 'cancelled';

export type ProjectPath = {
  workflow: WorkflowItem;
  /** Every place, in order: the steps, then the side states. */
  steps: WorkflowItem['steps'];
  /** Where the project is: a step key, or "side:on_hold" / "side:cancelled". */
  placeOf: (project: ProjectLike) => string;
  stepOf: (project: ProjectLike) => string | null;
  label: (locale: 'en' | 'fr', place: string) => string | null;
  color: (place: string) => string | null;
  /** The places this person may move the project to. */
  targets: (project: ProjectLike) => string[];
  move: (project: ProjectLike, place: string) => Promise<BusinessRequestResult<Record<string, unknown>>>;
};

/**
 * The single path of a project in a trade that has project steps (null otherwise: the project keeps its statuses).
 * Moving to a step goes through the workflow; pausing, cancelling, resuming and reopening go through the status rules.
 */
export function useProjectPath(): ProjectPath | null {
  const { user } = useAuthMe();
  const { workflow } = useActiveWorkflow('project');

  return useMemo(() => {
    if (!workflow) return null;
    const steps = [...workflow.steps].sort((a, b) => a.order - b.order);
    const canEdit = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'edit' });
    const stepOf = (project: ProjectLike) => projectStep(workflow, project);
    return {
      workflow,
      steps,
      stepOf,
      placeOf: (project) => (isSide(project.status) ? sideId(project.status) : (stepOf(project) ?? '')),
      label: (locale, place) => {
        const step = findStep(workflow, place);
        return step ? localizedName(step.label, locale) || step.key : null;
      },
      color: (place) => findStep(workflow, place)?.color ?? null,
      targets: (project) => {
        if (!canEdit || !user || project.status === 'cancelled') return [];
        const current = stepOf(project);
        const next = allowedNextSteps({ def: withFreeMoves(workflow), from: current, role: user.role, hasEditPermission: canEdit }).map((option) => option.step.key);
        const statuses = allowedProjectStatuses(project.status, user.role);
        const sides = SIDE_STATES.filter((state) => statuses.includes(state)).map(sideId);
        // On hold: back to the step it was paused in. Finished: back to the last working step (administrator only).
        const back = project.status === 'on_hold' && current ? [current] : project.status === 'completed' && statuses.includes('in_progress') ? lastWorkingStep(steps) : [];
        return [...new Set([...back, ...next, ...sides])];
      },
      move: (project, place) => {
        const side = SIDE_STATES.find((state) => sideId(state) === place);
        if (side) return sendBusinessRequest(`/api/projects/${project._id}/status`, 'POST', { to: side });
        // Resuming or reopening keeps or restores the step by itself (db/repository/project.ts setProjectStatus).
        const resumes = project.status === 'on_hold' && place === stepOf(project);
        if (resumes || project.status === 'completed') return sendBusinessRequest(`/api/projects/${project._id}/status`, 'POST', { to: 'in_progress' });
        return sendBusinessRequest('/api/workflows/transition', 'POST', { entity: 'project', recordId: project._id, to: place, comment: null });
      },
    };
  }, [user, workflow]);
}

function lastWorkingStep(steps: WorkflowItem['steps']): string[] {
  const working = steps.filter((step) => !step.isFinal && !step.isInitial);
  return working.length > 0 ? [working[working.length - 1].key] : [];
}
