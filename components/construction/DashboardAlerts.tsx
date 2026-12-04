'use client';

/**
 * M08/F4 (agent C owns this file). Placeholder registered by the lead so the page (agent B) compiles before F4 lands.
 * Contract: `alerts` undefined = loading skeleton.
 */
import type { ConstructionDashboardResponse } from '@/lib/construction/dashboard-types';

export type DashboardAlertsProps = {
  alerts: ConstructionDashboardResponse['alerts'] | undefined;
};

export default function DashboardAlerts({ alerts }: DashboardAlertsProps) {
  return <section data-testid="cd-alerts" aria-busy={alerts ? undefined : true} />;
}
