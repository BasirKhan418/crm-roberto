'use client';
/**
 * Test report v3 I1 / I10: for building trades the dashboard opens with the Pilotage chantiers indicators (same API,
 * same figures as /construction: « Chantiers en cours », « Réalisé non facturé »…). A tile opens the Pilotage page.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import DashboardKpis from '@/components/construction/DashboardKpis';
import { useLocale } from '@/components/providers/locale-provider';
import { useConstructionDashboard } from '@/hooks/useConstructionDashboard';
import { translate } from '@/lib/i18n/messages';

export default function ConstructionKpisBlock() {
  const router = useRouter();
  const { locale } = useLocale();
  const { data, error } = useConstructionDashboard('');
  if (error) return null;
  return (
    <section className="space-y-2" data-testid="dashboard-construction-kpis">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{translate(locale, 'construction.nav')}</h2>
        <Link href="/construction" className="text-sm font-medium text-primary hover:underline">
          {translate(locale, 'construction.openDashboard')}
        </Link>
      </div>
      <DashboardKpis kpis={data?.kpis} upcomingDays={data?.filters.upcomingDays} statuses={data?.filters.status} onAction={() => router.push('/construction')} />
    </section>
  );
}
