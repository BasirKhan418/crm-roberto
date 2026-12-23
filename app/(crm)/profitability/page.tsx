'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { ArrowDownIcon, ArrowLeftIcon, ArrowUpDownIcon, ArrowUpIcon, DownloadIcon } from 'lucide-react';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import CrmShell from '@/components/crm-shell';
import { FinancialPeriodSelector } from '@/components/dashboard/financial-period-selector';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useProfitability, type ProfitabilityGroupBy, type ProfitabilityRowItem } from '@/hooks/useProfitability';
import { useTermFor } from '@/hooks/useTerm';
import type { FinancialPeriodSelection } from '@/lib/financial-periods';
import { translate } from '@/lib/i18n/messages';
import type { ProfitabilityResult } from '@/lib/profitability/compute';
import { buildReportCsv, periodToRange, sortReportRows, type ProfitabilitySortKey, type SortDirection } from '@/lib/profitability/report-view';
import { getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

const GROUPS: ProfitabilityGroupBy[] = ['project', 'client', 'month'];

function numberText(value: number, locale: 'en' | 'fr', digits = 2) {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: digits }).format(value);
}

function percentText(value: number | null, locale: 'en' | 'fr') {
  return value === null || !Number.isFinite(value) ? '–' : `${numberText(value, locale, 1)} %`;
}

function monthLabel(key: string, locale: 'en' | 'fr') {
  if (!/^\d{4}-\d{2}$/.test(key)) return key;
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00.000Z`));
}

/** M03/F6: /profitability (projectFinancials:view): group by project, client or month over a period. */
export default function ProfitabilityPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const p = (key: string, vars?: Record<string, string | number>) => translate(locale, `profitability.${key}`, vars);
  const { user, loading: authLoading } = useAuthMe();
  const { termLabel } = useTermFor(user?.terminology);
  const canView = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projectFinancials', action: 'view' });
  const [groupBy, setGroupBy] = useState<ProfitabilityGroupBy>('project');
  // M03-D64: the report opens on the current year (projects span months; a single month is mostly empty).
  const [period, setPeriod] = useState<FinancialPeriodSelection>(() => ({ kind: 'year', year: new Date().getUTCFullYear() }));
  const [sort, setSort] = useState<{ key: ProfitabilitySortKey; direction: SortDirection }>({ key: 'margin', direction: 'desc' });
  const range = periodToRange(period);
  const { rows, totals, isLoading, error, mutate } = useProfitability({ groupBy, from: range?.from, to: range?.to }, !authLoading && canView && range !== null);

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = p('title');
  if (authLoading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canView) return null;

  const displayLabel = (row: ProfitabilityRowItem) => (groupBy === 'month' ? monthLabel(row.label, locale) : row.label);
  const sorted = sortReportRows(rows, sort.key, sort.direction, locale);

  // A contract has no month: the forecast columns only exist per project and per client.
  const byMonth = groupBy === 'month';
  const columns: Array<{ key: ProfitabilitySortKey; label: string; numeric: boolean }> = [
    { key: 'label', label: p(`groupBy.${groupBy}`), numeric: false },
    ...(byMonth ? [] : [{ key: 'contractValue' as const, label: p('contractValue'), numeric: true }]),
    { key: 'revenue', label: p('revenue'), numeric: true },
    { key: 'totalCost', label: p('totalCost'), numeric: true },
    { key: 'margin', label: p('margin'), numeric: true },
    ...(byMonth ? [] : [{ key: 'projectedMargin' as const, label: p('projectedMargin'), numeric: true }]),
    { key: 'labourHours', label: p('hours'), numeric: true },
  ];

  function toggleSort(key: ProfitabilitySortKey) {
    setSort((current) => (current.key === key ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: key === 'label' ? 'asc' : 'desc' }));
  }

  function exportCsv() {
    const csv = buildReportCsv<ProfitabilityRowItem>(
      [
        { header: p(`groupBy.${groupBy}`), value: (row) => (groupBy === 'project' && row.number ? `${row.number} ${row.label}` : displayLabel(row)) },
        ...(groupBy === 'project' ? [{ header: p('groupBy.client'), value: (row: ProfitabilityRowItem) => row.clientName ?? '' }] : []),
        { header: p('ui.projects'), value: (row) => row.projectCount },
        ...(byMonth ? [] : [{ header: p('contractValue'), value: (row: ProfitabilityRowItem) => row.contractValue }]),
        { header: p('revenue'), value: (row) => row.revenue },
        { header: p('labourCost'), value: (row) => row.labourCost },
        { header: p('expenses'), value: (row) => row.expenses },
        { header: p('materials'), value: (row) => row.materials },
        { header: p('purchases'), value: (row) => row.purchases },
        { header: p('totalCost'), value: (row) => row.totalCost },
        { header: p('margin'), value: (row) => row.margin },
        { header: p('marginPct'), value: (row) => row.marginPct },
        ...(byMonth
          ? []
          : [
              { header: p('estimatedCost'), value: (row: ProfitabilityRowItem) => row.estimatedCost },
              { header: p('projectedMargin'), value: (row: ProfitabilityRowItem) => row.projectedMargin },
              { header: p('projectedMarginPct'), value: (row: ProfitabilityRowItem) => row.projectedMarginPct },
              { header: p('budgetUsedPct'), value: (row: ProfitabilityRowItem) => row.budgetUsedPct },
            ]),
        { header: p('hours'), value: (row) => row.labourHours },
        { header: p('hoursWithoutRate'), value: (row) => row.hoursWithoutRate },
      ],
      sorted
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${p('ui.exportFileName')}-${groupBy}-${range?.from ?? ''}-${range?.to ?? ''}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const sortIcon = (key: ProfitabilitySortKey) =>
    sort.key !== key ? <ArrowUpDownIcon className="size-3.5 opacity-50" aria-hidden /> : sort.direction === 'asc' ? <ArrowUpIcon className="size-3.5" aria-hidden /> : <ArrowDownIcon className="size-3.5" aria-hidden />;

  const labelCell = (row: ProfitabilityRowItem) =>
    groupBy === 'project' ? (
      <Link href={`/projects/${row.key}?tab=finance&from=profitability`} className="font-medium hover:underline">
        {row.number ? <span className="font-mono text-xs text-muted-foreground">{row.number} </span> : null}
        {row.label}
      </Link>
    ) : (
      <span className="font-medium">{displayLabel(row)}</span>
    );

  /** Amount with its percentage below; « – » when it does not exist yet, with the reason. */
  const marginCell = (value: number | null, percent: number | null, note: string | null) => (
    <>
      <MoneyOrHidden euros={value} fallback="–" className={value !== null && value < 0 ? 'text-destructive' : undefined} />
      {percent !== null || note ? <span className="block text-xs text-muted-foreground tabular-nums">{percent !== null ? percentText(percent, locale) : note}</span> : null}
    </>
  );
  const actualCell = (row: ProfitabilityResult) => marginCell(row.margin, row.marginPct, !row.invoiced ? p('ui.notInvoicedShort') : row.margin === null ? p('ui.noCostShort') : null);
  const projectedCell = (row: ProfitabilityResult & { projectCount: number }) => (
    <>
      {marginCell(row.projectedMargin, row.projectedMarginPct, row.contractValue !== null ? p('ui.costNotDefined') : null)}
      {row.projectedCount > 0 && row.projectedCount < row.projectCount ? (
        <span className="block text-xs text-muted-foreground">{p('ui.projectedPartial', { count: row.projectedCount, total: row.projectCount })}</span>
      ) : null}
    </>
  );

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <Link href="/projects" className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="profitability-back">
              <ArrowLeftIcon className="size-4" aria-hidden />
              {termLabel(translate(locale, 'projects.ui.backToList'), 'project')}
            </Link>
            <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{p('ui.subtitle')}</p>
          </div>
          <Button type="button" variant="outline" className="h-10" disabled={rows.length === 0} onClick={exportCsv} data-testid="profitability-export">
            <DownloadIcon aria-hidden />
            {p('ui.exportCsv')}
          </Button>
        </div>

        <div className="flex flex-col gap-3 rounded-xl bg-card/60 p-3 sm:p-4 lg:flex-row lg:items-end">
          <div className="space-y-1 lg:w-48">
            <Label htmlFor="profitability-groupby">{p('ui.groupByLabel')}</Label>
            <Select value={groupBy} onValueChange={(value) => {
                setGroupBy(value as ProfitabilityGroupBy);
                if (value === 'month' && (sort.key === 'contractValue' || sort.key === 'projectedMargin')) setSort({ key: 'label', direction: 'asc' });
              }}>
              <SelectTrigger id="profitability-groupby" className="h-10 w-full" data-testid="profitability-groupby">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {GROUPS.map((group) => (
                  <SelectItem key={group} value={group} data-testid={`profitability-groupby-${group}`}>
                    {p(`groupBy.${group}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 flex-1">
            <FinancialPeriodSelector value={period} onChange={setPeriod} />
          </div>
        </div>

        {range === null ? (
          <ErrorMessage message={p('validation.invalidRange')} />
        ) : error ? (
          <div className="space-y-2">
            <ErrorMessage message={error.message} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {p('ui.retry')}
            </Button>
          </div>
        ) : isLoading && rows.length === 0 ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState message={p('ui.empty')} />
        ) : (
          <>
            <div className="hidden overflow-x-auto rounded-xl border md:block">
              <Table data-testid="profitability-table">
                <TableHeader>
                  <TableRow>
                    {columns.map((column) => (
                      <TableHead
                        key={column.key}
                        className={column.numeric ? 'text-right' : undefined}
                        aria-sort={sort.key === column.key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button
                          type="button"
                          className={`inline-flex min-h-9 items-center gap-1 ${column.numeric ? 'flex-row-reverse' : ''}`}
                          onClick={() => toggleSort(column.key)}
                          data-testid={`profitability-sort-${column.key}`}
                        >
                          {column.label}
                          {sortIcon(column.key)}
                        </button>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sorted.map((row) => (
                    <TableRow key={row.key} data-testid={`profitability-row-${row.key}`}>
                      <TableCell>
                        {labelCell(row)}
                        {groupBy === 'project' && row.clientName ? <p className="text-xs text-muted-foreground">{row.clientName}</p> : null}
                      </TableCell>
                      {byMonth ? null : (
                        <TableCell className="text-right whitespace-nowrap">
                          <MoneyOrHidden euros={row.contractValue} fallback="–" />
                        </TableCell>
                      )}
                      <TableCell className="text-right whitespace-nowrap">
                        <MoneyOrHidden euros={row.revenue} />
                      </TableCell>
                      <TableCell className="text-right">
                        <MoneyOrHidden euros={row.totalCost} />
                      </TableCell>
                      <TableCell className="text-right">
                        {actualCell(row)}
                      </TableCell>
                      {byMonth ? null : <TableCell className="text-right">{projectedCell(row)}</TableCell>}
                      <TableCell className="text-right tabular-nums">{numberText(row.labourHours, locale)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                {totals ? (
                  <TableFooter>
                    <TableRow data-testid="profitability-total">
                      <TableCell className="font-semibold">{p('ui.total')}</TableCell>
                      {byMonth ? null : (
                        <TableCell className="text-right">
                          <MoneyOrHidden euros={totals.contractValue} fallback="–" />
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <MoneyOrHidden euros={totals.revenue} />
                      </TableCell>
                      <TableCell className="text-right">
                        <MoneyOrHidden euros={totals.totalCost} />
                      </TableCell>
                      <TableCell className="text-right">
                        {actualCell(totals)}
                      </TableCell>
                      {byMonth ? null : <TableCell className="text-right">{projectedCell(totals)}</TableCell>}
                      <TableCell className="text-right tabular-nums">{numberText(totals.labourHours, locale)}</TableCell>
                    </TableRow>
                  </TableFooter>
                ) : null}
              </Table>
            </div>

            <ul className="space-y-2 md:hidden" aria-label={title}>
              {sorted.map((row) => (
                <li key={row.key} className="space-y-1 rounded-xl border p-3 text-sm" data-testid={`profitability-card-${row.key}`}>
                  <div>{labelCell(row)}</div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                    {byMonth ? null : (
                      <>
                        <dt className="text-muted-foreground">{p('contractValue')}</dt>
                        <dd className="text-right">
                          <MoneyOrHidden euros={row.contractValue} fallback="–" />
                        </dd>
                      </>
                    )}
                    <dt className="text-muted-foreground">{p('revenue')}</dt>
                    <dd className="text-right">
                      <MoneyOrHidden euros={row.revenue} />
                    </dd>
                    <dt className="text-muted-foreground">{p('totalCost')}</dt>
                    <dd className="text-right">
                      <MoneyOrHidden euros={row.totalCost} />
                    </dd>
                    <dt className="text-muted-foreground">{p('margin')}</dt>
                    <dd className="text-right">{actualCell(row)}</dd>
                    {byMonth ? null : (
                      <>
                        <dt className="text-muted-foreground">{p('projectedMargin')}</dt>
                        <dd className="text-right">{projectedCell(row)}</dd>
                      </>
                    )}
                    <dt className="text-muted-foreground">{p('hours')}</dt>
                    <dd className="text-right tabular-nums">{numberText(row.labourHours, locale)}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </CrmShell>
  );
}
