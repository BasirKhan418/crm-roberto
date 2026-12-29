'use client';

import { Suspense, useState } from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { AlertTriangleIcon, CakeIcon, ChevronRightIcon, Loader2Icon, UserPlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { CARD_COLUMNS, Empty, formatDay, hrCount, HrNav, hrText, Pill, Section, dueTone, type Locale } from '@/components/hr/shared';
import { useHrAccess } from '@/components/hr/useHrAccess';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import KpiCards, { type KpiCard } from '@/components/ui/KpiCards';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useHrDashboard } from '@/hooks/useHr';
import { usePlanningSettings } from '@/hooks/usePlanningSettings';
import type { HrDeadlineKind } from '@/lib/hr/deadlines';
import type { HrDashboard } from '@/lib/hr/types';
import { translate } from '@/lib/i18n/messages';

const FIRST = 12;
const TAB: Record<HrDeadlineKind, string> = { qualification: 'credentials', training: 'credentials', driving_licence: 'credentials', planned_training: 'credentials', visit: 'health', next_visit: 'health', accident: 'health', trial_end: 'overview', contract_end: 'overview', permit: 'pay', adem_end: 'pay' };

/** Headcount per group: the label, the number, and a bar for the share (one colour: the length carries the value). */
function Distribution({ rows }: { rows: Array<{ label: string; count: number }> }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  if (rows.length === 0) return <Empty>—</Empty>;
  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={row.label} className="space-y-1 text-sm">
          <div className="flex justify-between gap-3">
            <span className="min-w-0 truncate">{row.label}</span>
            <span className="font-medium tabular-nums">{row.count}</span>
          </div>
          <div className="h-1.5 rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary" style={{ width: `${(row.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Deadlines({ dashboard, locale }: { dashboard: HrDashboard; locale: Locale }) {
  const t = hrText(locale);
  const [all, setAll] = useState(false);
  const rows = all ? dashboard.deadlines : dashboard.deadlines.slice(0, FIRST);
  return (
    <Section title={t('dashboard.todo')} testId="hr-deadlines">
      {rows.length === 0 ? (
        <Empty>{t('dashboard.todoEmpty')}</Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {rows.map((row, index) => (
            <li key={`${row.kind}-${row.recordId ?? row.employeeId}-${index}`}>
              <Link href={`/hr/employees/${row.employeeId}?tab=${TAB[row.kind]}`} className="flex min-h-12 items-center gap-2 px-3 py-2 text-sm hover:bg-muted/40">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{row.employeeName}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[t(`dashboard.kinds.${row.kind}`), row.label].filter(Boolean).join(' · ')}</span>
                </span>
                <Pill tone={dueTone(row.state)}>{formatDay(locale, row.date)}</Pill>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!all && dashboard.deadlines.length > FIRST ? (
        <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setAll(true)}>
          {t('dashboard.showAll', { count: dashboard.deadlines.length })}
        </Button>
      ) : null}
    </Section>
  );
}

function HrDashboardContent() {
  const router = useRouter();
  const { locale } = useLocale();
  const t = hrText(locale);
  const { loading, allowed, can } = useHrAccess('/hr');
  const { dashboard, error, mutate } = useHrDashboard(allowed && !loading);
  const { settings } = usePlanningSettings(allowed && !loading);
  const [creating, setCreating] = useState(false);
  if (!loading && !allowed) return null;
  const departments = settings?.planning.departments ?? [];
  const counts = dashboard?.counts;
  const open = (query: string) => () => router.push(`/hr/employees${query}`);
  const cards: KpiCard[] = counts
    ? [
        { key: 'active', label: t('dashboard.active'), count: counts.active, variant: 'default', onClick: open('') },
        { key: 'onLeave', label: t('dashboard.onLeave'), count: counts.onLeave, variant: 'blue', onClick: open('?show=away') },
        { key: 'toRenew', label: t('dashboard.toRenew'), count: counts.toRenew, variant: counts.toRenew ? 'orange' : 'default', icon: 'clock', onClick: open('?show=due') },
        { key: 'expired', label: t('dashboard.expired'), count: counts.expired, variant: counts.expired ? 'red' : 'default', icon: 'alert-triangle', onClick: open('?show=overdue') },
        { key: 'leaveRequests', label: t('dashboard.leaveRequests'), count: counts.leaveRequests, variant: counts.leaveRequests ? 'orange' : 'default', icon: 'clock', footnote: counts.leaveRequests ? hrCount(locale, 'dashboard.requestedDays', counts.leaveRequestDays) : undefined, onClick: () => router.push('/team/absences') },
        ...(counts.hoursToApprove === null ? [] : [{ key: 'hoursToApprove', label: t('dashboard.hoursToApprove'), count: counts.hoursToApprove, variant: counts.hoursToApprove ? ('orange' as const) : ('default' as const), icon: 'clock' as const, onClick: () => router.push('/hr/time?show=submitted') }]),
        ...(counts.visits === null ? [] : [{ key: 'visits', label: t('dashboard.visits'), count: counts.visits, variant: 'default' as const, icon: 'check-circle' as const }]),
        ...(counts.accidentsToDeclare === null ? [] : [{ key: 'accidents', label: t('dashboard.accidents'), count: counts.accidentsToDeclare, variant: counts.accidentsToDeclare ? ('red' as const) : ('default' as const), icon: 'alert-triangle' as const }]),
      ]
    : [];

  async function createFiles() {
    setCreating(true);
    const result = await sendBusinessRequest<{ item: { created: number } }>('/api/hr/members', 'POST');
    setCreating(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(hrCount(locale, 'members.created', result.data.item.created));
    await mutate();
  }

  return (
    <CrmShell title={t('title')}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{t('title')}</h1>
            <p className="max-w-3xl text-sm text-muted-foreground">{t('subtitle')}</p>
          </div>
          <HrNav current="dashboard" t={t} can={can} />
        </div>
        {error ? (
          <ErrorMessage message={apiMessageText(locale, error.message)} />
        ) : !dashboard || !counts ? (
          <Skeleton className="h-96 w-full rounded-2xl" />
        ) : (
          <>
            {counts.membersWithoutFile > 0 && can('hr', 'create') ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100" data-testid="hr-members-banner">
                <p>{hrCount(locale, 'members.banner', counts.membersWithoutFile)}</p>
                <Button type="button" className="min-h-11 sm:min-h-9" disabled={creating} onClick={() => void createFiles()} data-testid="hr-members-create">
                  {creating ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <UserPlusIcon className="size-4" aria-hidden />}
                  {t('members.create')}
                </Button>
              </div>
            ) : null}
            <KpiCards cards={cards} locale={locale} />
            <div className={CARD_COLUMNS}>
              <Deadlines dashboard={dashboard} locale={locale} />
                {dashboard.departures.length > 0 ? (
                  <Section title={t('departure.inProgress')} testId="hr-departures">
                    <ul className="divide-y rounded-xl border text-sm">
                      {dashboard.departures.map((row) => (
                        <li key={row.employeeId}>
                          <Link href={`/hr/employees/${row.employeeId}`} className="flex min-h-12 flex-wrap items-center gap-2 px-3 py-2 hover:bg-muted/40">
                            <span className="min-w-0 flex-1 basis-40">
                              <span className="block truncate font-medium">{row.name}</span>
                              <span className="block text-xs text-muted-foreground">{t('departure.lastDayShort', { date: formatDay(locale, row.lastDay) })}</span>
                            </span>
                            {row.toReturn > 0 ? <Pill tone="amber">{hrCount(locale, 'departure.toReturn', row.toReturn)}</Pill> : null}
                            {row.access === 'open' || row.access === 'blocked' ? <Pill tone="red">{t('departure.accessStates.open')}</Pill> : null}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </Section>
                ) : null}
                <Section title={t('dashboard.awayTitle')} testId="hr-away">
                  {dashboard.onLeave.length === 0 ? (
                    <Empty>{t('dashboard.awayEmpty')}</Empty>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {dashboard.onLeave.map((row) => (
                        <li key={row.employeeId}>
                          <Link href={`/hr/employees/${row.employeeId}?tab=absences`} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 hover:underline sm:min-h-8">
                            <span className="font-medium">{row.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {translate(locale, `absences.types.${row.type}`)} · {t('dashboard.until', { date: formatDay(locale, row.endDate) })}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title={t('dashboard.birthdays')} testId="hr-birthdays">
                  {dashboard.birthdays.length === 0 ? (
                    <Empty>{t('dashboard.birthdaysEmpty')}</Empty>
                  ) : (
                    <ul className="space-y-1.5 text-sm">
                      {dashboard.birthdays.map((row) => (
                        <li key={row.employeeId} className="flex items-center justify-between gap-3">
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <CakeIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                            <span className="truncate">{row.name}</span>
                          </span>
                          <span className="text-xs text-muted-foreground">{formatDay(locale, row.day, 'dayMonth')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                {counts.active > 0 ? (
                  <>
                    <Section title={t('dashboard.departments')}>
                      <Distribution rows={dashboard.departments.map((row) => ({ label: row.key ? (departments.find((item) => item.key === row.key)?.label ?? row.key) : t('dashboard.noDepartment'), count: row.count }))} />
                    </Section>
                    <Section title={t('dashboard.contracts')}>
                      <Distribution rows={dashboard.contracts.map((row) => ({ label: t(`contractTypes.${row.type}`), count: row.count }))} />
                    </Section>
                  </>
                ) : null}
            </div>
            {can('hrConfidential', 'view') ? null : (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <AlertTriangleIcon className="size-3.5" aria-hidden />
                {t('detail.restricted')}
              </p>
            )}
          </>
        )}
      </div>
    </CrmShell>
  );
}

export default function HrDashboardPage() {
  return (
    <Suspense fallback={null}>
      <HrDashboardContent />
    </Suspense>
  );
}
