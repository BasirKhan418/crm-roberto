'use client';

import Link from 'next/link';

import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useGarageDashboard } from '@/hooks/useGarageDashboard';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Tile = { key: string; label: string; value: number; href: string; tone?: 'warning' | 'success'; hint?: string | null };

const stepHref = (step: string) => `/projects?workflowStep=${encodeURIComponent(step)}`;

/**
 * Garage sector (§17): the workshop indicators at the top of a garage's dashboard. Each tile opens the list behind it;
 * a tile whose module the user cannot see is absent (the API returns null for it). Counts only.
 */
export default function GarageKpisBlock() {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.dashboard.${key}`, vars);
  const { dashboard, error, isLoading } = useGarageDashboard();
  if (error) return null;

  const tiles: Tile[] = [];
  if (dashboard?.orders) {
    const orders = dashboard.orders;
    tiles.push(
      { key: 'expectedToday', label: t('expectedToday'), value: orders.expectedToday, href: '/planning/workshop' },
      { key: 'inWorkshop', label: t('inWorkshop'), value: orders.inWorkshop, href: '/projects' },
      { key: 'waitingApproval', label: t('waitingApproval'), value: orders.waitingApproval, href: stepHref('quote_sent'), tone: orders.waitingApproval > 0 ? 'warning' : undefined },
      { key: 'waitingInsurance', label: t('waitingInsurance'), value: orders.waitingInsurance, href: stepHref('awaiting_insurance') },
      { key: 'waitingParts', label: t('waitingParts'), value: orders.waitingParts, href: stepHref('waiting_parts'), tone: orders.waitingParts > 0 ? 'warning' : undefined },
      { key: 'ready', label: t('ready'), value: orders.ready, href: stepHref('ready'), tone: orders.ready > 0 ? 'success' : undefined },
      { key: 'late', label: t('late'), value: orders.late, href: '/projects', tone: orders.late > 0 ? 'warning' : undefined }
    );
  }
  if (dashboard?.additionalWorkPending != null) tiles.push({ key: 'additionalWork', label: t('additionalWork'), value: dashboard.additionalWorkPending, href: '/projects' });
  if (dashboard?.claims) {
    tiles.push(
      { key: 'claimsPending', label: t('claimsPending'), value: dashboard.claims.pending, href: '/claims' },
      { key: 'claimsWaiting', label: t('claimsWaiting'), value: dashboard.claims.waitingApproval, href: '/claims?status=waiting_approval', tone: dashboard.claims.waitingApproval > 0 ? 'warning' : undefined }
    );
  }
  if (dashboard?.appointmentsToday != null) tiles.push({ key: 'appointmentsToday', label: t('appointmentsToday'), value: dashboard.appointmentsToday, href: '/calendar' });
  if (dashboard?.quotesPending != null) tiles.push({ key: 'quotesPending', label: t('quotesPending'), value: dashboard.quotesPending, href: '/quotes?status=sent' });
  if (dashboard?.invoices) {
    tiles.push({
      key: 'unpaidInvoices',
      label: t('unpaidInvoices'),
      value: dashboard.invoices.unpaid,
      href: '/invoices',
      tone: dashboard.invoices.overdue > 0 ? 'warning' : undefined,
      hint: dashboard.invoices.overdue > 0 ? t('overdueInvoices', { count: dashboard.invoices.overdue }) : null,
    });
  }
  if (dashboard?.reminders) {
    tiles.push(
      { key: 'remindersOverdue', label: t('remindersOverdue'), value: dashboard.reminders.overdue, href: '/vehicles/maintenance', tone: dashboard.reminders.overdue > 0 ? 'warning' : undefined },
      { key: 'remindersSoon', label: t('remindersSoon'), value: dashboard.reminders.soon, href: '/vehicles/maintenance' }
    );
  }

  return (
    <section className="space-y-3" data-testid="dashboard-garage-kpis" aria-labelledby="dashboard-garage-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="dashboard-garage-title" className="text-base font-semibold">
          {t('title')}
        </h2>
        <Link href="/planning/workshop" className="text-sm font-medium text-primary hover:underline">
          {t('openBoard')}
        </Link>
      </div>
      {isLoading && !dashboard ? (
        <Skeleton className="h-28 w-full rounded-xl" />
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {tiles.map((tile) => (
            <li key={tile.key}>
              <Link
                href={tile.href}
                className={cn(
                  'flex h-full min-h-20 flex-col justify-between rounded-xl border bg-card p-3 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
                  tile.tone === 'warning' && 'border-amber-300 dark:border-amber-700/60',
                  tile.tone === 'success' && 'border-emerald-300 dark:border-emerald-700/60'
                )}
                data-testid={`garage-kpi-${tile.key}`}
              >
                <span className="text-xs text-muted-foreground">{tile.label}</span>
                <span className="flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tabular-nums">{tile.value}</span>
                  {tile.hint ? <span className="text-xs font-medium text-amber-700 dark:text-amber-300">{tile.hint}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {dashboard?.orders ? (
        dashboard.orders.byStep.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2" aria-label={t('byStep')} data-testid="garage-kpi-by-step">
            {dashboard.orders.byStep.map((row) => (
              <Link key={row.step} href={stepHref(row.step)} className="inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs hover:bg-accent">
                <ProjectStatusBadge status="in_progress" step={row.step} />
                <span className="font-semibold tabular-nums">{row.count}</span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('noOrders')}</p>
        )
      ) : null}
    </section>
  );
}
