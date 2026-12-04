'use client';

import { useMemo, useRef, useState } from 'react';

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVerticalIcon, Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';

import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { sendWorkflowRequest, type WorkflowItem } from '@/hooks/useWorkflows';
import { COMPANY_ASSIGNABLE_ROLES } from '@/lib/permissions';
import {
  draftFromWorkflow,
  draftToPayload,
  emptyDraft,
  hasTransition,
  newDraftStep,
  orderedTransitions,
  removeStep,
  renameStep,
  setInitialStep,
  setStepKey,
  toggleTransition,
  type DraftAutomation,
  type DraftStep,
  type DraftTransition,
  type WorkflowDraft,
} from '@/lib/workflows/builder-draft';
import { MAX_WORKFLOW_STEPS, WORKFLOW_ACTION_TYPES, WORKFLOW_STEP_COLORS, type WorkflowActionType, type WorkflowEntity, type WorkflowStepColor } from '@/lib/workflows/constants';
import { cn } from '@/lib/utils';
import { createWorkflowSchema } from '@/validators/workflow.schema';

import { localizedName, resolveWorkflowMessage, stepColorClasses, workflowText, WorkflowStepper, type Locale } from './workflow-ui';

export type WorkflowBuilderUser = { _id: string; name: string; role?: string };

/** Roles a workflow can name (external accountants never use the CRM screens). */
const WORKFLOW_ROLES = COMPANY_ASSIGNABLE_ROLES.filter((role) => role !== 'external_accountant');

type Errors = Record<string, string>;

function errorsUnder(errors: Errors, prefix: string): string[] {
  return Object.entries(errors)
    .filter(([path]) => path === prefix || path.startsWith(`${prefix}.`))
    .map(([, message]) => message);
}

function FieldErrors({ messages, id }: { messages: string[]; id?: string }) {
  if (messages.length === 0) return null;
  return (
    <div id={id} className="space-y-0.5">
      {[...new Set(messages)].map((message) => (
        <p key={message} className="text-xs text-destructive">
          {message}
        </p>
      ))}
    </div>
  );
}

function StepRow({
  step,
  index,
  count,
  locale,
  disabled,
  errors,
  onRename,
  onKey,
  onColor,
  onInitial,
  onFinal,
  onRemove,
  onMove,
}: {
  step: DraftStep;
  index: number;
  count: number;
  locale: Locale;
  disabled: boolean;
  errors: string[];
  onRename: (label: { en?: string; fr?: string }) => void;
  onKey: (key: string) => void;
  onColor: (color: WorkflowStepColor) => void;
  onInitial: () => void;
  onFinal: (value: boolean) => void;
  onRemove: () => void;
  onMove: (delta: -1 | 1) => void;
}) {
  const t = workflowText(locale);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: step.uid, disabled });
  const label = step.label[locale] || step.label.en || step.key;
  const errorId = `wf-step-${index}-errors`;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-testid={`wf-step-${step.key}`}
      className={cn('rounded-xl border border-border/60 bg-card p-3 shadow-sm', isDragging && 'relative z-10 shadow-md', errors.length > 0 && 'border-destructive/60')}
    >
      <div className="flex gap-2">
        <div className="flex shrink-0 flex-col items-center">
          <button
            type="button"
            ref={setActivatorNodeRef}
            className="flex size-11 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-not-allowed"
            aria-label={t('dragStep', { label })}
            disabled={disabled}
            {...attributes}
            {...listeners}
          >
            <GripVerticalIcon className="size-4" aria-hidden />
          </button>
          <span className="sr-only">
            <button type="button" onClick={() => onMove(-1)} disabled={disabled || index === 0}>
              {t('moveUp')}
            </button>
            <button type="button" onClick={() => onMove(1)} disabled={disabled || index === count - 1}>
              {t('moveDown')}
            </button>
          </span>
        </div>
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`wf-step-label-en-${index}`}>{t('stepLabelEn')}</Label>
            <Input
              id={`wf-step-label-en-${index}`}
              data-testid={`wf-step-label-en-${index}`}
              value={step.label.en}
              maxLength={80}
              disabled={disabled}
              aria-describedby={errors.length > 0 ? errorId : undefined}
              onChange={(event) => onRename({ en: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`wf-step-label-fr-${index}`}>{t('stepLabelFr')}</Label>
            <Input
              id={`wf-step-label-fr-${index}`}
              data-testid={`wf-step-label-fr-${index}`}
              value={step.label.fr}
              maxLength={80}
              disabled={disabled}
              aria-describedby={errors.length > 0 ? errorId : undefined}
              onChange={(event) => onRename({ fr: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`wf-step-key-${index}`}>{t('stepKey')}</Label>
            <Input
              id={`wf-step-key-${index}`}
              data-testid={`wf-step-key-${index}`}
              value={step.key}
              maxLength={40}
              className="font-mono"
              readOnly={step.keyLocked}
              disabled={disabled}
              title={step.keyLocked ? t('stepKeyLocked') : undefined}
              aria-describedby={step.keyLocked ? `wf-step-key-hint-${index}` : undefined}
              onChange={(event) => onKey(event.target.value)}
            />
            {step.keyLocked ? (
              <p id={`wf-step-key-hint-${index}`} className="text-[11px] text-foreground/75">
                {t('stepKeyLocked')}
              </p>
            ) : null}
          </div>
          <div className="space-y-1">
            <Label htmlFor={`wf-step-color-${index}`}>{t('stepColor')}</Label>
            <Select value={step.color} onValueChange={(value) => onColor(value as WorkflowStepColor)} disabled={disabled}>
              <SelectTrigger id={`wf-step-color-${index}`} data-testid={`wf-step-color-${index}`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WORKFLOW_STEP_COLORS.map((color) => (
                  <SelectItem key={color} value={color}>
                    <span className={cn('size-2.5 rounded-full', stepColorClasses(color).dot)} aria-hidden />
                    {t(`colors.${color}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:col-span-2">
            <div className="flex items-center gap-2">
              <Switch
                id={`wf-step-initial-${index}`}
                data-testid={`wf-step-initial-${index}`}
                checked={step.isInitial}
                disabled={disabled}
                onCheckedChange={(checked) => checked && onInitial()}
              />
              <Label htmlFor={`wf-step-initial-${index}`} className="font-normal">
                {t('initial')}
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id={`wf-step-final-${index}`}
                data-testid={`wf-step-final-${index}`}
                checked={step.isFinal}
                disabled={disabled}
                onCheckedChange={(checked) => onFinal(checked)}
              />
              <Label htmlFor={`wf-step-final-${index}`} className="font-normal">
                {t('final')}
              </Label>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto text-destructive hover:text-destructive"
              disabled={disabled}
              onClick={onRemove}
              aria-label={t('removeStep', { label })}
              data-testid={`wf-step-remove-${index}`}
            >
              <Trash2Icon className="size-4" aria-hidden />
            </Button>
          </div>
          <div className="sm:col-span-2">
            <FieldErrors messages={errors} id={errorId} />
          </div>
        </div>
      </div>
    </li>
  );
}

function RoleChecks({
  idPrefix,
  selected,
  locale,
  disabled,
  onChange,
}: {
  idPrefix: string;
  selected: string[];
  locale: Locale;
  disabled: boolean;
  onChange: (roles: string[]) => void;
}) {
  const t = workflowText(locale);
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {WORKFLOW_ROLES.map((role) => {
        const id = `${idPrefix}-role-${role}`;
        const checked = selected.includes(role);
        return (
          <div key={role} className="flex items-center gap-2">
            <Checkbox
              id={id}
              data-testid={id}
              checked={checked}
              disabled={disabled}
              onCheckedChange={(value) => onChange(value === true ? [...selected, role] : selected.filter((item) => item !== role))}
            />
            <Label htmlFor={id} className="font-normal">
              {t(`roleNames.${role}`)}
            </Label>
          </div>
        );
      })}
    </div>
  );
}

function AutomationCard({
  automation,
  index,
  steps,
  users,
  taskModuleAvailable,
  locale,
  disabled,
  errors,
  onChange,
  onRemove,
}: {
  automation: DraftAutomation;
  index: number;
  steps: DraftStep[];
  users: WorkflowBuilderUser[] | null;
  taskModuleAvailable: boolean;
  locale: Locale;
  disabled: boolean;
  errors: string[];
  onChange: (next: DraftAutomation) => void;
  onRemove: () => void;
}) {
  const t = workflowText(locale);
  const prefix = `wf-automation-${index}`;
  return (
    <li className={cn('space-y-3 rounded-xl border border-border/60 bg-card p-3', errors.length > 0 && 'border-destructive/60')} data-testid={prefix}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${prefix}-step`}>{t('whenEntering')}</Label>
          <Select value={automation.stepUid} onValueChange={(value) => onChange({ ...automation, stepUid: value })} disabled={disabled}>
            <SelectTrigger id={`${prefix}-step`} data-testid={`${prefix}-step`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {steps.map((step) => (
                <SelectItem key={step.uid} value={step.uid}>
                  {localizedName(step.label, locale) || step.key}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${prefix}-type`}>{t('actionType')}</Label>
          <Select
            value={automation.type}
            onValueChange={(value) => onChange({ ...automation, type: value as WorkflowActionType })}
            disabled={disabled}
          >
            <SelectTrigger id={`${prefix}-type`} data-testid={`${prefix}-type`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WORKFLOW_ACTION_TYPES.map((type) => (
                <SelectItem key={type} value={type} disabled={type === 'create_task' && !taskModuleAvailable && automation.type !== 'create_task'}>
                  {t(`actionTypes.${type}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!taskModuleAvailable ? <p className="text-[11px] text-muted-foreground">{t('actionTypes.create_task')}: {t('taskUnavailable')}</p> : null}
        </div>
      </div>

      {automation.type === 'notify_users' ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('users')}</legend>
          {users === null ? (
            <p className="text-sm text-muted-foreground">{t('usersUnavailable')}</p>
          ) : users.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noUsers')}</p>
          ) : (
            <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">
              {users.map((user) => {
                const id = `${prefix}-user-${user._id}`;
                const checked = automation.userIds.includes(user._id);
                return (
                  <div key={user._id} className="flex items-center gap-2">
                    <Checkbox
                      id={id}
                      data-testid={id}
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={(value) =>
                        onChange({
                          ...automation,
                          userIds: value === true ? [...automation.userIds, user._id] : automation.userIds.filter((item) => item !== user._id),
                        })
                      }
                    />
                    <Label htmlFor={id} className="min-w-0 truncate font-normal">
                      {user.name}
                      {user.role ? <span className="text-muted-foreground"> · {t(`roleNames.${user.role}`)}</span> : null}
                    </Label>
                  </div>
                );
              })}
            </div>
          )}
        </fieldset>
      ) : null}

      {automation.type === 'notify_roles' ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('rolesToNotify')}</legend>
          <RoleChecks idPrefix={prefix} selected={automation.roles} locale={locale} disabled={disabled} onChange={(roles) => onChange({ ...automation, roles })} />
        </fieldset>
      ) : null}

      {automation.type === 'create_task' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {!taskModuleAvailable ? <p className="text-sm text-muted-foreground sm:col-span-2">{t('taskUnavailable')}</p> : null}
          <div className="space-y-1">
            <Label htmlFor={`${prefix}-title-en`}>{t('taskTitleEn')}</Label>
            <Input
              id={`${prefix}-title-en`}
              value={automation.taskTitle.en}
              maxLength={200}
              disabled={disabled}
              onChange={(event) => onChange({ ...automation, taskTitle: { ...automation.taskTitle, en: event.target.value } })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${prefix}-title-fr`}>{t('taskTitleFr')}</Label>
            <Input
              id={`${prefix}-title-fr`}
              value={automation.taskTitle.fr}
              maxLength={200}
              disabled={disabled}
              onChange={(event) => onChange({ ...automation, taskTitle: { ...automation.taskTitle, fr: event.target.value } })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${prefix}-assignee`}>{t('taskAssignee')}</Label>
            <Select
              value={automation.taskAssigneeId ?? 'none'}
              onValueChange={(value) => onChange({ ...automation, taskAssigneeId: value === 'none' ? null : value })}
              disabled={disabled}
            >
              <SelectTrigger id={`${prefix}-assignee`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t('taskAssigneeNone')}</SelectItem>
                {(users ?? []).map((user) => (
                  <SelectItem key={user._id} value={user._id}>
                    {user.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${prefix}-due`}>{t('taskDueInDays')}</Label>
            <Input
              id={`${prefix}-due`}
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              value={automation.taskDueInDays}
              disabled={disabled}
              onChange={(event) => onChange({ ...automation, taskDueInDays: event.target.value })}
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Switch
            id={`${prefix}-active`}
            checked={automation.isActive}
            disabled={disabled}
            onCheckedChange={(checked) => onChange({ ...automation, isActive: checked })}
          />
          <Label htmlFor={`${prefix}-active`} className="font-normal">
            {t('automationActive')}
          </Label>
        </div>
        <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={disabled} onClick={onRemove} data-testid={`${prefix}-remove`}>
          <Trash2Icon className="size-4" aria-hidden /> {t('removeAutomation')}
        </Button>
      </div>
      <FieldErrors messages={errors} />
    </li>
  );
}

function TransitionMatrix({
  draft,
  locale,
  disabled,
  onToggle,
}: {
  draft: WorkflowDraft;
  locale: Locale;
  disabled: boolean;
  onToggle: (fromUid: string, toUid: string) => void;
}) {
  const t = workflowText(locale);
  const name = (step: DraftStep) => localizedName(step.label, locale) || step.key;
  return (
    <div className="max-w-full overflow-x-auto rounded-lg border border-border/60">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{t('transitions')}</caption>
        <thead>
          <tr className="bg-muted/40">
            <th scope="col" className="px-2 py-2 text-left text-xs font-medium text-muted-foreground">
              {t('fromTo')}
            </th>
            {draft.steps.map((step) => (
              <th key={step.uid} scope="col" className="min-w-20 px-2 py-2 text-center text-xs font-medium">
                {name(step)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {draft.steps.map((from) => (
            <tr key={from.uid} className="border-t border-border/60">
              <th scope="row" className="px-2 py-2 text-left text-xs font-medium">
                {name(from)}
              </th>
              {draft.steps.map((to) => {
                const checked = hasTransition(draft, from.uid, to.uid);
                const self = from.uid === to.uid;
                const blocked = self || (from.isFinal && !checked);
                return (
                  <td key={to.uid} className={cn('px-2 py-2 text-center', self && 'bg-muted/40')}>
                    {self ? (
                      <span aria-hidden className="text-muted-foreground">
                        —
                      </span>
                    ) : (
                      <Checkbox
                        className="size-5"
                        data-testid={`wf-transition-${from.key}-${to.key}`}
                        aria-label={t('transitionCell', { from: name(from), to: name(to) })}
                        checked={checked}
                        disabled={disabled || blocked}
                        onCheckedChange={() => onToggle(from.uid, to.uid)}
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * M02/F6: workflow builder (steps, allowed moves as a matrix with role / comment rules, automatic
 * actions, live preview). The draft is validated with the API's createWorkflowSchema (which runs the
 * engine's validateDefinition) before POST/PATCH; server errors are shown at their path.
 */
export function WorkflowBuilder({
  entity,
  workflow,
  locale,
  canManage,
  users,
  taskModuleAvailable,
  onSaved,
  onCancel,
  onTemplateSave,
}: {
  entity: WorkflowEntity;
  workflow: WorkflowItem | null;
  locale: Locale;
  canManage: boolean;
  users: WorkflowBuilderUser[] | null;
  taskModuleAvailable: boolean;
  onSaved: (item: WorkflowItem, mode: 'create' | 'update') => void;
  onCancel: () => void;
  /**
   * M09/F5 "template mode" (Super Admin template builder): when given, a valid draft is handed to this callback
   * (parsed by the same createWorkflowSchema) instead of being sent to /api/workflows; onSaved is not called.
   * Omitted (the default, every company screen): unchanged M02 behaviour.
   */
  onTemplateSave?: (definition: z.output<typeof createWorkflowSchema>) => void;
}) {
  const t = workflowText(locale);
  const uidCounter = useRef(0);
  const nextUid = () => {
    uidCounter.current += 1;
    return `u${uidCounter.current}`;
  };
  const [draft, setDraft] = useState<WorkflowDraft>(() =>
    workflow
      ? draftFromWorkflow(workflow, nextUid)
      : emptyDraft({
          first: { en: 'To check', fr: 'À vérifier' },
          last: { en: 'Validated', fr: 'Validé' },
          nextUid,
        })
  );
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const disabled = !canManage || saving;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const transitions = useMemo(() => orderedTransitions(draft), [draft]);
  const previewSteps = draft.steps.map((step) => ({ key: step.key, label: step.label, color: step.color, isInitial: step.isInitial, isFinal: step.isFinal }));
  const message = (raw: string) => resolveWorkflowMessage(locale, raw, t('invalidValue'));

  function update(next: WorkflowDraft) {
    setDraft(next);
  }

  function moveStep(fromIndex: number, toIndex: number) {
    if (toIndex < 0 || toIndex >= draft.steps.length) return;
    update({ ...draft, steps: arrayMove(draft.steps, fromIndex, toIndex) });
  }

  function handleDragEnd(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    const ids = draft.steps.map((step) => step.uid);
    moveStep(ids.indexOf(String(event.active.id)), ids.indexOf(String(event.over.id)));
  }

  function addStep() {
    if (draft.steps.length >= MAX_WORKFLOW_STEPS) return;
    const taken = new Set(draft.steps.map((step) => step.key));
    const step = newDraftStep({ uid: nextUid(), label: { en: workflowText('en')('newStep'), fr: workflowText('fr')('newStep') }, taken });
    update({ ...draft, steps: [...draft.steps, step] });
  }

  function updateTransition(target: DraftTransition, patch: Partial<DraftTransition>) {
    update({
      ...draft,
      transitions: draft.transitions.map((item) => (item.fromUid === target.fromUid && item.toUid === target.toUid ? { ...item, ...patch } : item)),
    });
  }

  function addAutomation() {
    const step = draft.steps.find((item) => !item.isInitial) ?? draft.steps[0];
    if (!step) return;
    update({
      ...draft,
      automations: [
        ...draft.automations,
        {
          uid: nextUid(),
          stepUid: step.uid,
          type: 'notify_roles',
          userIds: [],
          roles: [],
          taskTitle: { en: '', fr: '' },
          taskAssigneeId: null,
          taskDueInDays: '',
          isActive: true,
        },
      ],
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canManage) return;
    const payload = draftToPayload(draft);
    const parsed = createWorkflowSchema.safeParse({ entity, ...payload });
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.map(String).join('.') || 'form';
        if (!next[path]) next[path] = message(issue.message);
      }
      setErrors(next);
      toast.error(t('fixErrors'));
      return;
    }
    setErrors({});
    if (onTemplateSave) {
      onTemplateSave(parsed.data);
      return;
    }
    setSaving(true);
    try {
      const result = workflow
        ? await sendWorkflowRequest<{ item: WorkflowItem }>(`/api/workflows/${workflow._id}`, 'PATCH', payload)
        : await sendWorkflowRequest<{ item: WorkflowItem }>('/api/workflows', 'POST', { entity, ...payload });
      if (!result.ok || !result.data) {
        const next: Errors = {};
        for (const issue of result.issues) next[issue.field || 'form'] = message(issue.message);
        if (Object.keys(next).length === 0) next.form = resolveWorkflowMessage(locale, result.message, t('saveFailed'));
        setErrors(next);
        toast.error(resolveWorkflowMessage(locale, result.message, t('saveFailed')));
        return;
      }
      onSaved(result.data.item, workflow ? 'update' : 'create');
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  const allErrors = [...new Set(Object.values(errors))];

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col" noValidate data-testid="wf-builder">
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-4">
        <section className="grid gap-3 sm:grid-cols-2" aria-label={t('nameEn')}>
          <div className="space-y-1">
            <Label htmlFor="wf-name-en">{t('nameEn')}</Label>
            <Input
              id="wf-name-en"
              data-testid="wf-name-en"
              value={draft.name.en}
              maxLength={80}
              disabled={disabled}
              aria-invalid={errorsUnder(errors, 'name.en').length > 0 || undefined}
              onChange={(event) => update({ ...draft, name: { ...draft.name, en: event.target.value } })}
            />
            <FieldErrors messages={errorsUnder(errors, 'name.en')} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="wf-name-fr">{t('nameFr')}</Label>
            <Input
              id="wf-name-fr"
              data-testid="wf-name-fr"
              value={draft.name.fr}
              maxLength={80}
              disabled={disabled}
              aria-invalid={errorsUnder(errors, 'name.fr').length > 0 || undefined}
              onChange={(event) => update({ ...draft, name: { ...draft.name, fr: event.target.value } })}
            />
            <FieldErrors messages={errorsUnder(errors, 'name.fr')} />
          </div>
        </section>

        <section className="space-y-3" aria-labelledby="wf-steps-title">
          <div>
            <h3 id="wf-steps-title" className="text-sm font-semibold">
              {t('steps')}
            </h3>
            <p className="text-xs text-foreground/75">{t('stepsHelp')}</p>
          </div>
          <FieldErrors messages={errors.steps ? [errors.steps] : []} />
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            accessibility={sortableAccessibility(locale, (id) => {
              const step = draft.steps.find((item) => item.uid === String(id));
              return step ? step.label[locale] || step.label.en || step.key : String(id);
            })}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={draft.steps.map((step) => step.uid)} strategy={verticalListSortingStrategy}>
              <ol className="space-y-2">
                {draft.steps.map((step, index) => (
                  <StepRow
                    key={step.uid}
                    step={step}
                    index={index}
                    count={draft.steps.length}
                    locale={locale}
                    disabled={disabled}
                    errors={errorsUnder(errors, `steps.${index}`)}
                    onRename={(label) => update(renameStep(draft, step.uid, label))}
                    onKey={(key) => update(setStepKey(draft, step.uid, key))}
                    onColor={(color) => update({ ...draft, steps: draft.steps.map((item) => (item.uid === step.uid ? { ...item, color } : item)) })}
                    onInitial={() => update(setInitialStep(draft, step.uid))}
                    onFinal={(value) => update({ ...draft, steps: draft.steps.map((item) => (item.uid === step.uid ? { ...item, isFinal: value } : item)) })}
                    onRemove={() => update(removeStep(draft, step.uid))}
                    onMove={(delta) => moveStep(index, index + delta)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
          {canManage ? (
            <Button type="button" variant="outline" size="sm" onClick={addStep} disabled={disabled || draft.steps.length >= MAX_WORKFLOW_STEPS} data-testid="wf-add-step">
              <PlusIcon className="size-4" aria-hidden /> {t('addStep')}
            </Button>
          ) : null}
        </section>

        <section className="space-y-3" aria-labelledby="wf-transitions-title">
          <div>
            <h3 id="wf-transitions-title" className="text-sm font-semibold">
              {t('transitions')}
            </h3>
            <p className="text-xs text-muted-foreground">{t('transitionsHelp')}</p>
          </div>
          <TransitionMatrix draft={draft} locale={locale} disabled={disabled} onToggle={(fromUid, toUid) => update(toggleTransition(draft, fromUid, toUid))} />
          <FieldErrors messages={errorsUnder(errors, 'transitions')} />
          {transitions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noTransitions')}</p>
          ) : (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('transitionRules')}</h4>
              <ul className="space-y-2">
                {transitions.map((transition) => {
                  const from = draft.steps.find((step) => step.uid === transition.fromUid);
                  const to = draft.steps.find((step) => step.uid === transition.toUid);
                  if (!from || !to) return null;
                  const prefix = `wf-rule-${from.key}-${to.key}`;
                  return (
                    <li key={`${transition.fromUid}-${transition.toUid}`} className="space-y-2 rounded-xl border border-border/60 p-3" data-testid={prefix}>
                      <p className="text-sm font-medium">
                        {localizedName(from.label, locale) || from.key} → {localizedName(to.label, locale) || to.key}
                      </p>
                      <fieldset className="space-y-1.5">
                        <legend className="text-xs font-medium">{t('roles')}</legend>
                        <RoleChecks
                          idPrefix={prefix}
                          selected={transition.allowedRoles}
                          locale={locale}
                          disabled={disabled}
                          onChange={(allowedRoles) => updateTransition(transition, { allowedRoles })}
                        />
                        <p className="text-[11px] text-muted-foreground">{t('anyRole')}</p>
                      </fieldset>
                      <div className="flex items-center gap-2">
                        <Switch
                          id={`${prefix}-comment`}
                          data-testid={`${prefix}-comment`}
                          checked={transition.requireComment}
                          disabled={disabled}
                          onCheckedChange={(checked) => updateTransition(transition, { requireComment: checked })}
                        />
                        <Label htmlFor={`${prefix}-comment`} className="font-normal">
                          {t('requireComment')}
                        </Label>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        <section className="space-y-3" aria-labelledby="wf-automations-title">
          <div>
            <h3 id="wf-automations-title" className="text-sm font-semibold">
              {t('automations')}
            </h3>
            <p className="text-xs text-muted-foreground">{t('automationsHelp')}</p>
          </div>
          {draft.automations.length === 0 ? <p className="text-sm text-muted-foreground">{t('noAutomations')}</p> : null}
          <ul className="space-y-2">
            {draft.automations.map((automation, index) => (
              <AutomationCard
                key={automation.uid}
                automation={automation}
                index={index}
                steps={draft.steps}
                users={users}
                taskModuleAvailable={taskModuleAvailable}
                locale={locale}
                disabled={disabled}
                errors={errorsUnder(errors, `automations.${index}`)}
                onChange={(next) => update({ ...draft, automations: draft.automations.map((item) => (item.uid === automation.uid ? next : item)) })}
                onRemove={() => update({ ...draft, automations: draft.automations.filter((item) => item.uid !== automation.uid) })}
              />
            ))}
          </ul>
          {canManage ? (
            <Button type="button" variant="outline" size="sm" onClick={addAutomation} disabled={disabled || draft.steps.length === 0} data-testid="wf-add-automation">
              <PlusIcon className="size-4" aria-hidden /> {t('addAutomation')}
            </Button>
          ) : null}
        </section>

        <section className="space-y-2" aria-labelledby="wf-preview-title">
          <h3 id="wf-preview-title" className="text-sm font-semibold">
            {t('preview')}
          </h3>
          <WorkflowStepper steps={previewSteps} locale={locale} />
        </section>
      </div>

      <div className="space-y-2 border-t border-border/60 px-4 py-3">
        {allErrors.length > 0 ? (
          <div role="alert" className="max-h-24 overflow-y-auto rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="wf-errors">
            <p className="font-medium">{t('fixErrors')}</p>
            <ul className="list-disc pl-4">
              {allErrors.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            {t('cancel')}
          </Button>
          {canManage ? (
            <Button type="submit" disabled={saving} data-testid="wf-save">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {saving ? t('saving') : t('save')}
            </Button>
          ) : null}
        </div>
      </div>
    </form>
  );
}
