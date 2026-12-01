'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useDecisions, useDocuments, type DecisionItem } from '@/hooks/useDocuments';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';

type FormState = { title: string; decision: string; decidedAt: string; decidedBy: string; participants: string; relatedDocumentIds: string[] };

function initial(item: DecisionItem | null): FormState {
  return {
    title: item?.title ?? '',
    decision: item?.decision ?? '',
    decidedAt: (item?.decidedAt ? new Date(item.decidedAt) : new Date()).toISOString().slice(0, 10),
    decidedBy: item?.decidedBy ? String(item.decidedBy) : '',
    participants: (item?.participants ?? []).join(', '),
    relatedDocumentIds: (item?.relatedDocuments ?? []).map((doc) => doc._id),
  };
}

function DecisionForm({
  projectId,
  item,
  users,
  canViewDocuments,
  onClose,
  onSaved,
}: {
  projectId: string;
  item: DecisionItem | null;
  users: Array<{ _id: string; name: string }> | null;
  canViewDocuments: boolean;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projects.decisions.ui.${key}`);
  const [state, setState] = useState<FormState>(() => initial(item));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { documents } = useDocuments({ projectId, limit: 100 }, canViewDocuments);
  const projectDocuments = documents.filter((doc) => doc.source === 'document');
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setState((prev) => ({ ...prev, [key]: value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (!state.title.trim()) local.title = translate(locale, 'projects.decisions.validation.titleRequired');
    if (!state.decision.trim()) local.decision = translate(locale, 'projects.decisions.validation.decisionRequired');
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    setSaving(true);
    const body: Record<string, unknown> = {
      title: state.title.trim(),
      decision: state.decision.trim(),
      decidedAt: `${state.decidedAt}T12:00:00.000Z`,
      participants: state.participants.split(',').map((value) => value.trim()).filter(Boolean),
    };
    if (users) body.decidedBy = state.decidedBy || null;
    if (canViewDocuments) body.relatedDocumentIds = state.relatedDocumentIds;
    const result = await sendBusinessRequest(item ? `/api/projects/${projectId}/decisions/${item._id}` : `/api/projects/${projectId}/decisions`, item ? 'PATCH' : 'POST', body);
    setSaving(false);
    if (!result.ok) {
      const mapped: Record<string, string> = {};
      for (const [field, message] of Object.entries(apiFieldErrors(locale, result.errors))) mapped[field.split('.')[0]] = message;
      setErrors(mapped);
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(item ? t('saved') : t('created'));
    await onSaved();
    onClose();
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-destructive" role="alert">
        {errors[key]}
      </p>
    ) : null;

  return (
    <ResponsivePanel open onOpenChange={(open) => (!open ? onClose() : undefined)} title={item ? t('editTitle') : t('newTitle')} testId="decision-form">
      <form onSubmit={(event) => void submit(event)} className="space-y-4 pt-2" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="decision-title">{t('title')}</Label>
          <Input id="decision-title" value={state.title} maxLength={200} onChange={(event) => set('title', event.target.value)} aria-invalid={Boolean(errors.title)} data-testid="decision-title" />
          {fieldError('title')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="decision-text">{t('decision')}</Label>
          <Textarea id="decision-text" rows={4} maxLength={5000} value={state.decision} onChange={(event) => set('decision', event.target.value)} aria-invalid={Boolean(errors.decision)} data-testid="decision-text" />
          {fieldError('decision')}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="decision-date">{t('decidedAt')}</Label>
            <Input id="decision-date" type="date" value={state.decidedAt} onChange={(event) => set('decidedAt', event.target.value)} data-testid="decision-date" />
            {fieldError('decidedAt')}
          </div>
          {users ? (
            <div className="space-y-1.5">
              <Label htmlFor="decision-by">{t('decidedBy')}</Label>
              <select id="decision-by" className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9" value={state.decidedBy} onChange={(event) => set('decidedBy', event.target.value)}>
                <option value="">—</option>
                {users.map((user) => (
                  <option key={user._id} value={user._id}>
                    {user.name}
                  </option>
                ))}
              </select>
              {fieldError('decidedBy')}
            </div>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="decision-participants">{t('participants')}</Label>
          <Input id="decision-participants" value={state.participants} onChange={(event) => set('participants', event.target.value)} />
          {fieldError('participants')}
        </div>
        {canViewDocuments && projectDocuments.length > 0 ? (
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t('relatedDocuments')}</legend>
            {projectDocuments.map((doc) => (
              <label key={doc._id} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
                <Checkbox
                  checked={state.relatedDocumentIds.includes(doc._id)}
                  onCheckedChange={(next) =>
                    set('relatedDocumentIds', next ? [...state.relatedDocumentIds, doc._id] : state.relatedDocumentIds.filter((id) => id !== doc._id))
                  }
                />
                {doc.name}
              </label>
            ))}
            {fieldError('relatedDocumentIds')}
          </fieldset>
        ) : null}
        <div className="flex justify-end border-t pt-4">
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="decision-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('save')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}

/** M03/F5: project decision log: newest first, add, edit within 24 h (author), delete (author 24 h / administrator). */
export function ProjectDecisionsTab({
  projectId,
  canEdit,
  canViewDocuments,
  users,
}: {
  projectId: string;
  canEdit: boolean;
  canViewDocuments: boolean;
  users: Array<{ _id: string; name: string }> | null;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.decisions.ui.${key}`, vars);
  const { decisions, isLoading, error, mutate } = useDecisions(projectId);
  const [editing, setEditing] = useState<DecisionItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<DecisionItem | null>(null);

  async function remove() {
    if (!deleting) return;
    const result = await sendBusinessRequest(`/api/projects/${projectId}/decisions/${deleting._id}`, 'DELETE');
    setDeleting(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    await mutate();
  }

  return (
    <div className="space-y-3" data-testid="project-decisions">
      {canEdit ? (
        <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setEditing('new')} data-testid="decision-add">
          <PlusIcon className="size-4" aria-hidden />
          {t('add')}
        </Button>
      ) : null}
      {error ? <ErrorMessage message={error.message} /> : null}
      {isLoading && decisions.length === 0 ? <Skeleton className="h-32 w-full rounded-xl" /> : null}
      {!isLoading && decisions.length === 0 ? <EmptyState message={t('empty')} /> : null}
      <ol className="space-y-2">
        {decisions.map((item) => (
          <li key={item._id} className="rounded-xl border bg-card p-3" data-testid={`decision-row-${item._id}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{formatDay(locale, item.decidedAt)}</p>
                <h3 className="font-semibold break-words">{item.title}</h3>
              </div>
              <div className="flex gap-1">
                {item.editable && canEdit ? (
                  <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setEditing(item)} data-testid={`decision-edit-${item._id}`}>
                    <PencilIcon className="size-4" aria-hidden />
                    {t('edit')}
                  </Button>
                ) : null}
                {item.deletable && canEdit ? (
                  <Button type="button" variant="ghost" size="sm" className="min-h-11 text-destructive sm:min-h-8" onClick={() => setDeleting(item)} data-testid={`decision-delete-${item._id}`}>
                    <Trash2Icon className="size-4" aria-hidden />
                    {t('delete')}
                  </Button>
                ) : null}
              </div>
            </div>
            <p className="mt-1 text-sm whitespace-pre-line break-words">{item.decision}</p>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {item.decidedByName ? <span>{t('by', { name: item.decidedByName })}</span> : null}
              {item.createdByName && item.createdByName !== item.decidedByName ? <span>{t('recordedBy', { name: item.createdByName })}</span> : null}
              {item.participants.length > 0 ? <span>{item.participants.join(', ')}</span> : null}
              {item.editable ? <Badge variant="outline">{t('editableUntil')}</Badge> : null}
            </div>
            {item.relatedDocuments.length > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-1">
                {item.relatedDocuments.map((doc) => (
                  <li key={doc._id}>
                    <Badge variant="secondary">{doc.name}</Badge>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>

      {editing ? (
        <DecisionForm
          projectId={projectId}
          item={editing === 'new' ? null : editing}
          users={users}
          canViewDocuments={canViewDocuments}
          onClose={() => setEditing(null)}
          onSaved={() => mutate()}
        />
      ) : null}
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => (!open ? setDeleting(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="decision-delete-confirm">
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
