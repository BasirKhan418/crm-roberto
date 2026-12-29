'use client';

import { useState, type ReactNode } from 'react';

import Link from 'next/link';

import { CheckIcon, PencilIcon, PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { HrFormPanel } from '@/components/hr/HrFormPanel';
import { Empty, formatDay, formatPeriod, hrCount, hrText, Pill, Section, type Locale, type Tone } from '@/components/hr/shared';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { businessToday } from '@/lib/calendar/view';
import { RETURN_STATUSES, type ReturnStatus } from '@/lib/hr/constants';
import type { AccessState, DepartureView, EmployeeFile } from '@/lib/hr/types';

export const ACCESS_TONES: Record<AccessState, Tone> = { none: 'neutral', planned: 'blue', closed: 'green', open: 'red', blocked: 'red' };
const RETURN_TONES: Record<ReturnStatus, Tone> = { pending: 'amber', returned: 'green', missing: 'red', not_applicable: 'neutral' };

/** The last day: recorded for the first time, or changed. */
export function DepartureForm({ url, lastDay, locale, onOpenChange, onSaved }: { url: string; lastDay: string | null; locale: Locale; onOpenChange: (open: boolean) => void; onSaved: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  return (
    <HrFormPanel
      open
      onOpenChange={onOpenChange}
      title={t(lastDay ? 'departure.changeDate' : 'departure.record')}
      description={t('departure.recordHint')}
      fields={[{ name: 'lastDay', label: t('departure.lastDay'), type: 'date', required: true, wide: true }]}
      initial={{ lastDay: lastDay ?? businessToday() }}
      submit={(values) => sendBusinessRequest(url, 'POST', { action: 'record', lastDay: values.lastDay })}
      onSaved={onSaved}
      locale={locale}
      testId="hr-leave-form"
    />
  );
}

function Step({ title, state, children }: { title: string; state?: ReactNode; children?: ReactNode }) {
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {state}
      </div>
      {children}
    </div>
  );
}

/** Everything a departure asks for, on the employee file: access, planning, what to return and what to hand over. */
export function DepartureSection({ departure, file, url, canEdit, locale, onChanged }: { departure: DepartureView; file: EmployeeFile; url: string; canEdit: boolean; locale: Locale; onChanged: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const [asking, setAsking] = useState<'cancel' | 'close_access' | null>(null);
  const [editing, setEditing] = useState<DepartureView['items'][number] | 'new' | 'date' | null>(null);
  const [busy, setBusy] = useState(false);
  const { access, planning, follow, items } = departure;
  const claims = (file.claims ?? []).filter((claim) => claim.status === 'submitted' || claim.status === 'approved').length;
  const pending = items.filter((item) => item.status === 'pending').length;
  const item = editing && typeof editing === 'object' ? editing : null;
  const nameOf = (row: DepartureView['items'][number]) => (row.kind ? t(`departure.kinds.${row.kind}`) : (row.label ?? ''));

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    const result = await sendBusinessRequest(url, 'POST', body);
    setBusy(false);
    setAsking(null);
    if (!result.ok) toast.error(apiMessageText(locale, result.message));
    else toast.success(t('actions.saved'));
    await onChanged();
  }

  const handOver: Array<[string, Array<{ _id: string; label: string }>, (id: string) => string]> = [
    ['tasks', follow.tasks, () => '/tasks'],
    ['projects', follow.projects, (id) => `/projects/${id}`],
    ['people', follow.people, (id) => `/hr/employees/${id}`],
    ['teams', follow.teams, () => '/settings/planning'],
    ['events', follow.events, () => '/calendar'],
  ];
  const nothingLeft = handOver.every(([, rows]) => rows.length === 0) && follow.shifts === 0 && claims === 0;

  return (
    <Section
      title={t(departure.lastDay >= businessToday() ? 'departure.planned' : 'departure.done', { date: formatDay(locale, departure.lastDay, 'long') })}
      hint={t(departure.started ? 'departure.kept' : 'departure.notStarted')}
      action={
        canEdit ? (
          <div className="flex flex-wrap gap-2">
            {departure.started ? null : (
              <Button type="button" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void send({ action: 'record', lastDay: departure.lastDay })} data-testid="hr-departure-start">
                {t('departure.start')}
              </Button>
            )}
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setEditing('date')} data-testid="hr-departure-date">
              {t('departure.changeDate')}
            </Button>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setAsking('cancel')} data-testid="hr-employee-restore">
              {t('departure.cancel')}
            </Button>
          </div>
        ) : null
      }
      testId="hr-departure"
    >
      {departure.started ? (
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
          <div className="space-y-3">
            <Step title={t('departure.access')} state={<Pill tone={ACCESS_TONES[access.state]} testId="hr-departure-access">{t(`departure.accessStates.${access.state}`)}</Pill>}>
              <p className="text-sm text-muted-foreground">
                {access.blocked ? t(`departure.blocked.${access.blocked}`) : access.state === 'closed' && access.closedAt ? t('departure.closedOn', { date: formatDay(locale, access.closedAt.slice(0, 10)) }) : t(`departure.accessHints.${access.state}`)}
              </p>
              {canEdit && access.state !== 'none' && access.state !== 'closed' ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setAsking('close_access')} data-testid="hr-departure-close">
                  {t('departure.closeNow')}
                </Button>
              ) : null}
            </Step>
            <Step title={t('departure.planning')}>
              {planning.gaps.length === 0 && planning.events === 0 && planning.absences === 0 ? <Empty>{t('departure.planningEmpty')}</Empty> : null}
              {planning.gaps.length > 0 ? (
                <>
                  <p className="text-sm text-muted-foreground">{t('departure.gaps')}</p>
                  <ul className="divide-y rounded-lg border text-sm" data-testid="hr-departure-gaps">
                    {planning.gaps.map((gap, index) => (
                      <li key={`${gap.projectId}-${index}`}>
                        <Link href={`/projects/${gap.projectId}`} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 px-3 py-1.5 hover:bg-muted/40">
                          <span className="min-w-0 font-medium break-words">{gap.label}</span>
                          <span className="text-xs text-muted-foreground">{formatPeriod(locale, gap.from, gap.to)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {planning.events > 0 ? <p className="text-sm">{hrCount(locale, 'departure.events', planning.events)}</p> : null}
              {planning.absences > 0 ? <p className="text-sm">{hrCount(locale, 'departure.absences', planning.absences)}</p> : null}
            </Step>
            <Step title={t('departure.handOver')}>
              {nothingLeft ? <Empty>{t('departure.handOverEmpty')}</Empty> : null}
              {handOver
                .filter(([, rows]) => rows.length > 0)
                .map(([key, rows, href]) => (
                  <div key={key} className="text-sm">
                    <p className="text-xs text-muted-foreground">{t(`departure.follow.${key}`)}</p>
                    <ul>
                      {rows.map((row) => (
                        <li key={row._id}>
                          <Link href={href(row._id)} className="inline-flex min-h-11 items-center break-words underline-offset-2 hover:underline sm:min-h-7">
                            {row.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              {follow.shifts > 0 ? (
                <p className="text-sm">
                  <Link href={`/hr/time?employee=${file.employee._id}`} className="inline-flex min-h-11 items-center underline-offset-2 hover:underline sm:min-h-7">
                    {hrCount(locale, 'departure.shifts', follow.shifts)}
                  </Link>
                </p>
              ) : null}
              {claims > 0 ? <p className="text-sm">{hrCount(locale, 'departure.claims', claims)}</p> : null}
            </Step>
          </div>
          <Step title={t('departure.returns')} state={<Pill tone={pending ? 'amber' : 'green'} testId="hr-departure-pending">{pending ? hrCount(locale, 'departure.toReturn', pending) : t('departure.allReturned')}</Pill>}>
            <ul className="divide-y rounded-lg border" data-testid="hr-departure-items">
              {items.map((row) => (
                <li key={row._id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-testid={`hr-return-${row.kind ?? row._id}`}>
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="font-medium break-words">{row.resourceId ? <Link href={`/fleet/${row.resourceId}`} className="underline-offset-2 hover:underline">{nameOf(row)}</Link> : nameOf(row)}</p>
                    {row.doneAt || row.note ? <p className="text-xs break-words text-muted-foreground">{[row.doneAt ? formatDay(locale, row.doneAt) : null, row.doneBy, row.note].filter(Boolean).join(' · ')}</p> : null}
                  </div>
                  <Pill tone={RETURN_TONES[row.status]}>{t(`departure.returnStatuses.${row.status}`)}</Pill>
                  {canEdit ? (
                    <span className="flex items-center">
                      {row.status === 'pending' ? (
                        <Button type="button" size="sm" variant="outline" className="min-h-11 sm:min-h-8" disabled={busy} aria-label={`${t('departure.markReturned')} (${nameOf(row)})`} onClick={() => void send({ action: 'item', itemId: row._id, status: 'returned' })}>
                          <CheckIcon className="size-4" aria-hidden />
                          {t('departure.markReturned')}
                        </Button>
                      ) : null}
                      <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={`${t('actions.edit')} (${nameOf(row)})`} title={t('actions.edit')} onClick={() => setEditing(row)}>
                        <PencilIcon className="size-4" aria-hidden />
                      </Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {canEdit ? (
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setEditing('new')} data-testid="hr-return-add">
                <PlusIcon className="size-4" aria-hidden />
                {t('departure.addItem')}
              </Button>
            ) : null}
          </Step>
        </div>
      ) : null}
      {editing === 'date' ? <DepartureForm url={url} lastDay={departure.lastDay} locale={locale} onOpenChange={() => setEditing(null)} onSaved={onChanged} /> : null}
      {editing === 'new' ? (
        <HrFormPanel open onOpenChange={() => setEditing(null)} title={t('departure.addItem')} fields={[{ name: 'label', label: t('departure.itemName'), required: true, maxLength: 160, wide: true }]} initial={{ label: '' }} submit={(values) => sendBusinessRequest(url, 'POST', { action: 'add_item', label: values.label })} onSaved={onChanged} locale={locale} testId="hr-return-new" />
      ) : null}
      {item ? (
        <HrFormPanel
          open
          onOpenChange={() => setEditing(null)}
          title={nameOf(item)}
          description={item.resourceId ? t('departure.equipmentHint') : undefined}
          fields={[
            { name: 'status', label: t('departure.status'), type: 'select', wide: true, options: RETURN_STATUSES.map((value) => ({ value, label: t(`departure.returnStatuses.${value}`) })) },
            { name: 'note', label: t('departure.note'), maxLength: 300, wide: true },
          ]}
          initial={{ status: item.status, note: item.note ?? '' }}
          submit={(values) => sendBusinessRequest(url, 'POST', { action: 'item', itemId: item._id, status: values.status, note: values.note })}
          onSaved={onChanged}
          locale={locale}
          testId="hr-return-form"
        />
      ) : null}
      <AlertDialog open={asking !== null} onOpenChange={(next) => (next ? undefined : setAsking(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(asking === 'cancel' ? 'departure.cancelTitle' : 'departure.closeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t(asking === 'cancel' ? 'departure.cancelHint' : 'departure.closeHint')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('actions.goBack')}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => void send({ action: asking })} data-testid="hr-departure-confirm">
              {t(asking === 'cancel' ? 'departure.cancel' : 'departure.closeNow')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
