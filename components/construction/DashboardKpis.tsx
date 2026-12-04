'use client';

/**
 * M08/F3 (agent C owns this file). Placeholder registered by the lead so the page (agent B) compiles before F3 lands.
 * Contract: `kpis` undefined = loading skeleton; `onAction` lets a tile filter / sort / scroll the page.
 */
import type { DashboardKpis as DashboardKpisData } from '@/lib/construction/dashboard-types';

export type KpiAction = 'active' | 'upcoming' | 'delayed' | 'team' | 'notInvoiced' | 'contract' | 'completed' | 'invoiced' | 'payments' | 'outstanding';

export type DashboardKpisProps = {
  kpis: DashboardKpisData | undefined;
  onAction: (action: KpiAction) => void;
};

export default function DashboardKpis({ kpis }: DashboardKpisProps) {
  return <section data-testid="cd-kpis" aria-busy={kpis ? undefined : true} />;
}
