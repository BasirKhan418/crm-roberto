'use client';

import { AlertTriangleIcon } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useProjectProfitability } from '@/hooks/useProfitability';
import { translate } from '@/lib/i18n/messages';
import { formatProfitabilityPercent } from '@/lib/profitability/format';

const BREAKDOWN = [
  { key: 'labourCost', color: 'var(--chart-1)' },
  { key: 'expenses', color: 'var(--chart-2)' },
  { key: 'materials', color: 'var(--chart-3)' },
  { key: 'purchases', color: 'var(--chart-4)' },
] as const;

function percentText(value: number | null, locale: 'en' | 'fr', empty: string) {
  return formatProfitabilityPercent(locale, value, empty);
}

function euroText(value: number, locale: 'en' | 'fr') {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(value);
}

/** M03/F6: project Finance tab (projectFinancials:view only; the page does not render it otherwise). */
export function ProjectFinanceTab({ projectId }: { projectId: string }) {
  const { locale } = useLocale();
  const p = (key: string, vars?: Record<string, string | number>) => translate(locale, `profitability.${key}`, vars);
  const { profitability, isLoading, error, mutate } = useProjectProfitability(projectId);

  if (error) {
    return (
      <div className="space-y-2">
        <ErrorMessage message={error.message} />
        <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
          {p('ui.retry')}
        </Button>
      </div>
    );
  }
  if (isLoading || !profitability) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, index) => (
          <Skeleton key={index} className="h-24 rounded-xl" />
        ))}
      </div>
    );
  }

  const empty = p('ui.noValue');
  const kpis = [
    { key: 'revenue', label: p('revenue'), value: <MoneyOrHidden euros={profitability.revenue} />, badge: profitability.revenueEstimated },
    { key: 'cost', label: p('totalCost'), value: <MoneyOrHidden euros={profitability.totalCost} /> },
    {
      key: 'margin',
      label: p('margin'),
      value: <MoneyOrHidden euros={profitability.margin} className={profitability.margin < 0 ? 'text-destructive' : undefined} />,
    },
    { key: 'margin-pct', label: p('marginPct'), value: percentText(profitability.marginPct, locale, empty) },
    {
      key: 'budget',
      label: p('budgetUsedPct'),
      value: profitability.budgetExclTax === null ? p('ui.noBudget') : percentText(profitability.budgetUsedPct, locale, empty),
      // Garage report 18 Dec 2026 (RG21): the basis of the percentage, written out (total cost ÷ budget excl. VAT).
      hint:
        profitability.budgetExclTax === null ? null : (
          <span data-testid="finance-budget-basis">
            <MoneyOrHidden euros={profitability.totalCost} /> / <MoneyOrHidden euros={profitability.budgetExclTax} /> {locale === 'fr' ? 'HT (coût total ÷ budget)' : 'excl. VAT (total cost ÷ budget)'}
          </span>
        ),
    },
  ] as Array<{ key: string; label: string; value: React.ReactNode; badge?: boolean; hint?: React.ReactNode }>;

  const chartData = BREAKDOWN.map((item) => ({ key: item.key, label: p(item.key), value: profitability[item.key], fill: item.color }));
  const chartConfig = Object.fromEntries(chartData.map((item) => [item.key, { label: item.label, color: item.fill }])) satisfies ChartConfig;
  const hasCost = chartData.some((item) => item.value > 0);

  return (
    <div className="space-y-4">
      <h2 className="sr-only">{p('ui.financeTitle')}</h2>
      {profitability.missingRates ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="status" data-testid="finance-missing-rates">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            {p('missingRatesWarning')} ({p('hoursWithoutRate')}: {profitability.hoursWithoutRate})
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((kpi) => (
          <div key={kpi.key} className="rounded-xl border bg-card p-3" data-testid={`finance-kpi-${kpi.key}`}>
            <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground">
              {kpi.label}
              {kpi.badge ? (
                <Badge variant="outline" title={p('ui.estimatedHint')} data-testid="finance-estimated">
                  {p('estimated')}
                </Badge>
              ) : null}
            </p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{kpi.value}</p>
            {kpi.hint ? <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">{kpi.hint}</p> : null}
          </div>
        ))}
      </div>
      {profitability.revenueEstimated ? <p className="text-xs text-muted-foreground">{p('ui.estimatedHint')}</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-3" aria-labelledby="finance-breakdown-title">
          <h3 id="finance-breakdown-title" className="mb-2 text-sm font-semibold">
            {p('ui.breakdownTitle')}
          </h3>
          {hasCost ? (
            <>
              <ChartContainer className="h-56 w-full" config={chartConfig} aria-hidden>
                <BarChart data={chartData} margin={{ left: 8, right: 8, top: 8 }} accessibilityLayer={false}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} interval={0} />
                  <YAxis tickLine={false} axisLine={false} width={64} />
                  <ChartTooltip content={<ChartTooltipContent hideIndicator formatter={(value, _name, item) => `${String(item.payload.label)}: ${euroText(Number(value), locale)}`} />} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]}>
                    {chartData.map((entry) => (
                      <Cell key={entry.key} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
              {/* Text equivalent of the chart (screen readers, and colour is never the only signal). */}
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm" data-testid="finance-breakdown">
                {chartData.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-2">
                    <dt className="flex items-center gap-1.5">
                      <span className="size-2.5 rounded-sm" style={{ backgroundColor: item.fill }} aria-hidden />
                      {item.label}
                    </dt>
                    <dd className="tabular-nums">
                      <MoneyOrHidden euros={item.value} />
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{p('ui.breakdownEmpty')}</p>
          )}
        </section>

        <section className="rounded-xl border bg-card p-3" aria-labelledby="finance-by-user-title">
          <h3 id="finance-by-user-title" className="mb-2 text-sm font-semibold">
            {p('ui.byUserTitle')}
          </h3>
          {profitability.byUser.length === 0 ? (
            <p className="text-sm text-muted-foreground">{p('ui.breakdownEmpty')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {profitability.byUser.map((row) => (
                <li key={row.userId} className="flex items-center justify-between gap-2" data-testid={`finance-user-${row.userId}`}>
                  <span>
                    {row.userName ?? '–'} · {translate(locale, 'time.ui.hoursValue', { hours: row.hours })}
                    {row.hoursWithoutRate > 0 ? <span className="ml-1 text-amber-700 dark:text-amber-300">({p('hoursWithoutRate')}: {row.hoursWithoutRate})</span> : null}
                  </span>
                  <MoneyOrHidden euros={row.labourCost} className="tabular-nums" />
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 border-t pt-2 text-sm">
            {p('hours')}: <span className="tabular-nums">{profitability.labourHours}</span>
          </p>
        </section>
      </div>
    </div>
  );
}
