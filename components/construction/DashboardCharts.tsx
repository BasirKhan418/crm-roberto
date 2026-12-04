'use client';

/**
 * M08/F6 (agent C owns this file). Placeholder registered by the lead; the page (agent B) loads it with next/dynamic
 * (ssr: false) below the fold. Contract: `charts` undefined = loading skeleton; `monthly` absent = no money chart.
 */
import type { ConstructionDashboardResponse } from '@/lib/construction/dashboard-types';

export type DashboardChartsProps = {
  charts: ConstructionDashboardResponse['charts'] | undefined;
};

export default function DashboardCharts({ charts }: DashboardChartsProps) {
  return <section data-testid="cd-charts" aria-busy={charts ? undefined : true} />;
}
