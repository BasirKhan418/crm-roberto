'use client';

/**
 * M09/F4: Super Admin subscriptions overview (/admin/subscriptions): KPIs (companies by status, trials ending ≤ 7 days,
 * payment overdue, estimated MRR placeholder), filters (status, plan, expiring in 7 / 30 days, search), sortable table
 * (cards on phones) with status badges and usage bars, CSV export (?format=csv with the same filters). Row → company.
 * API: GET /api/admin/subscriptions (+ ?format=csv), GET /api/admin/plans.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronLeft, ChevronRight, Download, RefreshCw } from 'lucide-react';

import { commercialMessages, type CommercialMessages } from '@/components/admin/commercial/messages';
import { LicenceStatusBadge, UsageBar } from '@/components/admin/commercial/shared';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAdminPlans, useAdminSubscriptions, type AdminPlan, type SubscriptionOverviewRow } from '@/hooks/useAdminCommercial';
import { bytesToGb, estimateMrrCents, formatEuroCents, subscriptionsQuery, type UiLocale } from '@/lib/modules/admin-commercial-ui';
import { localizeServerMessage } from "@/lib/i18n/client-locale";

const STATUS_FILTERS = ['all', 'legacy', 'trialing', 'active', 'past_due', 'grace', 'cancelled', 'suspended'] as const;
const KPI_STATUSES = ['trialing', 'active', 'past_due', 'grace', 'cancelled', 'suspended', 'legacy'] as const;
type SortKey = 'name' | 'status' | 'planKey' | 'trialEndsAt' | 'renewalDate' | 'currentPeriodEnd';

async function countRows(query: string): Promise<number> {
  const response = await fetch(`/api/admin/subscriptions?${query}`, { cache: 'no-store' });
  const payload = (await response.json().catch(() => null)) as { pagination?: { total?: number }; message?: string } | null;
  if (!response.ok) throw new Error(localizeServerMessage(payload?.message || `HTTP ${response.status}`));
  return payload?.pagination?.total ?? 0;
}

type Kpis = { byStatus: Record<string, number>; trialsEnding: number; mrrCents: number };

/** KPI counts from the overview API (limit=1 → pagination.total); MRR from the active licences per plan. */
async function loadKpis(plans: AdminPlan[]): Promise<Kpis> {
  const [statusCounts, trialsEnding, activeByPlan] = await Promise.all([
    Promise.all(KPI_STATUSES.map((status) => countRows(`status=${status}&limit=1`))),
    countRows('status=trialing&expiringWithinDays=7&limit=1'),
    Promise.all(plans.map(async (plan) => ({ planKey: plan.key, count: await countRows(`status=active&planKey=${encodeURIComponent(plan.key)}&limit=1`) }))),
  ]);
  return {
    byStatus: Object.fromEntries(KPI_STATUSES.map((status, index) => [status, statusCounts[index]])),
    trialsEnding,
    mrrCents: estimateMrrCents(activeByPlan, plans),
  };
}

function formatDay(value: string | null, locale: UiLocale): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function planLabel(row: SubscriptionOverviewRow, locale: UiLocale, t: CommercialMessages): string {
  if (!row.planKey) return t.subscriptions.noPlan;
  return row.planName?.[locale] || row.planName?.en || row.planKey;
}

function KpiTile({ label, value, hint, testId }: { label: string; value: string | number; hint?: string; testId: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40" data-testid={testId}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-700 dark:text-slate-300">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950 dark:text-slate-50">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export default function AdminSubscriptionsPage() {
  const { locale } = useLocale();
  const t = commercialMessages[locale];
  const router = useRouter();
  const isMobile = useIsMobile();
  const [status, setStatus] = useState<string>('all');
  const [planKey, setPlanKey] = useState<string>('');
  const [expiring, setExpiring] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: SortKey; order: 'asc' | 'desc' }>({ key: 'name', order: 'asc' });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const filters = { status, planKey, expiring, search, page, sort: sort.key, order: sort.order };
  const query = subscriptionsQuery(filters);
  const { rows, pagination, isLoading, error, mutate } = useAdminSubscriptions(query);
  const { plans, isLoading: plansLoading } = useAdminPlans();
  const kpiKey = !plansLoading ? ['admin-subscription-kpis', ...plans.map((plan) => `${plan.key}:${plan.prices.monthlyCents}:${plan.prices.yearlyCents}`)] : null;
  const { data: kpis, isLoading: kpisLoading } = useSWR(kpiKey, () => loadKpis(plans), { revalidateOnFocus: false });
  const csvHref = `/api/admin/subscriptions?${subscriptionsQuery({ ...filters, page: 1 }, { format: 'csv', locale })}`;

  function toggleSort(key: SortKey) {
    setSort((current) => (current.key === key ? { key, order: current.order === 'asc' ? 'desc' : 'asc' } : { key, order: 'asc' }));
    setPage(1);
  }

  function sortableHead(key: SortKey, label: string) {
    const active = sort.key === key;
    return (
      <TableHead aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className="inline-flex min-h-9 items-center gap-1 font-medium" onClick={() => toggleSort(key)}>
          {label}
          {active ? sort.order === 'asc' ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" /> : null}
        </button>
      </TableHead>
    );
  }

  const usersCell = (row: SubscriptionOverviewRow) => <UsageBar used={row.users.used} limit={row.users.limit} label={`${t.subscriptions.users} ${row.company.name}`} t={t} />;
  const storageCell = (row: SubscriptionOverviewRow) => (
    <UsageBar used={bytesToGb(row.storage.usedBytes)} limit={row.storage.limitGb} unit={locale === 'fr' ? 'Go' : 'GB'} label={`${t.subscriptions.storage} ${row.company.name}`} t={t} />
  );
  const addonsText = (row: SubscriptionOverviewRow) => (row.addons.length === 0 ? '—' : row.addons.map((addon) => (addon.quantity > 1 ? `${addon.moduleKey} ×${addon.quantity}` : addon.moduleKey)).join(', '));
  const statusCell = (row: SubscriptionOverviewRow) => (
    <div className="flex flex-wrap items-center gap-1">
      <LicenceStatusBadge status={row.source === 'legacy' ? null : row.status} t={t} />
      {row.readOnlyWarning ? <span className="text-xs font-medium text-amber-800 dark:text-amber-200">{t.subscriptions.readOnlyWarning}</span> : null}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Three headline numbers in a row, then the status breakdown across the full width (its list flows into as many
          columns as fit), so no card is stretched to the height of another. */}
      <section aria-label={t.subscriptions.title} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <KpiTile label={t.subscriptions.kpiTrialsEnding} value={kpis?.trialsEnding ?? '—'} testId="admin-subscriptions-kpi-trials" />
          <KpiTile label={t.subscriptions.kpiPastDue} value={kpis?.byStatus.past_due ?? '—'} testId="admin-subscriptions-kpi-past-due" />
          <KpiTile label={t.subscriptions.kpiMrr} value={kpis ? formatEuroCents(kpis.mrrCents, locale) : '—'} hint={t.subscriptions.kpiMrrHint} testId="admin-subscriptions-kpi-mrr" />
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40" data-testid="admin-subscriptions-kpi-status">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-700 dark:text-slate-300">{t.subscriptions.kpiByStatus}</p>
          {kpisLoading && !kpis ? (
            <Skeleton className="mt-3 h-20 rounded-lg" />
          ) : (
            <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2">
              {KPI_STATUSES.map((entry) => (
                <li key={entry} className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-900/40">
                  <LicenceStatusBadge status={entry === 'legacy' ? null : entry} t={t} />
                  <span className="text-sm font-semibold tabular-nums text-slate-950 dark:text-slate-50">{kpis?.byStatus[entry] ?? 0}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="font-heading text-xl">
              <h2>{t.subscriptions.title}</h2>
            </CardTitle>
            <CardDescription>{t.subscriptions.description}</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-10 rounded-full" onClick={() => void mutate()} disabled={isLoading}>
              <RefreshCw className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
              {t.common.refresh}
            </Button>
            <Button asChild variant="outline" className="h-10 rounded-full">
              <a href={csvHref} download data-testid="admin-subscriptions-export">
                <Download className="size-4" />
                {t.subscriptions.exportCsv}
              </a>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="subscriptions-filter-status">{t.subscriptions.filterStatus}</Label>
              <Select
                value={status}
                onValueChange={(value) => {
                  setStatus(value);
                  setPage(1);
                }}
              >
                <SelectTrigger id="subscriptions-filter-status" className="h-10 w-full" data-testid="admin-subscriptions-filter-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_FILTERS.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {entry === 'all' ? t.subscriptions.allStatuses : t.statuses[entry]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="subscriptions-filter-plan">{t.subscriptions.filterPlan}</Label>
              <Select
                value={planKey || '__all'}
                onValueChange={(value) => {
                  setPlanKey(value === '__all' ? '' : value);
                  setPage(1);
                }}
              >
                <SelectTrigger id="subscriptions-filter-plan" className="h-10 w-full" data-testid="admin-subscriptions-filter-plan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all">{t.subscriptions.allPlans}</SelectItem>
                  {plans.map((plan) => (
                    <SelectItem key={plan.key} value={plan.key}>
                      {plan.name[locale] || plan.key}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="subscriptions-filter-expiring">{t.subscriptions.filterExpiring}</Label>
              <Select
                value={expiring || '__any'}
                onValueChange={(value) => {
                  setExpiring(value === '__any' ? '' : value);
                  setPage(1);
                }}
              >
                <SelectTrigger id="subscriptions-filter-expiring" className="h-10 w-full" data-testid="admin-subscriptions-filter-expiring">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__any">{t.subscriptions.anyDate}</SelectItem>
                  <SelectItem value="7">{t.subscriptions.within7}</SelectItem>
                  <SelectItem value="30">{t.subscriptions.within30}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="subscriptions-filter-search">{t.subscriptions.filterSearch}</Label>
              <Input
                id="subscriptions-filter-search"
                type="search"
                className="h-10"
                value={searchInput}
                placeholder={t.subscriptions.searchPlaceholder}
                onChange={(event) => setSearchInput(event.target.value)}
                data-testid="admin-subscriptions-search"
              />
            </div>
          </div>

          {isLoading && rows.length === 0 ? (
            <div className="space-y-2" role="status" aria-label={t.common.loading}>
              <Skeleton className="h-12 rounded-lg" />
              <Skeleton className="h-12 rounded-lg" />
              <Skeleton className="h-12 rounded-lg" />
            </div>
          ) : error ? (
            <div className="space-y-3">
              <ErrorMessage message={error.message || t.common.loadError} />
              <Button type="button" variant="outline" className="h-10" onClick={() => void mutate()}>
                {t.common.retry}
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <EmptyState message={t.subscriptions.empty} />
          ) : (
            <div data-testid="admin-subscriptions-table">
              {isMobile ? (
                <ul className="space-y-2" aria-label={t.subscriptions.tableLabel}>
                  {rows.map((row) => (
                    <li key={row.companyId} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800" data-testid={`admin-subscription-row-${row.companyId}`}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link href={`/admin/companies/${row.companyId}`} className="font-medium text-blue-800 underline-offset-2 hover:underline dark:text-blue-200">
                            {row.company.name || row.company.slug}
                          </Link>
                          <p className="text-xs text-muted-foreground">{row.company.slug}</p>
                        </div>
                        {statusCell(row)}
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                        <dt className="text-muted-foreground">{t.subscriptions.plan}</dt>
                        <dd>{planLabel(row, locale, t)}</dd>
                        <dt className="text-muted-foreground">{t.subscriptions.billingCycle}</dt>
                        <dd>{row.billingCycle ? t.billingCycles[row.billingCycle] : '—'}</dd>
                        <dt className="text-muted-foreground">{t.subscriptions.trialEndsAt}</dt>
                        <dd>{formatDay(row.trialEndsAt, locale)}</dd>
                        <dt className="text-muted-foreground">{t.subscriptions.renewalDate}</dt>
                        <dd>{formatDay(row.renewalDate, locale)}</dd>
                        <dt className="text-muted-foreground">{t.subscriptions.currentPeriodEnd}</dt>
                        <dd>{formatDay(row.currentPeriodEnd, locale)}</dd>
                        <dt className="text-muted-foreground">{t.subscriptions.addons}</dt>
                        <dd>{addonsText(row)}</dd>
                        <dt className="text-muted-foreground">{t.subscriptions.modules}</dt>
                        <dd>{row.entitledModuleCount}</dd>
                      </dl>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <p className="text-xs text-muted-foreground">{t.subscriptions.users}</p>
                          {usersCell(row)}
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{t.subscriptions.storage}</p>
                          {storageCell(row)}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="overflow-x-auto" role="region" aria-label={t.subscriptions.tableLabel} tabIndex={0}>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {sortableHead('name', t.subscriptions.company)}
                        {sortableHead('planKey', t.subscriptions.plan)}
                        {sortableHead('status', t.subscriptions.status)}
                        <TableHead>{t.subscriptions.billingCycle}</TableHead>
                        <TableHead>{t.subscriptions.users}</TableHead>
                        <TableHead>{t.subscriptions.storage}</TableHead>
                        <TableHead>{t.subscriptions.addons}</TableHead>
                        {sortableHead('trialEndsAt', t.subscriptions.trialEndsAt)}
                        {sortableHead('renewalDate', t.subscriptions.renewalDate)}
                        {sortableHead('currentPeriodEnd', t.subscriptions.currentPeriodEnd)}
                        <TableHead className="text-right">{t.subscriptions.modules}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((row) => (
                        <TableRow
                          key={row.companyId}
                          data-testid={`admin-subscription-row-${row.companyId}`}
                          className="cursor-pointer"
                          onClick={(event) => {
                            if ((event.target as HTMLElement).closest('a')) return;
                            router.push(`/admin/companies/${row.companyId}`);
                          }}
                        >
                          <TableCell>
                            <Link href={`/admin/companies/${row.companyId}`} className="inline-flex items-center gap-1 font-medium text-blue-800 underline-offset-2 hover:underline dark:text-blue-200">
                              {row.company.name || row.company.slug}
                              <ArrowUpRight className="size-3.5" aria-hidden="true" />
                            </Link>
                            <div className="text-xs text-muted-foreground">{row.company.slug}</div>
                          </TableCell>
                          <TableCell>{planLabel(row, locale, t)}</TableCell>
                          <TableCell>{statusCell(row)}</TableCell>
                          <TableCell>{row.billingCycle ? t.billingCycles[row.billingCycle] : '—'}</TableCell>
                          <TableCell>{usersCell(row)}</TableCell>
                          <TableCell>{storageCell(row)}</TableCell>
                          <TableCell className="max-w-40 text-xs">{addonsText(row)}</TableCell>
                          <TableCell className="whitespace-nowrap">{formatDay(row.trialEndsAt, locale)}</TableCell>
                          <TableCell className="whitespace-nowrap">{formatDay(row.renewalDate, locale)}</TableCell>
                          <TableCell className="whitespace-nowrap">{formatDay(row.currentPeriodEnd, locale)}</TableCell>
                          <TableCell className="text-right tabular-nums">{row.entitledModuleCount}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}

          {pagination && pagination.totalPages > 1 ? (
            <div className="flex items-center justify-end gap-2 text-sm">
              <Button type="button" variant="outline" size="sm" className="h-10" disabled={page <= 1 || isLoading} onClick={() => setPage((current) => current - 1)}>
                <ChevronLeft className="size-4" />
                {t.subscriptions.previous}
              </Button>
              <span className="tabular-nums text-slate-700 dark:text-slate-300">
                {t.subscriptions.page} {pagination.page} / {pagination.totalPages}
              </span>
              <Button type="button" variant="outline" size="sm" className="h-10" disabled={page >= pagination.totalPages || isLoading} onClick={() => setPage((current) => current + 1)}>
                {t.subscriptions.next}
                <ChevronRight className="size-4" />
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
