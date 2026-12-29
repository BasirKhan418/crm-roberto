'use client';

/**
 * M08/F5: projects of the construction dashboard. Desktop: @tanstack/react-table (manual sorting through the API
 * `sort` + `order`, manual pagination by 20). Mobile (< md): one card per project. Money columns / lines render only
 * when the rows carry the keys (the server strips them without projectFinancials:view, 00-GROUND-RULES §7).
 */
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { AlertTriangleIcon, ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, UsersIcon } from 'lucide-react';

import EmptyState from '@/components/ui/EmptyState';
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { initials } from '@/components/business/UserAvatarStack';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatCents } from '@/lib/construction/billing-ui';
import {
  formatDashboardDay,
  progressBar,
  roundPct,
  rowsCarryMoney,
  type DashboardOrder,
  type DashboardPageFilters,
} from '@/lib/construction/dashboard-query';
import type { ConstructionDashboardResponse, DashboardProjectRow, DashboardSort, ScheduleStatus } from '@/lib/construction/dashboard-types';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
type Translate = (key: string, vars?: Record<string, string | number>) => string;

export type DashboardProjectsProps = {
  /** undefined = loading skeleton. */
  projects: ConstructionDashboardResponse['projects'] | undefined;
  filters: DashboardPageFilters;
  /** The sort the API applied (filters.sort may be null = the API default). */
  echoedSort?: { sort: DashboardSort; order: DashboardOrder };
  onSort: (sort: DashboardSort) => void;
  onPage: (page: number) => void;
  onReset: () => void;
};

const SCHEDULE_FILL: Record<ScheduleStatus, string> = {
  on_track: 'bg-emerald-600 dark:bg-emerald-500',
  behind: 'bg-amber-600 dark:bg-amber-500',
  overdue: 'bg-red-600 dark:bg-red-500',
};
const SCHEDULE_TEXT: Record<ScheduleStatus, string> = {
  on_track: 'text-emerald-800 dark:text-emerald-300',
  behind: 'text-amber-800 dark:text-amber-300',
  overdue: 'text-red-700 dark:text-red-300',
};
const SCHEDULE_LABEL: Record<ScheduleStatus, string> = { on_track: 'onTrack', behind: 'behind', overdue: 'overdue' };

function percentText(locale: Locale, value: number): string {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 1 }).format(roundPct(value));
}

/** Progress bar: filled = progressPct, thin marker = expectedPct, colour + text by scheduleStatus (never colour only). */
export function ProjectProgress({ row, locale, t }: { row: DashboardProjectRow; locale: Locale; t: Translate }) {
  const bar = progressBar(row.progressPct, row.expectedPct);
  const actual = percentText(locale, row.progressPct);
  const expected = row.expectedPct === null ? null : percentText(locale, row.expectedPct);
  const label = expected === null ? t('table.progressAriaNoPlan', { name: row.name, actual }) : t('table.progressAria', { name: row.name, actual, expected });
  return (
    <div className="min-w-32 space-y-1">
      <div className="flex items-center gap-2">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={roundPct(bar.fill)}
          aria-valuetext={expected === null ? `${actual} %` : `${actual} % / ${t('table.planText', { expected })}`}
          aria-label={label}
          data-testid={`cd-progress-${row.projectId}`}
          data-schedule={row.scheduleStatus}
          className="relative h-2 flex-1 rounded-full bg-muted"
        >
          <div className={cn('h-full rounded-full', SCHEDULE_FILL[row.scheduleStatus])} style={{ width: `${bar.fill}%` }} />
          {bar.marker !== null ? (
            <span aria-hidden className="absolute -top-1 h-4 w-0.5 rounded-full bg-foreground" style={{ left: `calc(${bar.marker}% - 1px)` }} />
          ) : null}
        </div>
        <span className="w-12 shrink-0 text-right text-xs font-semibold tabular-nums">{t('table.progressText', { actual })}</span>
      </div>
      <p className="flex flex-wrap gap-x-2 text-xs leading-tight">
        {expected !== null ? <span className="text-muted-foreground">{t('table.planText', { expected })}</span> : null}
        {row.scheduleStatus !== 'on_track' ? <span className={cn('font-semibold', SCHEDULE_TEXT[row.scheduleStatus])}>{t(`table.${SCHEDULE_LABEL[row.scheduleStatus]}`)}</span> : null}
      </p>
    </div>
  );
}

function dates(row: DashboardProjectRow, locale: Locale, t: Translate): string {
  if (!row.startDate && !row.endDate) return t('table.notSet');
  return t('table.dateRange', { start: formatDashboardDay(locale, row.startDate) ?? t('table.notSet'), end: formatDashboardDay(locale, row.endDate) ?? t('table.notSet') });
}

function TeamCell({ row, t }: { row: DashboardProjectRow; t: Translate }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5 whitespace-nowrap text-xs">
      <span className="inline-flex items-center gap-1">
        <UsersIcon className="size-3.5 text-muted-foreground" aria-hidden />
        {row.teamCount === 1 ? t('table.teamCountOne') : t('table.teamCount', { count: row.teamCount })}
      </span>
      {row.absentCount > 0 ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900/60 dark:text-amber-100">
          {t('table.absentBadge', { count: row.absentCount })}
        </span>
      ) : null}
    </span>
  );
}

function SortHeader({ label, sort, active, order, onSort, t }: { label: string; sort: DashboardSort; active: boolean; order: DashboardOrder | null; onSort: (sort: DashboardSort) => void; t: Translate }) {
  const Icon = !active ? ArrowUpDownIcon : order === 'desc' ? ArrowDownIcon : ArrowUpIcon;
  return (
    <button
      type="button"
      className="-mx-1 inline-flex min-h-9 items-center gap-1 rounded px-1 text-left font-semibold hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      onClick={() => onSort(sort)}
      data-testid={`cd-sort-${sort}`}
    >
      {label}
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{active ? (order === 'desc' ? t('table.sortedDesc') : t('table.sortedAsc')) : t('table.sortBy', { column: label })}</span>
    </button>
  );
}

type ColumnMeta = { sort?: DashboardSort; className?: string };

function buildColumns(locale: Locale, t: Translate, hasMoney: boolean): Array<ColumnDef<DashboardProjectRow> & { meta?: ColumnMeta }> {
  const money = (key: 'contractualHT' | 'completedHT' | 'invoicedHT' | 'completedNotInvoicedHT', header: string, sort?: DashboardSort): ColumnDef<DashboardProjectRow> & { meta?: ColumnMeta } => ({
    id: key,
    header,
    meta: { sort, className: 'w-28 whitespace-normal text-right' },
    cell: ({ row }) => {
      const value = row.original[key];
      return typeof value === 'number' ? (
        <span className={cn('whitespace-nowrap tabular-nums', key === 'completedNotInvoicedHT' && value > 0 ? 'font-semibold text-amber-800 dark:text-amber-300' : '')}>{formatCents(locale, value)}</span>
      ) : null;
    },
  });
  // Compact layout so the four money columns fit next to the operational ones at 1280–1440 px: the status badge sits
  // under the project, the team count under the supervisor, the dates on two lines.
  const columns: Array<ColumnDef<DashboardProjectRow> & { meta?: ColumnMeta }> = [
    {
      id: 'project',
      header: t('table.project'),
      meta: { sort: 'name' },
      cell: ({ row }) => (
        <div className="min-w-40 max-w-52 space-y-1">
          <Link href={row.original.href} tabIndex={-1} className="line-clamp-2 font-semibold break-words whitespace-normal hover:text-primary" title={row.original.name} onClick={(event) => event.stopPropagation()}>
            {row.original.name}
          </Link>
          <p className="text-xs break-words whitespace-normal text-muted-foreground">
            <span className="font-mono">{row.original.number}</span> · {row.original.clientName ?? t('table.noClient')}
          </p>
          <ProjectStatusBadge status={row.original.status} step={row.original.workflowStep} />
        </div>
      ),
    },
    {
      id: 'team',
      header: t('table.supervisorTeam'),
      cell: ({ row }) => (
        <div className="space-y-1">
          {row.original.supervisor ? (
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <Avatar className="size-6" aria-hidden>
                <AvatarFallback className="bg-sky-100 text-xs font-semibold text-sky-900 dark:bg-sky-900 dark:text-sky-100">{initials(row.original.supervisor.name)}</AvatarFallback>
              </Avatar>
              <span className="max-w-32 break-words whitespace-normal">{row.original.supervisor.name}</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{t('table.noSupervisor')}</span>
          )}
          <TeamCell row={row.original} t={t} />
        </div>
      ),
    },
    {
      id: 'dates',
      header: t('table.dates'),
      meta: { sort: 'endDate' },
      cell: ({ row }) =>
        row.original.startDate || row.original.endDate ? (
          <span className="block whitespace-nowrap text-xs leading-5">
            {formatDashboardDay(locale, row.original.startDate) ?? t('table.notSet')}
            <br />→ {formatDashboardDay(locale, row.original.endDate) ?? t('table.notSet')}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{t('table.notSet')}</span>
        ),
    },
    { id: 'progress', header: t('table.progress'), meta: { sort: 'progressPct' }, cell: ({ row }) => <ProjectProgress row={row.original} locale={locale} t={t} /> },
  ];
  if (hasMoney) {
    columns.push(
      money('contractualHT', t('table.contractualHT'), 'contractualHT'),
      money('completedHT', t('table.completedHT')),
      money('invoicedHT', t('table.invoicedHT')),
      money('completedNotInvoicedHT', t('table.notInvoicedHT'), 'completedNotInvoicedHT')
    );
  }
  return columns;
}

function ProjectsTable({ rows, locale, t, activeSort, activeOrder, onSort }: { rows: DashboardProjectRow[]; locale: Locale; t: Translate; activeSort: DashboardSort | null; activeOrder: DashboardOrder | null; onSort: (sort: DashboardSort) => void }) {
  const router = useRouter();
  const hasMoney = rowsCarryMoney(rows);
  // Same as components/data-table.tsx: the table instance is read during this render only (nothing memoized).
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: rows,
    columns: buildColumns(locale, t, hasMoney),
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.projectId,
    manualSorting: true,
    manualPagination: true,
  });
  return (
    <div className="rounded-xl border bg-card">
      <Table data-testid="cd-projects-table">
        <caption className="sr-only">{t('table.caption')}</caption>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const meta = (header.column.columnDef as { meta?: ColumnMeta }).meta;
                const label = String(header.column.columnDef.header ?? '');
                const active = Boolean(meta?.sort) && meta?.sort === activeSort;
                return (
                  <TableHead
                    key={header.id}
                    className={cn('text-xs', meta?.className)}
                    aria-sort={meta?.sort ? (active ? (activeOrder === 'desc' ? 'descending' : 'ascending') : 'none') : undefined}
                  >
                    {meta?.sort ? <SortHeader label={label} sort={meta.sort} active={active} order={activeOrder} onSort={onSort} t={t} /> : label}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              data-testid={`cd-project-row-${row.original.projectId}`}
              tabIndex={0}
              aria-label={t('table.open', { name: row.original.name })}
              className="cursor-pointer focus-visible:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => router.push(row.original.href)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  router.push(row.original.href);
                }
              }}
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id} className={cn('align-top', (cell.column.columnDef as { meta?: ColumnMeta }).meta?.className)}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ProjectCards({ rows, locale, t }: { rows: DashboardProjectRow[]; locale: Locale; t: Translate }) {
  return (
    <ul className="space-y-3" data-testid="cd-project-cards">
      {rows.map((row) => (
        <li key={row.projectId}>
          <Link
            href={row.href}
            data-testid={`cd-project-row-${row.projectId}`}
            className="block min-w-0 space-y-2.5 rounded-2xl border bg-card p-4 shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold break-words">{row.name}</p>
                <p className="text-xs break-words text-muted-foreground">
                  <span className="font-mono">{row.number}</span> · {row.clientName ?? t('table.noClient')}
                </p>
              </div>
              <ProjectStatusBadge status={row.status} step={row.workflowStep} />
            </div>
            <ProjectProgress row={row} locale={locale} t={t} />
            <p className="text-xs text-muted-foreground">{dates(row, locale, t)}</p>
            <div className="flex flex-wrap items-center gap-2">
              <TeamCell row={row} t={t} />
              {row.alertsCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-900/60 dark:text-red-100">
                  <AlertTriangleIcon className="size-3" aria-hidden />
                  {row.alertsCount === 1 ? t('table.alertsBadgeOne') : t('table.alertsBadge', { count: row.alertsCount })}
                </span>
              ) : null}
            </div>
            {typeof row.completedNotInvoicedHT === 'number' ? (
              <p className="text-xs font-semibold tabular-nums">{t('table.notInvoicedLine', { amount: formatCents(locale, row.completedNotInvoicedHT) })}</p>
            ) : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ProjectsSkeleton({ t }: { t: Translate }) {
  return (
    <div role="status" aria-label={t('page.loading')} className="space-y-2" data-testid="cd-projects-loading">
      {Array.from({ length: 5 }).map((_, index) => (
        <Skeleton key={index} className="h-16 w-full rounded-xl" />
      ))}
    </div>
  );
}

export default function DashboardProjects({ projects, filters, echoedSort, onSort, onPage, onReset }: DashboardProjectsProps) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t: Translate = (key, vars) => translate(locale, `construction.${key}`, vars);

  if (!projects) return <ProjectsSkeleton t={t} />;

  const view = { items: projects.items, page: projects.pagination.page, totalPages: projects.pagination.totalPages, total: projects.pagination.total };
  if (view.items.length === 0) {
    return <EmptyState message={filters.delayed ? t('empty.noDelayed') : t('empty.noMatch')} actionLabel={t('empty.resetFilters')} onAction={onReset} />;
  }

  const activeSort = filters.sort ?? echoedSort?.sort ?? null;
  const activeOrder = filters.order ?? (filters.sort ? null : echoedSort?.order) ?? null;
  const pages = Math.max(view.totalPages, 1);

  return (
    <div className="space-y-3" data-testid="cd-projects">
      {isMobile ? (
        <ProjectCards rows={view.items} locale={locale} t={t} />
      ) : (
        <ProjectsTable rows={view.items} locale={locale} t={t} activeSort={activeSort} activeOrder={activeOrder} onSort={onSort} />
      )}
      <nav aria-label={t('table.pagination')} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground" data-testid="cd-projects-total">
          {t('table.page', { page: view.page, pages })} · {view.total === 1 ? t('table.totalOne') : t('table.total', { count: view.total })}
        </p>
        <div className="flex w-full gap-2 sm:w-auto">
          <Button variant="outline" className="h-11 flex-1 sm:h-9 sm:flex-none" disabled={view.page <= 1} onClick={() => onPage(view.page - 1)} data-testid="cd-page-prev">
            {t('table.previous')}
          </Button>
          <Button variant="outline" className="h-11 flex-1 sm:h-9 sm:flex-none" disabled={view.page >= pages} onClick={() => onPage(view.page + 1)} data-testid="cd-page-next">
            {t('table.next')}
          </Button>
        </div>
      </nav>
    </div>
  );
}
