'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { HardHatIcon, Loader2Icon, PhoneIcon, UserIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { FleetCurrentAssignment } from '@/hooks/useCompanyFleet';
import { useProjects } from '@/hooks/useProjects';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type HistoryRow = {
  _id: string;
  target: 'user' | 'project';
  user: { _id: string; name: string; phone: string | null } | null;
  project: { _id: string; label: string; address: string | null } | null;
  from: string;
  to: string | null;
  note: string | null;
  createdByName: string | null;
};

async function getJson<R>(url: string): Promise<R> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as R;
}

const selectClass = 'h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9';
const dateText = (locale: 'en' | 'fr', iso: string) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Luxembourg' }).format(new Date(iso));

/** The current assignment in one line: « Jean Dupont · 621 000 111 » or « Chantier PRJ-… ». */
export function FleetAssignmentLine({ assignment, locale, className }: { assignment: FleetCurrentAssignment | null; locale: 'en' | 'fr'; className?: string }) {
  if (!assignment) return <span className={cn('text-muted-foreground', className)}>{translate(locale, 'fleetAssignment.none')}</span>;
  if (assignment.target === 'project') {
    return (
      <span className={cn('inline-flex items-center gap-1', className)}>
        <HardHatIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {translate(locale, 'fleetAssignment.toProject', { project: assignment.project?.label ?? '—' })}
      </span>
    );
  }
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-2 gap-y-0.5', className)}>
      <span className="inline-flex items-center gap-1">
        <UserIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {assignment.user?.name ?? '—'}
      </span>
      {assignment.user?.phone ? (
        <a href={`tel:${assignment.user.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1 text-primary hover:underline" data-testid="fleet-assignment-phone">
          <PhoneIcon className="size-3.5" aria-hidden />
          {assignment.user.phone}
        </a>
      ) : null}
    </span>
  );
}

/**
 * Client spec 21 Dec 2026 §3.6: « Affectation au choix : à un salarié (responsable d'équipe, son téléphone affiché)
 * ou à un chantier. Historique des affectations. »
 */
export function FleetAssignmentSection({
  resourceId,
  current,
  people,
  canManage,
  locale,
  onChanged,
}: {
  resourceId: string;
  current: FleetCurrentAssignment | null;
  people: Array<{ id: string; name: string }>;
  canManage: boolean;
  locale: 'en' | 'fr';
  onChanged: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `fleetAssignment.${key}`, vars);
  const { data, mutate } = useSWR<{ items: HistoryRow[] }>(`/api/fleet/${resourceId}/assignments`, getJson, { revalidateOnFocus: false });
  const { projects } = useProjects({ limit: 100, sortBy: 'number', sortOrder: 'desc', status: 'planned,in_progress' }, canManage);
  const [target, setTarget] = useState<'user' | 'project'>('user');
  const [userId, setUserId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(next: 'user' | 'project' | 'none') {
    setError('');
    if (next === 'user' && !userId) return setError(t('validation.userRequired'));
    if (next === 'project' && !projectId) return setError(t('validation.projectRequired'));
    setBusy(true);
    const body = next === 'none' ? { target: 'none' } : next === 'user' ? { target: 'user', userId, note: note || null } : { target: 'project', projectId, note: note || null };
    const result = await sendBusinessRequest(`/api/fleet/${resourceId}/assignments`, 'POST', body);
    setBusy(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setError(fields.userId || fields.projectId || apiMessageText(locale, result.message));
      return;
    }
    toast.success(next === 'none' ? t('ended') : t('assigned'));
    setNote('');
    await mutate();
    onChanged();
  }

  return (
    <section className="space-y-3 rounded-2xl border p-4" data-testid="fleet-assignment">
      <div>
        <h2 className="font-semibold">{t('title')}</h2>
        <p className="text-xs text-muted-foreground">{t('hint')}</p>
      </div>
      <div className="rounded-xl bg-muted/40 p-3 text-sm" data-testid="fleet-assignment-current">
        <p className="text-xs text-muted-foreground">{current ? t('currentSince', { date: dateText(locale, current.since) }) : t('current')}</p>
        <FleetAssignmentLine assignment={current} locale={locale} className="font-medium" />
      </div>
      {canManage ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('assignTo')}>
            {(['user', 'project'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={target === value}
                onClick={() => setTarget(value)}
                className={cn('min-h-11 rounded-lg border px-3 text-sm font-medium sm:min-h-9', target === value ? 'border-primary bg-primary/10 text-primary' : 'bg-card hover:bg-muted/50')}
                data-testid={`fleet-assign-target-${value}`}
              >
                {t(value === 'user' ? 'toEmployee' : 'toSite')}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {target === 'user' ? (
              <div className="space-y-1.5">
                <Label htmlFor="fleet-assign-user">{t('employee')}</Label>
                <select id="fleet-assign-user" className={selectClass} value={userId} onChange={(event) => setUserId(event.target.value)} data-testid="fleet-assign-user">
                  <option value="">{t('choose')}</option>
                  {people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="fleet-assign-project">{t('site')}</Label>
                <select id="fleet-assign-project" className={selectClass} value={projectId} onChange={(event) => setProjectId(event.target.value)} data-testid="fleet-assign-project">
                  <option value="">{t('choose')}</option>
                  {projects.map((row) => (
                    <option key={row._id} value={row._id}>
                      {row.number} · {row.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="fleet-assign-note">{t('note')}</Label>
              <Input id="fleet-assign-note" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
            </div>
          </div>
          {error ? (
            <p className="text-sm text-rose-700" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void submit(target)} data-testid="fleet-assign-save">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('assign')}
            </Button>
            {current ? (
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void submit('none')} data-testid="fleet-assign-end">
                {t('end')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div>
        <h3 className="text-sm font-medium">{t('history')}</h3>
        {(data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noHistory')}</p>
        ) : (
          <ul className="mt-1 divide-y rounded-xl border" data-testid="fleet-assignment-history">
            {data!.items.map((row) => (
              <li key={row._id} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0">
                  {row.target === 'user' ? `${row.user?.name ?? '—'}${row.user?.phone ? ` · ${row.user.phone}` : ''}` : t('toProject', { project: row.project?.label ?? '—' })}
                  {row.note ? <span className="block text-xs text-muted-foreground">{row.note}</span> : null}
                </span>
                <span className="text-xs text-muted-foreground">
                  {dateText(locale, row.from)} → {row.to ? dateText(locale, row.to) : t('ongoing')}
                  {row.createdByName ? ` · ${row.createdByName}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
