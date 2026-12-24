'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';

import { Loader2Icon, PlusIcon, Trash2Icon, UserRoundPlusIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { CustomFieldsSection } from '@/components/custom-fields/CustomFieldsSection';
import { useLocale } from '@/components/providers/locale-provider';
import { useTaskStatusLabel } from '@/components/tasks/TaskStatusBadge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { WorkflowStepControl } from '@/components/workflows/WorkflowStepControl';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useTask, useTaskAssignees } from '@/hooks/useTasks';
import { formatDateTime } from '@/lib/business-center/format';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import { translate } from '@/lib/i18n/messages';
import { canEditComment, TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from '@/lib/tasks/constants';

type Comment = { _id: string; authorId: string; body: string; createdAt: string; editedAt?: string | null; deletedAt?: string | null };
type Delegation = { fromUserId?: string | null; toUserId: string; byUserId?: string | null; at: string; note?: string | null };
type ChecklistItem = { label: string; done: boolean };

const RELATED_PATHS: Record<string, string> = { client: '/clients', supplier: '/suppliers', quote: '/quotes', invoice: '/invoices', project: '/projects', task: '/tasks?task=' };

type TaskHistoryEntry = { at: string; by: string | null; action: string; field: string | null; from: string | null; to: string | null };

function relatedHref(type: string, id: string): string | null {
  const base = RELATED_PATHS[type];
  if (!base) return null;
  return base.endsWith('=') ? `${base}${id}` : `${base}/${id}`;
}

function dayInput(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

/**
 * M03/F3: task detail in a Sheet (desktop) / Drawer (mobile): fields, status, delegation, checklist, comments
 * (author edits within 15 min), activity, workflow step and custom fields. Opened from /tasks?task=<id> (D19).
 */
export function TaskDetailPanel({
  taskId,
  userId,
  canEdit,
  canDelete,
  canManage,
  onClose,
  onChanged,
}: {
  taskId: string;
  userId: string | undefined;
  canEdit: boolean;
  canDelete: boolean;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const { locale } = useLocale();
  const statusText = useTaskStatusLabel();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tasks.ui.detail.${key}`, vars);
  /** One recorded change in words: "Status: To do → Done", "Checklist: 2/3", "Due date changed". */
  function historyText(entry: TaskHistoryEntry): string {
    const field = entry.field ?? '';
    const known = ['status', 'title', 'priority', 'dueDate', 'startDate', 'assigneeId', 'projectId', 'checklist', 'description', 'customFields', 'workflowStep'];
    const label = known.includes(field) ? t(`historyFields.${field}`) : field || t('historyFields.other');
    if (field === 'status') return `${label} : ${entry.from ? statusText(entry.from as TaskStatus) : '—'} → ${entry.to ? statusText(entry.to as TaskStatus) : '—'}`;
    if (field === 'priority') return `${label} : ${entry.from ? translate(locale, `tasks.priorities.${entry.from}`) : '—'} → ${entry.to ? translate(locale, `tasks.priorities.${entry.to}`) : '—'}`;
    if (field === 'checklist') return `${label} : ${entry.to ?? '0/0'}`;
    if (field === 'dueDate' || field === 'startDate') return `${label} : ${entry.to ? formatDateTime(locale, entry.to) : '—'}`;
    if (field === 'title') return `${label} : ${entry.to ?? '—'}`;
    return t('historyChanged', { field: label });
  }
  const { task, isLoading, error, mutate } = useTask(taskId);
  const assignees = useTaskAssignees(canEdit);
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [delegateTo, setDelegateTo] = useState('');
  const [delegateNote, setDelegateNote] = useState('');
  const [newItem, setNewItem] = useState('');
  const [comment, setComment] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Garage report 18 Dec 2026 (RG7): finishing a task with unchecked checklist items asks first.
  const [confirmDoneOpen, setConfirmDoneOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // allSettled: SWR's mutate() rejects when the revalidation fails (e.g. 404 once the task is delegated away).
  const refresh = async () => {
    await Promise.allSettled([mutate(), onChanged()]);
  };

  const users = (task?.users ?? {}) as Record<string, string>;
  const nameOf = (id: string | null | undefined) => (id ? users[id] ?? assignees?.find((person) => person._id === id)?.name ?? t('someone') : t('someone'));

  // Editable copy of the task, created on first edit (the server copy stays the source of truth).
  const form = draft ?? {
    title: task?.title ?? '',
    description: task?.description ?? '',
    priority: task?.priority ?? 'normal',
    dueDate: dayInput(task?.dueDate),
    startDate: dayInput(task?.startDate),
    assigneeId: task?.assigneeId ? String(task.assigneeId) : '',
    customFields: (task?.customFields as CustomFieldValues | undefined) ?? {},
  };
  const setField = (key: string, value: unknown) => setDraft({ ...form, [key]: value });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task || !draft) return;
    setSaving(true);
    const body: Record<string, unknown> = {
      title: String(form.title).trim(),
      description: form.description,
      priority: form.priority,
      dueDate: form.dueDate || null,
      startDate: form.startDate || null,
      customFields: form.customFields,
    };
    if (String(form.assigneeId) !== (task.assigneeId ? String(task.assigneeId) : '')) body.assigneeId = form.assigneeId || null;
    const result = await sendBusinessRequest(`/api/tasks/${task._id}`, 'PATCH', body);
    setSaving(false);
    if (!result.ok) {
      const fieldErrors = apiFieldErrors(locale, result.errors);
      setErrors(Object.fromEntries(Object.entries(fieldErrors).map(([field, message]) => [field.split('.').pop() ?? field, message])));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setErrors({});
    setDraft(null);
    toast.success(t('saved'));
    await refresh();
  }

  async function run(url: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown, success: string) {
    setBusy(true);
    const result = await sendBusinessRequest(url, method, body);
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    if (success) toast.success(success);
    await refresh();
    return true;
  }

  async function saveChecklist(next: ChecklistItem[]) {
    if (!task) return;
    await run(`/api/tasks/${task._id}`, 'PATCH', { checklist: next }, '');
  }

  if (!task) {
    return (
      <ResponsivePanel open onOpenChange={(open) => !open && onClose()} title={t('title')} testId="task-detail">
        {isLoading ? <Skeleton className="h-64 w-full" /> : <p className="text-sm text-destructive">{apiMessageText(locale, error?.message, 'tasks.notFound')}</p>}
      </ResponsivePanel>
    );
  }

  const checklist = ((task.checklist ?? []) as ChecklistItem[]).map((item) => ({ label: item.label, done: item.done }));
  const comments = (task.comments ?? []) as Comment[];
  const delegation = (task.delegation ?? []) as Delegation[];
  const isAssignee = Boolean(userId && task.assigneeId && String(task.assigneeId) === userId);
  const canDelegate = canEdit && (isAssignee || canManage) && (task.status as TaskStatus) !== 'done' && (task.status as TaskStatus) !== 'cancelled';
  const related = task.related as { type: string; _id: string; label: string } | null | undefined;
  const relatedLink = related ? relatedHref(related.type, related._id) : null;
  const now = new Date();

  return (
    <ResponsivePanel open onOpenChange={(open) => !open && onClose()} title={task.title} description={t('title')} testId="task-detail" className="sm:max-w-2xl data-[side=right]:sm:max-w-2xl">
      <div className="space-y-6 pt-2">
        <div className="flex flex-wrap items-end gap-3" data-guard-ignore>
          <div className="space-y-1">
            <Label htmlFor="task-status-select" className="text-xs">{t('status')}</Label>
            <select
              id="task-status-select"
              data-testid="task-status-select"
              className="h-10 rounded-md border bg-background px-2 text-sm"
              value={task.status}
              disabled={!canEdit || busy}
              onChange={(event) => {
                const to = event.target.value as TaskStatus;
                if (to === 'done' && checklist.some((item) => !item.done)) {
                  setConfirmDoneOpen(true);
                  return;
                }
                void run(`/api/tasks/${task._id}/status`, 'POST', { to }, t('statusChanged', { status: statusText(to) }));
              }}
            >
              {TASK_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusText(status)}
                </option>
              ))}
            </select>
          </div>
          {canDelegate ? (
            <Button type="button" variant="outline" className="h-10" onClick={() => setDelegateOpen(true)} data-testid="task-delegate">
              <UserRoundPlusIcon className="size-4" aria-hidden />
              {t('delegate')}
            </Button>
          ) : null}
          <WorkflowStepControl entity="task" recordId={task._id} workflowStep={task.workflowStep as string | null | undefined} locale={locale} onChanged={refresh} />
        </div>

        <form onSubmit={(event) => void save(event)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="task-form-title">{t('titleLabel')}</Label>
            <Input id="task-form-title" value={String(form.title)} maxLength={200} disabled={!canEdit} onChange={(event) => setField('title', event.target.value)} aria-invalid={Boolean(errors.title)} />
            {errors.title ? <p className="text-xs text-destructive">{errors.title}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="task-form-description">{t('description')}</Label>
            <Textarea id="task-form-description" rows={3} maxLength={5000} value={String(form.description ?? '')} disabled={!canEdit} onChange={(event) => setField('description', event.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-form-priority">{t('priority')}</Label>
              <select id="task-form-priority" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={String(form.priority)} disabled={!canEdit} onChange={(event) => setField('priority', event.target.value as TaskPriority)}>
                {TASK_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {translate(locale, `tasks.priorities.${priority}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-form-assignee">{t('assignee')}</Label>
              <select id="task-form-assignee" data-testid="task-form-assignee" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={String(form.assigneeId)} disabled={!canEdit || !assignees} onChange={(event) => setField('assigneeId', event.target.value)}>
                <option value="">{translate(locale, 'tasks.ui.unassigned')}</option>
                {(assignees ?? (task.assignee ? [task.assignee] : [])).map((person) => (
                  <option key={person._id} value={person._id}>
                    {person.name}
                  </option>
                ))}
              </select>
              {errors.assigneeId ? <p className="text-xs text-destructive">{errors.assigneeId}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-form-start">{t('startDate')}</Label>
              <Input id="task-form-start" type="date" value={String(form.startDate)} disabled={!canEdit} onChange={(event) => setField('startDate', event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-form-due">{t('dueDate')}</Label>
              <Input id="task-form-due" data-testid="task-form-due" type="date" value={String(form.dueDate)} min={String(form.startDate) || undefined} disabled={!canEdit} onChange={(event) => setField('dueDate', event.target.value)} aria-invalid={Boolean(errors.dueDate)} />
              {errors.dueDate ? <p className="text-xs text-destructive">{errors.dueDate}</p> : null}
            </div>
          </div>
          {task.project || relatedLink ? (
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              {task.project ? (
                <div>
                  <dt className="text-xs text-muted-foreground">{t('project')}</dt>
                  <dd>
                    <Link href={`/projects/${task.project._id}`} className="font-medium hover:text-primary">
                      {task.project.number} · {task.project.name}
                    </Link>
                  </dd>
                </div>
              ) : null}
              {related && relatedLink ? (
                <div>
                  <dt className="text-xs text-muted-foreground">{t('related')}</dt>
                  <dd>
                    <Link href={relatedLink} className="font-medium hover:text-primary">
                      {related.label}
                    </Link>
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          <CustomFieldsSection entity="task" value={form.customFields as CustomFieldValues} onChange={(next) => setField('customFields', next)} disabled={!canEdit} />
          {canEdit && draft ? (
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => { setDraft(null); setErrors({}); }}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={saving} data-testid="task-save">
                {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {saving ? t('saving') : t('save')}
              </Button>
            </div>
          ) : null}
        </form>

        <section className="space-y-2" aria-labelledby="task-checklist-title">
          <h3 id="task-checklist-title" className="text-sm font-semibold">
            {t('checklist')}
          </h3>
          {checklist.length > 0 ? (
            <ul className="space-y-1">
              {checklist.map((item, index) => (
                <li key={`${item.label}-${index}`} className="flex min-h-9 items-center gap-2 text-sm">
                  <Checkbox
                    checked={item.done}
                    disabled={!canEdit || busy}
                    aria-label={item.label}
                    onCheckedChange={(next) => void saveChecklist(checklist.map((entry, i) => (i === index ? { ...entry, done: next === true } : entry)))}
                  />
                  <span className={item.done ? 'text-muted-foreground line-through' : ''}>{item.label}</span>
                  {canEdit ? (
                    <Button type="button" variant="ghost" size="icon" className="ml-auto size-8" aria-label={t('checklistRemove', { label: item.label })} onClick={() => void saveChecklist(checklist.filter((_, i) => i !== index))}>
                      <XIcon className="size-3.5" aria-hidden />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {canEdit ? (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const label = newItem.trim();
                if (!label) return;
                setNewItem('');
                void saveChecklist([...checklist, { label, done: false }]);
              }}
            >
              <Input value={newItem} maxLength={200} onChange={(event) => setNewItem(event.target.value)} placeholder={t('checklistNew')} aria-label={t('checklistNew')} />
              <Button type="submit" variant="outline" disabled={busy || !newItem.trim()}>
                <PlusIcon className="size-4" aria-hidden />
                <span className="sr-only sm:not-sr-only">{t('checklistAdd')}</span>
              </Button>
            </form>
          ) : null}
        </section>

        <section className="space-y-2" aria-labelledby="task-comments-title">
          <h3 id="task-comments-title" className="text-sm font-semibold">
            {t('comments')}
          </h3>
          {comments.length === 0 ? <p className="text-sm text-muted-foreground">{t('noComments')}</p> : null}
          <ol className="space-y-2" data-testid="task-comments">
            {comments.map((entry) => {
              const editable = canEdit && userId && canEditComment({ authorId: String(entry.authorId), userId, createdAt: new Date(entry.createdAt), deletedAt: entry.deletedAt ? new Date(entry.deletedAt) : null, now }).ok;
              const deletable = canEdit && !entry.deletedAt && (String(entry.authorId) === userId || canManage);
              return (
                <li key={entry._id} className="rounded-lg border bg-muted/30 p-2.5 text-sm" data-testid={`task-comment-${entry._id}`}>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{nameOf(String(entry.authorId))}</span> · {formatDateTime(locale, entry.createdAt)}
                    {entry.editedAt && !entry.deletedAt ? ` · ${t('commentEdited')}` : ''}
                  </p>
                  {editing?.id === entry._id ? (
                    <form
                      className="mt-1 space-y-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void run(`/api/tasks/${task._id}/comments/${entry._id}`, 'PATCH', { body: editing.body }, '').then((ok) => ok && setEditing(null));
                      }}
                    >
                      <Textarea rows={2} maxLength={4000} value={editing.body} onChange={(event) => setEditing({ id: entry._id, body: event.target.value })} aria-label={t('commentLabel')} />
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                          {t('commentCancel')}
                        </Button>
                        <Button type="submit" size="sm" disabled={busy || !editing.body.trim()} data-testid="task-comment-edit-save">
                          {t('commentSave')}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <p className={entry.deletedAt ? 'mt-1 italic text-muted-foreground' : 'mt-1 whitespace-pre-wrap'}>{entry.deletedAt ? t('commentRemoved') : entry.body}</p>
                  )}
                  {(editable || deletable) && editing?.id !== entry._id ? (
                    <div className="mt-1 flex gap-1">
                      {editable ? (
                        <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setEditing({ id: entry._id, body: entry.body })}>
                          {t('commentEdit')}
                        </Button>
                      ) : null}
                      {deletable ? (
                        <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs text-destructive" onClick={() => void run(`/api/tasks/${task._id}/comments/${entry._id}`, 'DELETE', undefined, t('commentDeleted'))}>
                          {t('commentDelete')}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {canEdit ? (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                const body = comment.trim();
                if (!body) return;
                void run(`/api/tasks/${task._id}/comments`, 'POST', { body }, '').then((ok) => ok && setComment(''));
              }}
            >
              <Label htmlFor="task-comment-input" className="sr-only">
                {t('commentLabel')}
              </Label>
              <Textarea id="task-comment-input" data-testid="task-comment-input" rows={2} maxLength={4000} value={comment} placeholder={t('commentPlaceholder')} onChange={(event) => setComment(event.target.value)} />
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={busy || !comment.trim()} data-testid="task-comment-submit">
                  {t('commentSubmit')}
                </Button>
              </div>
            </form>
          ) : null}
        </section>

        <section className="space-y-1.5" aria-labelledby="task-activity-title">
          <h3 id="task-activity-title" className="text-sm font-semibold">
            {t('activity')}
          </h3>
          <ul className="space-y-1 text-xs text-muted-foreground" data-testid="task-activity">
            <li>{task.source === 'workflow' ? t('activityWorkflow') : t('activityCreated', { name: task.creator?.name ?? t('someone'), date: formatDateTime(locale, task.createdAt as string) })}</li>
            {delegation.map((entry, index) => (
              <li key={`${entry.at}-${index}`}>
                {t('activityDelegated', { from: entry.fromUserId ? nameOf(String(entry.fromUserId)) : translate(locale, 'tasks.ui.unassigned'), to: nameOf(String(entry.toUserId)), by: nameOf(entry.byUserId ? String(entry.byUserId) : null), date: formatDateTime(locale, entry.at) })}
                {entry.note ? ` — “${entry.note}”` : ''}
              </li>
            ))}
            {task.completedAt ? <li>{t('activityCompleted', { date: formatDateTime(locale, task.completedAt as string) })}</li> : null}
            {/* Garage report 18 Dec 2026 (RG7): every recorded change, newest first. */}
            {((task.history ?? []) as TaskHistoryEntry[]).map((entry, index) => (
              <li key={`${entry.at}-${index}`} data-testid="task-activity-change">
                {historyText(entry)} · {entry.by ?? t('someone')} · {formatDateTime(locale, entry.at)}
              </li>
            ))}
          </ul>
        </section>

        {canDelete ? (
          <div className="border-t pt-4">
            <Button type="button" variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)} data-testid="task-delete">
              <Trash2Icon className="size-4" aria-hidden />
              {t('delete')}
            </Button>
          </div>
        ) : null}
      </div>

      <Dialog open={delegateOpen} onOpenChange={setDelegateOpen}>
        <DialogContent data-testid="task-delegate-dialog">
          <DialogHeader>
            <DialogTitle>{t('delegateTitle')}</DialogTitle>
            <DialogDescription>{t('delegateDescription')}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!delegateTo) return;
              const name = nameOf(delegateTo);
              void run(`/api/tasks/${task._id}/delegate`, 'POST', { toUserId: delegateTo, note: delegateNote.trim() || undefined }, t('delegated', { name })).then(async (ok) => {
                if (!ok) return;
                setDelegateOpen(false);
                setDelegateTo('');
                setDelegateNote('');
                // Once delegated, the task may no longer be visible to the caller (D16): close instead of showing stale data.
                const check = await fetch(`/api/tasks/${task._id}`, { cache: 'no-store' }).catch(() => null);
                if (check?.status === 404) onClose();
              });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="task-delegate-user">{t('delegateUser')}</Label>
              <select id="task-delegate-user" data-testid="task-delegate-user" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={delegateTo} onChange={(event) => setDelegateTo(event.target.value)}>
                <option value="">{t('delegateChoose')}</option>
                {(assignees ?? [])
                  .filter((person) => person._id !== String(task.assigneeId ?? ''))
                  .map((person) => (
                    <option key={person._id} value={person._id}>
                      {person.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-delegate-note">{t('delegateNote')}</Label>
              <Textarea id="task-delegate-note" rows={2} maxLength={500} value={delegateNote} onChange={(event) => setDelegateNote(event.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDelegateOpen(false)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy || !delegateTo} data-testid="task-delegate-submit">
                {t('delegate')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDoneOpen} onOpenChange={setConfirmDoneOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('doneWithOpenChecklistTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('doneWithOpenChecklistDescription', { open: checklist.filter((item) => !item.done).length, total: checklist.length })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="task-done-confirm"
              onClick={() => {
                void run(`/api/tasks/${task._id}/status`, 'POST', { to: 'done' }, t('statusChanged', { status: statusText('done') }));
              }}
            >
              {t('doneWithOpenChecklistConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="task-delete-confirm"
              onClick={() => {
                void run(`/api/tasks/${task._id}`, 'DELETE', undefined, t('deleted')).then((ok) => ok && onClose());
              }}
            >
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ResponsivePanel>
  );
}
