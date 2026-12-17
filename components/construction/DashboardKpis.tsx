'use client';

/**
 * M08/F3: KPI tiles of the construction dashboard.
 * Row 1 (operational, always): active · upcoming · delayed · team assigned / absent today / available.
 * Row 2 (money, ONLY when the API sent kpis.money): contract HT · completed HT (+ ring) · invoiced HT · payments TTC ·
 * outstanding TTC · completed not yet invoiced HT (emphasised, amber when > 0). Without projectFinancials the row is not
 * rendered at all: no "€0", no lock (M08 §1).
 * Contract: `kpis` undefined = loading skeleton; every tile is a button calling `onAction`.
 */
import type { ReactNode } from 'react';
import {
  CalendarClock,
  FileSignature,
  FileWarning,
  FolderKanban,
  Hammer,
  Hourglass,
  Receipt,
  TriangleAlert,
  UserCheck,
  Users,
  UserX,
  Wallet,
} from 'lucide-react';

import { KpiProgressRing, KpiTile } from '@/components/construction/KpiTile';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import type { DashboardKpis as DashboardKpisData, DashboardStatus } from '@/lib/construction/dashboard-types';
import {
  buildKpiTiles,
  formatCount,
  formatMoneyCompact,
  formatMoneyFull,
  formatPct,
  upcomingDaysOf,
  type KpiTileAction,
  type KpiTileModel,
} from '@/lib/construction/dashboard-widgets';
import { translate } from '@/lib/i18n/messages';

export type KpiAction = KpiTileAction;

export type DashboardKpisProps = {
  kpis: DashboardKpisData | undefined;
  onAction: (action: KpiAction) => void;
  /** Optional: the upcoming horizon of the filters (label "Upcoming (≤ 30 days)"), default 30. */
  upcomingDays?: number;
  /** Optional: the tile action currently applied (rendered aria-pressed). */
  activeAction?: KpiAction | null;
  /** Client report 17 Dec 2026 (R12): the status filter (the « Marché » / « Facturé » tiles say which chantiers they cover). */
  statuses?: readonly DashboardStatus[] | null;
};

const ICON_CLASS = 'size-3.5';
const ICONS: Record<string, ReactNode> = {
  activeCount: <FolderKanban className={ICON_CLASS} />,
  upcomingCount: <CalendarClock className={ICON_CLASS} />,
  delayedCount: <TriangleAlert className={ICON_CLASS} />,
  assignedEmployees: <Users className={ICON_CLASS} />,
  absentToday: <UserX className={ICON_CLASS} />,
  available: <UserCheck className={ICON_CLASS} />,
  contractualHT: <FileSignature className={ICON_CLASS} />,
  completedHT: <Hammer className={ICON_CLASS} />,
  invoicedHT: <Receipt className={ICON_CLASS} />,
  paymentsReceivedTTC: <Wallet className={ICON_CLASS} />,
  outstandingTTC: <Hourglass className={ICON_CLASS} />,
  completedNotInvoicedHT: <FileWarning className={ICON_CLASS} />,
};

const GRID = 'grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6';

export default function DashboardKpis({ kpis, onAction, upcomingDays, activeAction, statuses }: DashboardKpisProps) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `construction.kpi.${key}`, vars);

  if (!kpis) {
    return (
      <section data-testid="cd-kpis" aria-busy="true">
        <div role="status" aria-label={t('loading')} className="space-y-2">
          {[0, 1].map((row) => (
            <div key={row} className={GRID}>
              {[0, 1, 2, 3, 4, 5].map((cell) => (
                <Skeleton key={cell} className="h-16 rounded-lg" />
              ))}
            </div>
          ))}
        </div>
      </section>
    );
  }

  const rows = buildKpiTiles(kpis, statuses);

  const renderTile = (model: KpiTileModel) => {
    const label = model.apiKey === 'upcomingCount' ? t('upcomingCount', { days: upcomingDaysOf(upcomingDays) }) : t(model.apiKey);
    const isMoney = model.kind === 'money';
    const footnotes: Array<{ key: string; text: string; testId?: string; rawValue?: number }> = [];
    if (model.scope) {
      footnotes.push({ key: 'scope', text: t(`scope.${model.scope}`), testId: `cd-kpi-${model.apiKey}-scope` });
    }
    if (model.ring !== undefined) {
      footnotes.push({ key: 'ratio', text: t('completedOfContract', { pct: formatPct(locale, model.ring * 100) }) });
    }
    if (model.footnote) {
      footnotes.push({
        key: model.footnote.apiKey,
        text: t(model.footnote.labelKey, { amount: formatMoneyCompact(locale, model.footnote.cents) }),
        testId: `cd-kpi-${model.footnote.apiKey}`,
        rawValue: model.footnote.cents,
      });
    }
    return (
      <KpiTile
        key={model.apiKey}
        testId={`cd-kpi-${model.apiKey}`}
        label={label}
        value={isMoney ? formatMoneyCompact(locale, model.value) : formatCount(locale, model.value)}
        title={isMoney ? formatMoneyFull(locale, model.value) : undefined}
        rawValue={model.value}
        variant={model.variant}
        emphasis={model.emphasis}
        icon={ICONS[model.apiKey]}
        adornment={model.ring ? <KpiProgressRing ratio={model.ring} /> : undefined}
        footnotes={footnotes}
        pressed={activeAction === undefined ? undefined : activeAction === model.action}
        onClick={() => onAction(model.action)}
      />
    );
  };

  return (
    <section data-testid="cd-kpis" aria-labelledby="cd-kpis-title" className="space-y-2">
      <h2 id="cd-kpis-title" className="sr-only">
        {t('sectionLabel')}
      </h2>
      <div role="group" aria-label={t('operationalRow')} className={GRID} data-testid="cd-kpis-operational">
        {rows.operational.map(renderTile)}
      </div>
      {rows.money ? (
        <div role="group" aria-label={t('moneyRow')} className={GRID} data-testid="cd-kpis-money">
          {rows.money.map(renderTile)}
        </div>
      ) : null}
    </section>
  );
}
