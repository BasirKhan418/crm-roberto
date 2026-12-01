'use client';

import { ChevronDown } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TableCell, TableHead } from '@/components/ui/table';
import { WORKFLOW_STEP_FILTER, type CustomFieldFiltersApi } from '@/hooks/useCustomFieldFilters';
import { useActiveWorkflow, type WorkflowItem } from '@/hooks/useWorkflows';
import { isWorkflowEntity } from '@/lib/workflows/list-filter';
import { effectiveStep, findStep } from '@/lib/workflows/engine';
import { cn } from '@/lib/utils';

import { localizedName, workflowText, WorkflowStepBadge } from './workflow-ui';

type RowWithStep = { workflowStep?: string | null };

/** M02/F6: the entity's active workflow for list Step columns (null → no column). */
export function useWorkflowStepColumn(entity: string): WorkflowItem | null {
  const { workflow } = useActiveWorkflow(isWorkflowEntity(entity) ? entity : null);
  return workflow;
}

function StepBadgeFor({ workflow, row, testId }: { workflow: WorkflowItem; row: RowWithStep; testId?: string }) {
  const { locale } = useLocale();
  const step = findStep(workflow, effectiveStep(workflow, row.workflowStep));
  if (!step) return <span className="text-muted-foreground">—</span>;
  return <WorkflowStepBadge label={localizedName(step.label, locale) || step.key} color={step.color} testId={testId} />;
}

export function WorkflowStepHead({ workflow, className }: { workflow: WorkflowItem | null; className?: string }) {
  const { locale } = useLocale();
  if (!workflow) return null;
  return (
    <TableHead className={className} data-testid="wf-col-step">
      {workflowText(locale)('stepColumn')}
    </TableHead>
  );
}

export function WorkflowStepCell({ workflow, row, className }: { workflow: WorkflowItem | null; row: RowWithStep; className?: string }) {
  if (!workflow) return null;
  return (
    <TableCell className={cn('max-w-44', className)} data-testid="wf-cell-step">
      <StepBadgeFor workflow={workflow} row={row} />
    </TableCell>
  );
}

/** Mobile/card views: the step badge under the title. */
export function WorkflowStepCardBadge({ workflow, row }: { workflow: WorkflowItem | null; row: RowWithStep }) {
  if (!workflow) return null;
  return (
    <div className="flex">
      <StepBadgeFor workflow={workflow} row={row} testId="wf-card-step" />
    </div>
  );
}

/** Step filter chip (inside CustomFieldsFilterBar): `workflowStep=<key>` through the shared filter state. */
export function WorkflowStepFilterChip({ workflow, api }: { workflow: WorkflowItem; api: CustomFieldFiltersApi }) {
  const { locale } = useLocale();
  const t = workflowText(locale);
  const selected = api.filters[WORKFLOW_STEP_FILTER];
  const selectedStep = selected ? findStep(workflow, selected) : null;
  const steps = [...workflow.steps].sort((a, b) => a.order - b.order);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={selectedStep ? 'secondary' : 'outline'}
          className={cn('h-8 max-w-full rounded-full', selectedStep && 'border-primary/40')}
          data-testid="wf-filter"
        >
          <span className="truncate">
            {t('filterStep')}
            {selectedStep ? `: ${localizedName(selectedStep.label, locale) || selectedStep.key}` : ''}
          </span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64">
        <p className="mb-2 text-sm font-medium" id="wf-filter-title">
          {t('filterStep')}
        </p>
        <div role="radiogroup" aria-labelledby="wf-filter-title" className="flex flex-col gap-1">
          <Button
            type="button"
            role="radio"
            aria-checked={!selected}
            variant={!selected ? 'secondary' : 'ghost'}
            size="sm"
            className="justify-start"
            data-testid="wf-filter-all"
            onClick={() => api.setParam(WORKFLOW_STEP_FILTER, null)}
          >
            {t('allSteps')}
          </Button>
          {steps.map((step) => (
            <Button
              key={step.key}
              type="button"
              role="radio"
              aria-checked={selected === step.key}
              variant={selected === step.key ? 'secondary' : 'ghost'}
              size="sm"
              className="justify-start"
              data-testid={`wf-filter-step-${step.key}`}
              onClick={() => api.setParam(WORKFLOW_STEP_FILTER, step.key)}
            >
              <WorkflowStepBadge label={localizedName(step.label, locale) || step.key} color={step.color} />
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
