'use client';

import { AlertTriangleIcon } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { useLocale } from '@/components/providers/locale-provider';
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
export function ProjectFinanceTab({ projectId, cancelled = false, onEditBudget }: { projectId: string; /** A cancelled project has no forecast (its budgets are not « undefined »). */ cancelled?: boolean; /** Opens the project form (cost budget); absent when it cannot be edited. */ onEditBudget?: () => void }) {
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
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} className="h-24 rounded-xl" />
        ))}
      </div>
    );
  }

  const empty = p('ui.noValue');
  const amount = (value: number | null) => <MoneyOrHidden euros={value} fallback={empty} className={value !== null && value < 0 ? 'text-destructive' : undefined} />;
  const costDefined = profitability.estimatedCost !== null;
  const defineCost = onEditBudget ? (
    <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onEditBudget} data-testid="finance-define-cost-budget">
      {p('ui.defineCostBudget')}
    </Button>
  ) : null;
  type Kpi = { key: string; label: string; value: React.ReactNode; hint?: React.ReactNode };
  // Client list 23 Dec 2026 §5: what happened and what is expected are two rows, never one margin.
  const actual: Kpi[] = [
    { key: 'revenue', label: p('revenue'), value: amount(profitability.revenue) },
    { key: 'cost', label: p('totalCost'), value: amount(profitability.totalCost) },
    { key: 'margin', label: p('margin'), value: amount(profitability.margin), hint: !profitability.invoiced ? p('ui.notInvoiced') : profitability.margin === null ? p('ui.noCostYet') : p('ui.actualBasis') },
    { key: 'margin-pct', label: p('marginPct'), value: percentText(profitability.marginPct, locale, empty) },
  ];
  const projected: Kpi[] = [
    { key: 'contract', label: p('contractValue'), value: amount(profitability.contractValue) },
    { key: 'cost-budget', label: p('estimatedCost'), value: costDefined ? amount(profitability.estimatedCost) : <span className="text-base">{p('ui.costNotDefined')}</span>, hint: costDefined ? null : defineCost },
    {
      key: 'projected-margin',
      label: p('projectedMargin'),
      value: amount(profitability.projectedMargin),
      hint: profitability.projectedMarginPct === null ? null : `${percentText(profitability.projectedMarginPct, locale, empty)} · ${p('ui.projectedBasis')}`,
    },
    {
      key: 'budget',
      label: p('budgetUsedPct'),
      value: percentText(profitability.budgetUsedPct, locale, empty),
      // Garage report 18 Dec 2026 (RG21): the basis of the percentage, written out.
      hint: costDefined ? (
        <span data-testid="finance-budget-basis">
          <MoneyOrHidden euros={profitability.totalCost} /> / <MoneyOrHidden euros={profitability.estimatedCost} /> {p('ui.budgetBasis')}
        </span>
      ) : null,
    },
  ];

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

      {[
        { key: 'actual', title: p('ui.actualTitle'), items: actual },
        { key: 'projected', title: p('ui.projectedTitle'), items: cancelled ? [] : projected },
      ].map((group) => (
        <section key={group.key} className="space-y-2" aria-labelledby={`finance-${group.key}-title`} data-testid={`finance-${group.key}`}>
          <h3 id={`finance-${group.key}-title`} className="text-sm font-semibold">
            {group.title}
          </h3>
          {group.items.length === 0 ? <p className="text-sm text-muted-foreground">{p('ui.noForecastCancelled')}</p> : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {group.items.map((kpi) => (
              <div key={kpi.key} className="rounded-xl border bg-card p-3" data-testid={`finance-kpi-${kpi.key}`}>
                <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{kpi.value}</p>
                {kpi.hint ? <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">{kpi.hint}</div> : null}
              </div>
            ))}
          </div>
        </section>
      ))}
      {profitability.deliveredNotInvoiced > 0 ? (
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100" data-testid="finance-delivered-not-invoiced">
          <span>
            <span className="font-semibold">{p('ui.deliveredNotInvoiced')}</span>
            <span className="block text-xs">{p('ui.deliveredNotInvoicedHint')}</span>
          </span>
          <span className="font-semibold tabular-nums">{amount(profitability.deliveredNotInvoiced)}</span>
        </div>
      ) : null}
      {costDefined && profitability.amendmentsExclTax !== 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="finance-amendments-hint">
          {p('ui.amendmentsHint', { amount: euroText(profitability.amendmentsExclTax, locale) })} {defineCost}
        </p>
      ) : null}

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
