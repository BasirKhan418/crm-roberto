'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { AlertTriangleIcon, CheckCircle2Icon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { businessToday } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import type { BoardBlock, BoardResult } from '@/lib/planning/board';
import type { PlanningConflict } from '@/lib/planning/conflicts';

export type BookingDraft = { day: string; userId?: string | null; resourceId?: string | null; projectId?: string | null; teamId?: string | null };
/** Edit: the reference ("assignment:<id>", "booking:<id>" or "batch:<id>") and the block that was opened. */
export type BookingEdit = { ref: string; block: BoardBlock };

type State = {
  projectId: string;
  userIds: string[];
  teamId: string;
  resourceIds: string[];
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  intervention: string;
  instructions: string;
  reassignTo: string;
};

const selectClass = 'h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9';

function formatConflict(conflict: PlanningConflict, locale: 'en' | 'fr') {
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Luxembourg' }).format(new Date(iso));
  return `${conflict.resourceName} — ${conflict.label || translate(locale, `planner.conflictSources.${conflict.source}`)} (${fmt(conflict.start)} → ${fmt(conflict.end)})`;
}

/**
 * Universal Planning spec §4.4 / P04 / P05: book several employees, a team and equipment in one go, or edit / move /
 * reassign a booking. The same conflict check as the server runs while typing; the server refuses (409) anyway.
 */
export function BookingDialog({
  open,
  onOpenChange,
  board,
  draft,
  edit,
  dayStart,
  dayEnd,
  locale,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: BoardResult;
  draft: BookingDraft | null;
  edit: BookingEdit | null;
  dayStart: string;
  dayEnd: string;
  locale: 'en' | 'fr';
  onSaved: () => Promise<unknown> | void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `planner.dialog.${key}`, vars);
  const isEdit = Boolean(edit);
  const [state, setState] = useState<State>(() => {
    if (edit) {
      const block = edit.block;
      return {
        projectId: block.projectId ?? '',
        userIds: block.userIds,
        teamId: block.teamId ?? '',
        resourceIds: block.resourceIds,
        startDate: block.spanStart ?? block.day,
        endDate: block.spanEnd ?? block.day,
        startTime: block.start === '00:00' ? dayStart : block.start,
        endTime: block.end === '24:00' ? dayEnd : block.end,
        intervention: block.task,
        instructions: '',
        reassignTo: block.userIds[0] ?? '',
      };
    }
    return {
      projectId: draft?.projectId ?? '',
      userIds: draft?.userId ? [draft.userId] : [],
      teamId: draft?.teamId ?? '',
      resourceIds: draft?.resourceId ? [draft.resourceId] : [],
      startDate: draft?.day ?? businessToday(),
      endDate: draft?.day ?? businessToday(),
      startTime: dayStart,
      endTime: dayEnd,
      intervention: '',
      instructions: '',
      reassignTo: '',
    };
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [conflicts, setConflicts] = useState<PlanningConflict[] | null>(null);
  const set = <K extends keyof State>(key: K, value: State[K]) => setState((prev) => ({ ...prev, [key]: value }));
  const toggle = (key: 'userIds' | 'resourceIds', id: string, on: boolean) => setState((prev) => ({ ...prev, [key]: on ? [...prev[key], id] : prev[key].filter((value) => value !== id) }));

  const editsOnePerson = edit?.ref.startsWith('assignment:') ?? false;
  const people = useMemo(() => {
    if (!isEdit) return state.userIds;
    if (editsOnePerson) return state.reassignTo ? [state.reassignTo] : edit!.block.userIds;
    return edit!.block.userIds;
  }, [edit, editsOnePerson, isEdit, state.reassignTo, state.userIds]);

  const nothingToCheck = people.length === 0 && state.resourceIds.length === 0 && !state.teamId;
  // Live availability check (debounced): what the save would refuse.
  useEffect(() => {
    if (!open || !state.startDate || !state.endDate || nothingToCheck) return;
    const timer = window.setTimeout(async () => {
      setChecking(true);
      const exclude = edit
        ? edit.ref.startsWith('batch:')
          ? { batchId: edit.ref.slice(6) }
          : edit.ref.startsWith('assignment:')
            ? { assignmentIds: [edit.block.recordId] }
            : { eventIds: [edit.block.recordId] }
        : undefined;
      const result = await sendBusinessRequest<{ conflicts: PlanningConflict[] }>('/api/planning/conflicts', 'POST', {
        userIds: people,
        teamId: isEdit ? null : state.teamId || null,
        resourceIds: state.resourceIds,
        startDate: state.startDate,
        endDate: state.endDate < state.startDate ? state.startDate : state.endDate,
        startTime: state.startTime || null,
        endTime: state.endTime || null,
        exclude,
      });
      setChecking(false);
      setConflicts(result.ok ? result.data.conflicts : null);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [open, nothingToCheck, people, state.resourceIds, state.teamId, state.startDate, state.endDate, state.startTime, state.endTime, edit, isEdit]);

  const shownConflicts = nothingToCheck ? null : conflicts;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (!isEdit && (state.userIds.length > 0 || state.teamId) && !state.projectId) local.projectId = translate(locale, 'planner.validation.projectRequired');
    if (!isEdit && state.userIds.length === 0 && !state.teamId && state.resourceIds.length === 0) local.userIds = translate(locale, 'planner.validation.nothingBooked');
    if (state.endDate < state.startDate) local.endDate = translate(locale, 'planner.validation.endBeforeStart');
    if (state.startTime && state.endTime && state.endTime <= state.startTime) local.endTime = translate(locale, 'planner.validation.endBeforeStart');
    setErrors(local);
    if (Object.keys(local).length) return;
    setSaving(true);
    const common = { startDate: state.startDate, endDate: state.endDate, startTime: state.startTime || null, endTime: state.endTime || null, intervention: state.intervention };
    const result = isEdit
      ? await sendBusinessRequest<{ conflicts?: PlanningConflict[] }>(`/api/planning/bookings/${encodeURIComponent(edit!.ref)}`, 'PATCH', {
          ...common,
          ...(state.instructions ? { instructions: state.instructions } : {}),
          ...(!editsOnePerson ? { resourceIds: state.resourceIds } : {}),
          ...(editsOnePerson && state.reassignTo && state.reassignTo !== edit!.block.userIds[0] ? { reassign: { fromUserId: edit!.block.userIds[0], toUserId: state.reassignTo } } : {}),
        })
      : await sendBusinessRequest<{ conflicts?: PlanningConflict[] }>('/api/planning/bookings', 'POST', {
          ...common,
          projectId: state.projectId || null,
          userIds: state.userIds,
          teamId: state.teamId || null,
          resourceIds: state.resourceIds,
          instructions: state.instructions,
        });
    setSaving(false);
    if (!result.ok) {
      const refused = (result.payload as { conflicts?: PlanningConflict[] } | undefined)?.conflicts;
      if (refused?.length) setConflicts(refused);
      setErrors(Object.fromEntries(Object.entries(apiFieldErrors(locale, result.errors)).map(([field, message]) => [field.split('.')[0], message])));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(isEdit ? t('saved') : t('created'));
    await onSaved();
    onOpenChange(false);
  }

  const fieldError = (key: string) => (errors[key] ? <p className="text-xs text-destructive" role="alert">{errors[key]}</p> : null);
  const projectLabel = (id: string) => {
    const row = board.assignableProjects.find((project) => project.id === id) ?? board.projects.find((project) => project.id === id);
    return row ? `${row.number} · ${row.name}` : id;
  };

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={isEdit ? t('editTitle') : t('newTitle')} testId="booking-dialog">
      <form onSubmit={(event) => void submit(event)} className="space-y-4 pt-2" noValidate>
        <fieldset disabled={saving} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="booking-project">{t('project')}</Label>
            {isEdit ? (
              <p className="text-sm font-medium">{state.projectId ? projectLabel(state.projectId) : '—'}</p>
            ) : (
              <select id="booking-project" className={selectClass} value={state.projectId} onChange={(event) => set('projectId', event.target.value)} data-testid="booking-project">
                <option value="">{t('chooseProject')}</option>
                {board.assignableProjects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.number} · {project.name}
                  </option>
                ))}
              </select>
            )}
            {fieldError('projectId')}
          </div>

          {isEdit ? (
            editsOnePerson ? (
              <div className="space-y-1.5">
                <Label htmlFor="booking-reassign">{t('people')}</Label>
                <select id="booking-reassign" className={selectClass} value={state.reassignTo} onChange={(event) => set('reassignTo', event.target.value)} data-testid="booking-reassign">
                  {board.people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('people')}: {edit!.block.userIds.map((id) => board.people.find((person) => person.id === id)?.name ?? '').join(', ') || '—'}
              </p>
            )
          ) : (
            <>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('people')}</legend>
                <div className="grid max-h-44 gap-1 overflow-y-auto rounded-md border p-1 sm:grid-cols-2">
                  {board.people.map((person) => (
                    <label key={person.id} className="flex min-h-11 items-center gap-2 rounded px-1 text-sm hover:bg-muted/50 sm:min-h-8">
                      <Checkbox checked={state.userIds.includes(person.id)} onCheckedChange={(next) => toggle('userIds', person.id, next === true)} data-testid={`booking-person-${person.id}`} />
                      <span className="truncate">{person.name}</span>
                    </label>
                  ))}
                </div>
                {fieldError('userIds')}
              </fieldset>
              {board.teams.length ? (
                <div className="space-y-1.5">
                  <Label htmlFor="booking-team">{t('team')}</Label>
                  <select id="booking-team" className={selectClass} value={state.teamId} onChange={(event) => set('teamId', event.target.value)} data-testid="booking-team">
                    <option value="">{t('noTeam')}</option>
                    {board.teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name} ({team.memberIds.length})
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">{t('teamHint')}</p>
                </div>
              ) : null}
            </>
          )}

          {!editsOnePerson ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('resources')}</legend>
              {board.resources.length ? (
                <div className="grid max-h-36 gap-1 overflow-y-auto rounded-md border p-1 sm:grid-cols-2">
                  {board.resources.map((resource) => (
                    <label key={resource.id} className="flex min-h-11 items-center gap-2 rounded px-1 text-sm hover:bg-muted/50 sm:min-h-8">
                      <Checkbox checked={state.resourceIds.includes(resource.id)} onCheckedChange={(next) => toggle('resourceIds', resource.id, next === true)} data-testid={`booking-resource-${resource.id}`} />
                      <span className="truncate">
                        {resource.name}
                        {resource.reference ? <small className="text-muted-foreground"> · {resource.reference}</small> : null}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t('noResources')}</p>
              )}
            </fieldset>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="booking-start-date">{t('startDate')}</Label>
              <Input
                id="booking-start-date"
                type="date"
                value={state.startDate}
                onChange={(event) => setState((prev) => ({ ...prev, startDate: event.target.value, endDate: prev.endDate < event.target.value ? event.target.value : prev.endDate }))}
                data-testid="booking-start-date"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="booking-end-date">{t('endDate')}</Label>
              <Input id="booking-end-date" type="date" min={state.startDate} value={state.endDate} onChange={(event) => set('endDate', event.target.value)} data-testid="booking-end-date" />
              {fieldError('endDate')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="booking-start-time">{t('startTime')}</Label>
              <Input id="booking-start-time" type="time" step={900} value={state.startTime} onChange={(event) => set('startTime', event.target.value)} data-testid="booking-start-time" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="booking-end-time">{t('endTime')}</Label>
              <Input id="booking-end-time" type="time" step={900} value={state.endTime} onChange={(event) => set('endTime', event.target.value)} data-testid="booking-end-time" />
              {fieldError('endTime')}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="booking-intervention">{t('intervention')}</Label>
            <Input id="booking-intervention" value={state.intervention} maxLength={120} placeholder={t('interventionPlaceholder')} onChange={(event) => set('intervention', event.target.value)} data-testid="booking-intervention" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="booking-instructions">{t('instructions')}</Label>
            <Textarea id="booking-instructions" rows={2} maxLength={4000} value={state.instructions} onChange={(event) => set('instructions', event.target.value)} />
          </div>
        </fieldset>

        <div aria-live="polite" className="min-h-6" data-testid="booking-availability">
          {checking ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              {t('checking')}
            </p>
          ) : shownConflicts && shownConflicts.length ? (
            <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100" role="alert" data-testid="booking-conflicts">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangleIcon className="size-4" aria-hidden />
                {t('conflictsTitle')}
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                {shownConflicts.map((conflict, index) => (
                  <li key={`${conflict.sourceId}-${conflict.resourceId}-${index}`}>{formatConflict(conflict, locale)}</li>
                ))}
              </ul>
            </div>
          ) : shownConflicts ? (
            <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2Icon className="size-3.5" aria-hidden />
              {t('free')}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving || Boolean(shownConflicts?.length)} data-testid="booking-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {isEdit ? t('save') : t('create')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
