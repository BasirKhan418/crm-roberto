'use client';

/**
 * Super Admin → Commercial dashboard (/admin/commercial): registrations, trials and their conversion, paying
 * subscribers, MRR / ARR (from the plan and module prices of active subscriptions), revenue by plan and module,
 * past-due licences, churn, revenue evolution, consumption (OCR, AI, documents, emails, storage) and the subscription
 * requests sent from the CRM. API: GET /api/admin/commercial.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';

import { platformMessages, type PlatformMessages } from '@/components/admin/platform/messages';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useCommercialDashboard, type CommercialDashboard } from '@/hooks/useAdminPlatform';
import { formatEuroCents } from '@/lib/modules/admin-commercial-ui';

const CONSUMPTION_KEYS = ['documents', 'emails', 'aiCalls', 'ocrAnalyses', 'aiTenderImports'] as const;

/* Categorical slots 1–5 (validated for both surfaces; light contrast < 3:1 is relieved by the table under each chart). */
const SERIES = [
  { light: '#257de0', dark: '#338ced' },
  { light: '#f47230', dark: '#e76624' },
  { light: '#00b894', dark: '#00a888' },
  { light: '#f2a600', dark: '#d28e05' },
  { light: '#ee7fac', dark: '#e24d8b' },
] as const;

const cardClass = 'rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40';

function StatTile({ label, value, hint, tone = 'default' }: { label: string; value: string; hint?: string; tone?: 'default' | 'warning' }) {
  return (
    <div className={`rounded-2xl border p-4 ${tone === 'warning' ? 'border-amber-200 bg-amber-50/60 dark:border-amber-900/60 dark:bg-amber-950/20' : 'border-slate-200/80 bg-white dark:border-slate-800/70 dark:bg-slate-950/40'}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-slate-950 dark:text-slate-50">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Section({ title, description, children, action }: { title: string; description?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className={cardClass}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="font-heading text-lg">
            <h3>{title}</h3>
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function SimpleTable({ headers, rows, empty }: { headers: string[]; rows: ReactNode[][]; empty: string }) {
  if (rows.length === 0) return <p className="rounded-xl border border-dashed border-slate-200/80 px-4 py-6 text-center text-sm text-muted-foreground dark:border-slate-800/70">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[28rem] text-sm">
        <thead>
          <tr className="border-b border-slate-200/80 text-left text-xs uppercase tracking-wide text-muted-foreground dark:border-slate-800/70">
            {headers.map((header, index) => (
              <th key={header} scope="col" className={`py-2 pr-3 font-medium ${index > 0 ? 'text-right' : ''}`}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, rowIndex) => (
            <tr key={rowIndex} className="border-b border-slate-100 last:border-0 dark:border-slate-800/50">
              {cells.map((cell, index) => (
                <td key={index} className={`py-2 pr-3 ${index > 0 ? 'text-right tabular-nums' : ''}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The table view of a chart (its exact values), folded under it. */
function TableView({ label, headers, rows }: { label: string; headers: string[]; rows: ReactNode[][] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">{label}</summary>
      <div className="mt-2">
        <SimpleTable headers={headers} rows={rows} empty="—" />
      </div>
    </details>
  );
}

function monthLabel(period: string, locale: 'en' | 'fr') {
  const [year, month] = period.split('-').map(Number);
  if (!year || !month) return period;
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
}

function dateLabel(value: string | null, locale: 'en' | 'fr') {
  return value ? new Date(value).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
}

function SignupsChart({ data, t, locale }: { data: CommercialDashboard['registrations']['byMonth']; t: PlatformMessages['commercial']; locale: 'en' | 'fr' }) {
  const config = {
    selfService: { label: t.selfService, theme: SERIES[0] },
    admin: { label: t.admin, theme: SERIES[1] },
  } satisfies ChartConfig;
  const rows = data.map((row) => ({ ...row, label: monthLabel(row.period, locale) }));
  return (
    <>
      <ChartContainer className="h-64 w-full" config={config}>
        <BarChart data={rows} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
          <ChartTooltip cursor={{ fillOpacity: 0.08 }} content={<ChartTooltipContent />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="selfService" stackId="signups" fill="var(--color-selfService)" stroke="var(--background)" strokeWidth={2} radius={[0, 0, 0, 0]} maxBarSize={28} />
          <Bar dataKey="admin" stackId="signups" fill="var(--color-admin)" stroke="var(--background)" strokeWidth={2} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ChartContainer>
      <TableView label={t.signupsTitle} headers={['', t.selfService, t.admin]} rows={rows.map((row) => [row.label, row.selfService, row.admin])} />
    </>
  );
}

function RevenueChart({ data, t, locale }: { data: CommercialDashboard['revenue']['evolution']; t: PlatformMessages['commercial']; locale: 'en' | 'fr' }) {
  if (data.length < 2) return <p className="rounded-xl border border-dashed border-slate-200/80 px-4 py-10 text-center text-sm text-muted-foreground dark:border-slate-800/70">{t.revenueEmpty}</p>;
  const config = { mrr: { label: t.mrr, theme: SERIES[0] } } satisfies ChartConfig;
  const rows = data.map((row) => ({ day: row.day, mrr: row.mrrCents / 100, label: dateLabel(`${row.day}T12:00:00Z`, locale) }));
  const euro = (value: number) => formatEuroCents(Math.round(value * 100), locale);
  return (
    <>
      <ChartContainer className="h-64 w-full" config={config}>
        <LineChart data={rows} margin={{ left: 8, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={32} />
          <YAxis tickLine={false} axisLine={false} width={72} tickFormatter={(value: number) => euro(value)} />
          <ChartTooltip content={<ChartTooltipContent formatter={(value) => euro(Number(value))} />} />
          <Line dataKey="mrr" type="monotone" stroke="var(--color-mrr)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
        </LineChart>
      </ChartContainer>
      <TableView label={t.revenueTitle} headers={[t.date, t.mrr]} rows={rows.slice(-31).map((row) => [row.label, euro(row.mrr)])} />
    </>
  );
}

function ConsumptionChart({ data, t, locale }: { data: CommercialDashboard['consumption']['byMonth']; t: PlatformMessages['commercial']; locale: 'en' | 'fr' }) {
  const config = Object.fromEntries(CONSUMPTION_KEYS.map((key, index) => [key, { label: t.consumptionMetrics[key], theme: SERIES[index] }])) satisfies ChartConfig;
  const rows = data.map((row) => ({ ...row, label: monthLabel(row.period, locale) }));
  return (
    <>
      <ChartContainer className="h-64 w-full" config={config}>
        <LineChart data={rows} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <ChartLegend content={<ChartLegendContent />} />
          {CONSUMPTION_KEYS.map((key) => (
            <Line key={key} dataKey={key} type="monotone" stroke={`var(--color-${key})`} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
          ))}
        </LineChart>
      </ChartContainer>
      <TableView label={t.consumptionByMonth} headers={['', ...CONSUMPTION_KEYS.map((key) => t.consumptionMetrics[key])]} rows={rows.map((row) => [row.label, ...CONSUMPTION_KEYS.map((key) => row[key])])} />
    </>
  );
}

export default function AdminCommercialPage() {
  const { locale } = useLocale();
  const all = platformMessages[locale];
  const t = all.commercial;
  const { dashboard, isLoading, error, mutate } = useCommercialDashboard();
  const euro = (cents: number) => formatEuroCents(cents, locale);
  const pct = (value: number) => `${value.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 1 })} %`;
  const count = (value: number) => value.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB');

  const header = (
    <Card className={cardClass}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="font-heading text-xl">
            <h2>{t.title}</h2>
          </CardTitle>
          <CardDescription>{t.description}</CardDescription>
          <p className="text-xs text-muted-foreground">{t.estimated}</p>
          {dashboard ? (
            <p className="text-xs text-muted-foreground">
              {t.generatedAt}: {new Date(dashboard.generatedAt).toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB')}
            </p>
          ) : null}
        </div>
        <Button type="button" variant="outline" className="h-10 rounded-full" onClick={() => void mutate()} disabled={isLoading}>
          <RefreshCw className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
          {all.common.refresh}
        </Button>
      </CardHeader>
    </Card>
  );

  if (isLoading && !dashboard) {
    return (
      <div className="space-y-4" role="status" aria-label={all.common.loading}>
        {header}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-24 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }
  if (error || !dashboard) {
    return (
      <div className="space-y-4">
        {header}
        <Card className={cardClass}>
          <CardContent className="space-y-3 p-6">
            <ErrorMessage message={error?.message || all.common.loadError} />
            <Button type="button" variant="outline" className="h-10" onClick={() => void mutate()}>
              {all.common.retry}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { registrations, trials, revenue, licences, consumption, subscriptionRequests } = dashboard;
  const nameOf = (name: { en: string; fr: string }, key: string) => name[locale] || name.en || key;

  return (
    <div className="space-y-4" data-testid="admin-commercial-dashboard">
      {header}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={t.mrr} value={euro(revenue.mrrCents)} hint={`${t.arr}: ${euro(revenue.arrCents)}`} />
        <StatTile label={t.paying} value={count(revenue.payingCompanies)} hint={`${t.arpa}: ${euro(revenue.averageRevenueCents)}`} />
        <StatTile label={t.activeTrials} value={count(trials.active)} hint={`${t.endingSoon}: ${count(trials.endingSoon)}`} />
        <StatTile label={t.conversionRate} value={pct(trials.conversionRate)} hint={`${t.convertedTrials}: ${count(trials.converted)} · ${t.expiredTrials}: ${count(trials.expired)}`} />
        <StatTile label={t.registrations30} value={count(registrations.last30Days)} />
        <StatTile label={t.pendingApproval} value={count(registrations.pendingApproval)} tone={registrations.pendingApproval > 0 ? 'warning' : 'default'} />
        <StatTile label={t.pastDue} value={count(licences.pastDue)} tone={licences.pastDue > 0 ? 'warning' : 'default'} />
        <StatTile label={t.churn} value={pct(licences.churnRate30Days)} hint={`${t.cancelled30}: ${count(licences.cancelledLast30Days)}`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title={t.signupsTitle}>
          <SignupsChart data={registrations.byMonth} t={t} locale={locale} />
        </Section>
        <Section title={t.revenueTitle}>
          <RevenueChart data={revenue.evolution} t={t} locale={locale} />
        </Section>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title={t.byPlanTitle}>
          <SimpleTable
            headers={[t.plan, t.subscribers, t.monthly]}
            rows={revenue.byPlan.map((row) => [nameOf(row.name, row.key), count(row.count), euro(row.mrrCents)])}
            empty={t.noRevenue}
          />
        </Section>
        <Section title={t.byModuleTitle}>
          <SimpleTable
            headers={[t.module, t.subscribers, t.monthly]}
            rows={revenue.byModule.map((row) => [nameOf(row.name, row.key), count(row.count), euro(row.mrrCents)])}
            empty={t.noRevenue}
          />
        </Section>
      </div>

      <Section title={t.consumptionTitle} description={t.consumptionDescription}>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {CONSUMPTION_KEYS.map((key) => (
              <StatTile key={key} label={t.consumptionMetrics[key]} value={count(consumption.totals[key].current)} hint={`(${count(consumption.totals[key].previous)})`} />
            ))}
            <StatTile label={t.storage} value={`${consumption.storageGb.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB')} GB`} />
          </div>
          <div>
            <h4 className="mb-2 text-sm font-semibold">{t.consumptionByMonth}</h4>
            <ConsumptionChart data={consumption.byMonth} t={t} locale={locale} />
          </div>
          <div>
            <h4 className="mb-2 text-sm font-semibold">{t.topCompanies}</h4>
            <SimpleTable
              headers={[all.registrations.company, ...CONSUMPTION_KEYS.map((key) => t.consumptionMetrics[key])]}
              rows={consumption.topCompanies.map((row) => [
                <Link key={row.companyId} href={`/admin/companies/${row.companyId}`} className="font-medium hover:underline">
                  {row.name || row.companyId}
                </Link>,
                ...CONSUMPTION_KEYS.map((key) => count(row[key])),
              ])}
              empty="—"
            />
          </div>
        </div>
      </Section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title={t.endingTrialsTitle}>
          <SimpleTable
            headers={[all.registrations.company, t.endsAt]}
            rows={trials.ending.map((row) => [
              <Link key={row.companyId} href={`/admin/companies/${row.companyId}`} className="font-medium hover:underline">
                {row.name || row.companyId}
              </Link>,
              dateLabel(row.endsAt, locale),
            ])}
            empty={t.noEndingTrials}
          />
        </Section>
        <Section title={t.requestsTitle} description={t.requestsDescription}>
          <SimpleTable
            headers={[all.registrations.company, t.plan, t.cycle, t.requestedBy, t.date]}
            rows={subscriptionRequests.map((row) => [
              row.companyId ? (
                <Link key={`${row.companyId}-${row.requestedAt}`} href={`/admin/companies/${row.companyId}`} className="font-medium hover:underline" title={row.message ?? undefined}>
                  {row.companyName || row.companyId}
                </Link>
              ) : (
                '—'
              ),
              row.planKey ?? '—',
              row.billingCycle ?? '—',
              row.requestedBy ?? '—',
              dateLabel(row.requestedAt, locale),
            ])}
            empty={t.noRequests}
          />
        </Section>
      </div>
    </div>
  );
}
