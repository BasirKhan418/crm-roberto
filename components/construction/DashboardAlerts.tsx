'use client';

/**
 * M08/F4: alerts panel. Two Radix tabs with count badges: Delays (overdue first, then behind schedule by gap) and
 * Materials (shortage / delivery risk by need date). Each row: severity icon + text label (never colour only),
 * project link (/projects/<id>?tab=…), short reason, relative date. On phones only the first 3 alerts of a tab show
 * until "Show all" (CSS only, the desktop always shows everything).
 * Contract: `alerts` undefined = loading skeleton.
 */
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { CircleAlert, Clock, PackageX, Truck, type LucideIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ConstructionDashboardResponse, DashboardDelayAlert, DashboardMaterialAlert } from '@/lib/construction/dashboard-types';
import {
  alertWhen,
  collapseAlerts,
  delayReason,
  formatLongDay,
  materialReason,
  sortDelayAlerts,
  sortMaterialAlerts,
  type TextDescriptor,
} from '@/lib/construction/dashboard-widgets';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type DashboardAlertsProps = {
  alerts: ConstructionDashboardResponse['alerts'] | undefined;
  /** Optional: the response's asOf, for relative dates ("Deadline in 16 days"). Without it no relative date is shown. */
  asOf?: string | null;
};

type AlertTab = 'delays' | 'materials';

const SEVERITY: Record<string, { icon: LucideIcon; tone: string }> = {
  overdue: { icon: CircleAlert, tone: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100' },
  behind: { icon: Clock, tone: 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100' },
  shortage: { icon: PackageX, tone: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100' },
  delivery_risk: { icon: Truck, tone: 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100' },
};

export default function DashboardAlerts({ alerts, asOf }: DashboardAlertsProps) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `construction.alerts.${key}`, vars);
  const [expanded, setExpanded] = useState<Record<AlertTab, boolean>>({ delays: false, materials: false });

  if (!alerts) {
    return (
      <section data-testid="cd-alerts" aria-busy="true" className="rounded-xl border bg-card p-3">
        <div role="status" aria-label={t('loading')} className="space-y-2">
          <Skeleton className="h-8 w-48" />
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-14 w-full" />
          ))}
        </div>
      </section>
    );
  }

  const delays = sortDelayAlerts(alerts.delays);
  const materials = sortMaterialAlerts(alerts.materials);
  const text = (descriptor: TextDescriptor) => t(descriptor.key, descriptor.vars);

  const renderRow = (alert: DashboardDelayAlert | DashboardMaterialAlert, testId: string, reason: TextDescriptor, extra?: string) => {
    const severity = SEVERITY[alert.kind];
    const Icon = severity.icon;
    const when = alertWhen(locale, asOf, alert);
    return (
      <div className="flex min-w-0 items-start gap-2 rounded-lg border bg-card p-2.5" data-testid={testId} data-kind={alert.kind}>
        <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold', severity.tone)}>
          <Icon className="size-3.5" aria-hidden="true" />
          {t(`severity.${alert.kind}`)}
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <Link href={alert.href} className="block truncate font-medium text-foreground underline-offset-2 hover:underline focus-visible:underline">
            {alert.projectNumber ? `${alert.projectNumber} · ${alert.projectName}` : alert.projectName}
          </Link>
          <p className="wrap-break-word text-muted-foreground">
            {text(reason)}
            {extra ? ` · ${extra}` : ''}
          </p>
          {when ? (
            <p className="text-xs text-muted-foreground">
              <time dateTime={when.day} title={formatLongDay(locale, when.day)}>
                {text(when)}
              </time>
            </p>
          ) : null}
        </div>
      </div>
    );
  };

  const renderList = <T extends DashboardDelayAlert | DashboardMaterialAlert>(
    tab: AlertTab,
    items: T[],
    row: (alert: T) => ReactNode,
    emptyText: string
  ) => {
    if (items.length === 0) {
      return (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground" data-testid={`cd-alerts-empty-${tab}`}>
          {emptyText}
        </p>
      );
    }
    const collapsed = collapseAlerts(items, expanded[tab]);
    return (
      <>
        <ul className="space-y-2">
          {collapsed.items.map(({ item, hiddenOnMobile }) => (
            <li key={item.id} className={cn(hiddenOnMobile && 'max-md:hidden')}>
              {row(item)}
            </li>
          ))}
        </ul>
        {collapsed.hasMore ? (
          <button
            type="button"
            className="mt-2 min-h-11 w-full rounded-md border text-sm font-medium hover:bg-muted md:hidden"
            aria-expanded={expanded[tab]}
            data-testid={`cd-alerts-show-all-${tab}`}
            onClick={() => setExpanded((current) => ({ ...current, [tab]: !current[tab] }))}
          >
            {expanded[tab] ? t('showLess') : t('showAll', { count: items.length })}
          </button>
        ) : null}
      </>
    );
  };

  const badge = (count: number, tone: string) => (
    <span className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums', tone)}>{count}</span>
  );

  return (
    <section data-testid="cd-alerts" aria-labelledby="cd-alerts-title" className="rounded-xl border bg-card p-3">
      <h2 id="cd-alerts-title" className="mb-2 text-base font-semibold">
        {t('title')}
      </h2>
      <Tabs defaultValue="delays">
        <TabsList className="h-auto! w-full gap-1 p-1 sm:w-fit">
          <TabsTrigger value="delays" data-testid="cd-alerts-tab-delays" className="min-h-8 gap-2 px-3 py-1">
            {t('tabDelays')} {badge(delays.length, delays.length > 0 ? 'bg-red-700 text-white' : 'bg-muted text-foreground')}
          </TabsTrigger>
          <TabsTrigger value="materials" data-testid="cd-alerts-tab-materials" className="min-h-8 gap-2 px-3 py-1">
            {t('tabMaterials')} {badge(materials.length, materials.length > 0 ? 'bg-amber-500 text-amber-950' : 'bg-muted text-foreground')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="delays" className="mt-1">
          {renderList(
            'delays',
            delays,
            (alert) => renderRow(alert, `cd-alert-delay-${alert.projectId}`, delayReason(locale, alert)),
            t('emptyDelays')
          )}
        </TabsContent>
        <TabsContent value="materials" className="mt-1">
          {renderList(
            'materials',
            materials,
            (alert) =>
              renderRow(
                alert,
                `cd-alert-material-${alert.id}`,
                materialReason(locale, alert),
                alert.purchaseOrderNumber ? t('purchaseOrder', { number: alert.purchaseOrderNumber }) : undefined
              ),
            t('emptyMaterials')
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
