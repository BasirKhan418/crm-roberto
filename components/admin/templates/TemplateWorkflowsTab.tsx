'use client';

import { useRef, useState } from 'react';

import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { WorkflowBuilder } from '@/components/workflows/WorkflowBuilder';
import { workflowText, WorkflowStepper } from '@/components/workflows/workflow-ui';
import type { Locale } from '@/components/providers/locale-provider';
import type { WorkflowItem } from '@/hooks/useWorkflows';
import { fillPlaceholders, type EditorDraft } from '@/lib/templates/template-editor';
import { WORKFLOW_ENTITIES, type WorkflowEntity } from '@/lib/workflows/constants';

import { templateAdminMessages } from './template-admin-text';

type WorkflowDraftItem = EditorDraft['workflows'][number];

/** A template workflow as the builder's WorkflowItem (no _id in a template: a stable synthetic one). */
function asWorkflowItem(workflow: WorkflowDraftItem, index: number): WorkflowItem {
  return { ...(workflow as unknown as Omit<WorkflowItem, '_id' | 'isActive'>), _id: `template-${index}`, isActive: false };
}

/**
 * M09/F5 "Workflows" tab: the template's workflows, edited with the M02 WorkflowBuilder in template mode
 * (onTemplateSave: same createWorkflowSchema, nothing is sent to /api/workflows; no company users to notify).
 */
export function TemplateWorkflowsTab({
  workflows,
  locale,
  errors,
  onChange,
}: {
  workflows: WorkflowDraftItem[];
  locale: Locale;
  errors: Record<string, string>;
  onChange: (workflows: WorkflowDraftItem[]) => void;
}) {
  const t = templateAdminMessages[locale].workflows;
  const wt = workflowText(locale);
  const [newEntity, setNewEntity] = useState<WorkflowEntity>('project');
  // undefined = closed, null = new workflow, number = index in `workflows`
  const [editing, setEditing] = useState<number | null | undefined>(undefined);
  const [formNonce, setFormNonce] = useState(0);
  const openerRef = useRef<HTMLElement | null>(null);
  const current = typeof editing === 'number' ? workflows[editing] : null;
  const errorsOf = (index: number) =>
    Object.entries(errors)
      .filter(([path]) => path === `workflows.${index}` || path.startsWith(`workflows.${index}.`))
      .map(([, message]) => message);

  function open(target: number | null, opener: HTMLElement) {
    openerRef.current = opener;
    setFormNonce((value) => value + 1);
    setEditing(target);
  }

  function save(definition: WorkflowDraftItem) {
    // Stored template workflows carry no isActive (the planner decides activation at apply time).
    const copy: WorkflowDraftItem = { ...definition };
    delete copy.isActive;
    onChange(editing === null || editing === undefined ? [...workflows, copy] : workflows.map((workflow, index) => (index === editing ? copy : workflow)));
    setEditing(undefined);
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.description}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="w-full space-y-1.5 sm:max-w-xs">
          <Label htmlFor="tpl-wf-entity">{t.entity}</Label>
          <Select value={newEntity} onValueChange={(value) => setNewEntity(value as WorkflowEntity)}>
            <SelectTrigger id="tpl-wf-entity" data-testid="tpl-wf-entity" className="min-h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WORKFLOW_ENTITIES.map((item) => (
                <SelectItem key={item} value={item}>
                  {wt(`entities.${item}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="button" className="min-h-11" data-testid="tpl-wf-add" onClick={(event) => open(null, event.currentTarget)}>
          <PlusIcon className="size-4" aria-hidden />
          {t.add}
        </Button>
      </div>

      {workflows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/80 bg-muted/25 px-4 py-6 text-center text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <ul className="space-y-3" data-testid="tpl-wf-list">
          {workflows.map((workflow, index) => {
            const name = workflow.name[locale] || workflow.name.en;
            const item = asWorkflowItem(workflow, index);
            const rowErrors = errorsOf(index);
            return (
              <li key={`${workflow.entity}.${workflow.name.en}.${index}`} className="space-y-3 rounded-xl border border-border/60 p-4" data-testid={`tpl-wf-${index}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{name}</h3>
                      <Badge variant="outline">{wt(`entities.${workflow.entity}`)}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{fillPlaceholders(t.steps, { count: item.steps.length })}</p>
                  </div>
                  <div className="flex gap-1">
                    <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={(event) => open(index, event.currentTarget)}>
                      <PencilIcon className="size-4" aria-hidden />
                      {t.edit}
                      <span className="sr-only">: {name}</span>
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => onChange(workflows.filter((_, position) => position !== index))}>
                      <Trash2Icon className="size-4" aria-hidden />
                      {t.remove}
                      <span className="sr-only">: {name}</span>
                    </Button>
                  </div>
                </div>
                <WorkflowStepper steps={[...item.steps].sort((a, b) => a.order - b.order)} locale={locale} />
                {rowErrors.length > 0 ? <p className="text-xs text-destructive">{[...new Set(rowErrors)].join(' · ')}</p> : null}
              </li>
            );
          })}
        </ul>
      )}

      <Sheet open={editing !== undefined} onOpenChange={(next) => !next && setEditing(undefined)}>
        <SheetContent
          side="right"
          className="w-full gap-0 sm:max-w-3xl data-[side=right]:sm:max-w-3xl"
          data-testid="tpl-wf-sheet"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openerRef.current?.focus();
          }}
        >
          <SheetHeader>
            <SheetTitle>{current ? t.formTitleEdit : t.formTitleNew}</SheetTitle>
            <SheetDescription>{t.formDescription}</SheetDescription>
          </SheetHeader>
          {editing !== undefined ? (
            <WorkflowBuilder
              key={formNonce}
              entity={(current?.entity as WorkflowEntity | undefined) ?? newEntity}
              workflow={current && typeof editing === 'number' ? asWorkflowItem(current, editing) : null}
              locale={locale}
              canManage
              users={[]}
              taskModuleAvailable
              onSaved={() => setEditing(undefined)}
              onCancel={() => setEditing(undefined)}
              onTemplateSave={(definition) => save(definition as unknown as WorkflowDraftItem)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
