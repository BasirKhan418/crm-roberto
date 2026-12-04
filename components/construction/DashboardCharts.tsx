"use client";

/**
 * M08/F6: dashboard charts (Recharts via components/ui/chart.tsx). The page loads this file with next/dynamic
 * (ssr: false) below the fold.
 * 1. Monthly composed chart (ONLY when charts.monthly exists, i.e. projectFinancials): bars completed HT + invoiced HT,
 *    line payments TTC, one money axis. testid cd-chart-monthly.
 * 2. Projects by status (always): horizontal bars with text labels. testid cd-chart-status.
 * 3. Progress distribution (always): 0–25 / 25–50 / 50–75 / 75–100 / 100 %. testid cd-chart-progress.
 * Colours are chart CSS variables (ChartConfig theme light/dark, palette validated ≥ 3:1 against the card surface in
 * both themes and colour-blind separated). The SVG is aria-hidden (accessibilityLayer off, nothing focusable inside);
 * each chart has a visually hidden table with the same numbers.
 * Contract: `charts` undefined = loading skeleton; `monthly` absent = no money chart.
 */
import type { ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  XAxis,
  YAxis,
} from "recharts";

import { useLocale } from "@/components/providers/locale-provider";
import { projectStatusLabel } from "@/components/projects/ProjectStatusBadge";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ConstructionDashboardResponse,
  DashboardMonthlyPoint,
} from "@/lib/construction/dashboard-types";
import {
  chartTotal,
  formatCount,
  formatMoneyAxis,
  formatMoneyFull,
  progressBucketLabel,
  progressChartRows,
  statusChartRows,
  type UiLocale,
} from "@/lib/construction/dashboard-widgets";
import { translate } from "@/lib/i18n/messages";

export type DashboardChartsProps = {
  charts: ConstructionDashboardResponse["charts"] | undefined;
};

/** Heights 220 px on phones, 260 px from md (M08 F6). */
const CHART_BOX = "aspect-auto h-[220px] w-full md:h-[260px]";

// Validated with the dataviz palette checker: light vs #ffffff, dark vs the dark card (#171717): lightness band,
// chroma, CVD separation, contrast ≥ 3:1 all pass.
const SERIES = {
  completedHT: { light: "#0d9488", dark: "#0d9488" },
  invoicedHT: { light: "#1d4ed8", dark: "#3b82f6" },
  paymentsTTC: { light: "#b45309", dark: "#d97706" },
  count: { light: "#1d4ed8", dark: "#3b82f6" },
} as const;

function ChartCard({
  testId,
  titleId,
  title,
  children,
}: {
  testId: string;
  titleId: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      aria-labelledby={titleId}
      className="min-w-0 rounded-xl border bg-card p-3"
    >
      <h3 id={titleId} className="mb-2 text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

function MonthlyChart({
  data,
  locale,
  t,
}: {
  data: DashboardMonthlyPoint[];
  locale: UiLocale;
  t: (key: string) => string;
}) {
  const config = {
    completedHT: { label: t("completedHT"), theme: SERIES.completedHT },
    invoicedHT: { label: t("invoicedHT"), theme: SERIES.invoicedHT },
    paymentsTTC: { label: t("paymentsTTC"), theme: SERIES.paymentsTTC },
  } satisfies ChartConfig;
  return (
    <ChartCard
      testId="cd-chart-monthly"
      titleId="cd-chart-monthly-title"
      title={t("monthlyTitle")}
    >
      <div aria-hidden="true">
        <ChartContainer className={CHART_BOX} config={config}>
          <ComposedChart
            data={data}
            margin={{ left: 4, right: 8, top: 8 }}
            accessibilityLayer={false}
          >
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              minTickGap={8}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={64}
              tickFormatter={(value: number) => formatMoneyAxis(locale, value)}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  formatter={(value, name) => (
                    <span className="flex w-full justify-between gap-3">
                      <span className="text-muted-foreground">
                        {config[name as keyof typeof config]?.label ??
                          String(name)}
                      </span>
                      <span className="font-medium tabular-nums text-foreground">
                        {formatMoneyFull(locale, Number(value))}
                      </span>
                    </span>
                  )}
                />
              }
            />
            <ChartLegend
              content={
                <ChartLegendContent className="flex-wrap gap-x-3 gap-y-1 pt-2" />
              }
            />
            <Bar
              dataKey="completedHT"
              fill="var(--color-completedHT)"
              radius={[4, 4, 0, 0]}
              maxBarSize={18}
            />
            <Bar
              dataKey="invoicedHT"
              fill="var(--color-invoicedHT)"
              radius={[4, 4, 0, 0]}
              maxBarSize={18}
            />
            <Line
              dataKey="paymentsTTC"
              type="monotone"
              stroke="var(--color-paymentsTTC)"
              strokeWidth={2}
              dot={{ r: 3 }}
            />
          </ComposedChart>
        </ChartContainer>
      </div>
      {/* M08: sr-only on a wrapper; a <table> ignores the 1 px width of sr-only and widened phone layouts. */}
      <div className="sr-only">
        <table>
          <caption>{t("monthlyTitle")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("month")}</th>
              <th scope="col">{t("completedHT")}</th>
              <th scope="col">{t("invoicedHT")}</th>
              <th scope="col">{t("paymentsTTC")}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((point) => (
              <tr key={point.key}>
                <th scope="row">{point.label}</th>
                <td>{formatMoneyFull(locale, point.completedHT)}</td>
                <td>{formatMoneyFull(locale, point.invoicedHT)}</td>
                <td>{formatMoneyFull(locale, point.paymentsTTC)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ChartCard>
  );
}

function CountChart({
  testId,
  title,
  rows,
  columnLabel,
  locale,
  t,
  layout,
}: {
  testId: string;
  title: string;
  rows: Array<{ key: string; label: string; count: number }>;
  columnLabel: string;
  locale: UiLocale;
  t: (key: string) => string;
  layout: "horizontal" | "vertical";
}) {
  const config = {
    count: { label: t("projects"), theme: SERIES.count },
  } satisfies ChartConfig;
  const titleId = `${testId}-title`;
  const total = chartTotal(rows);
  return (
    <ChartCard testId={testId} titleId={titleId} title={title}>
      {total === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <div aria-hidden="true">
          <ChartContainer className={CHART_BOX} config={config}>
            {layout === "horizontal" ? (
              <BarChart
                data={rows}
                layout="vertical"
                margin={{ left: 4, right: 32, top: 4 }}
                accessibilityLayer={false}
              >
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis
                  type="category"
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  width={104}
                />
                <Bar
                  dataKey="count"
                  fill="var(--color-count)"
                  radius={[0, 4, 4, 0]}
                  maxBarSize={22}
                >
                  <LabelList
                    dataKey="count"
                    position="right"
                    className="fill-foreground"
                    fontSize={12}
                  />
                </Bar>
              </BarChart>
            ) : (
              <BarChart
                data={rows}
                margin={{ left: 4, right: 8, top: 20 }}
                accessibilityLayer={false}
              >
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  interval={0}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={32}
                  allowDecimals={false}
                />
                <Bar
                  dataKey="count"
                  fill="var(--color-count)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={40}
                >
                  <LabelList
                    dataKey="count"
                    position="top"
                    className="fill-foreground"
                    fontSize={12}
                  />
                </Bar>
              </BarChart>
            )}
          </ChartContainer>
        </div>
      )}
      {/* M08: sr-only on a wrapper; a <table> ignores the 1 px width of sr-only and widened phone layouts. */}
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">{columnLabel}</th>
              <th scope="col">{t("projects")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>{formatCount(locale, row.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ChartCard>
  );
}

export default function DashboardCharts({ charts }: DashboardChartsProps) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `construction.charts.${key}`);

  if (!charts) {
    return (
      <section data-testid="cd-charts" aria-busy="true">
        <div
          role="status"
          aria-label={t("loading")}
          className="grid gap-3 lg:grid-cols-2"
        >
          {[0, 1].map((cell) => (
            <Skeleton key={cell} className="h-[260px] rounded-xl" />
          ))}
        </div>
      </section>
    );
  }

  const statusRows = statusChartRows(charts.statusBreakdown).map((row) => ({
    key: row.status,
    label: projectStatusLabel(locale, row.status),
    count: row.count,
  }));
  const progressRows = progressChartRows(charts.progressDistribution).map(
    (row) => ({
      key: row.bucket,
      label: progressBucketLabel(row.bucket),
      count: row.count,
    }),
  );

  return (
    <section
      data-testid="cd-charts"
      className="grid min-w-0 gap-3 lg:grid-cols-2"
    >
      {charts.monthly ? (
        <div className="min-w-0 lg:col-span-2">
          <MonthlyChart data={charts.monthly} locale={locale} t={t} />
        </div>
      ) : null}
      <CountChart
        testId="cd-chart-status"
        title={t("statusTitle")}
        rows={statusRows}
        columnLabel={t("status")}
        locale={locale}
        t={t}
        layout="horizontal"
      />
      <CountChart
        testId="cd-chart-progress"
        title={t("progressTitle")}
        rows={progressRows}
        columnLabel={t("progress")}
        locale={locale}
        t={t}
        layout="vertical"
      />
    </section>
  );
}
