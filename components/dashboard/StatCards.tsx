'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangleIcon, CalendarClockIcon, FileText, FileWarning, ReceiptTextIcon, TrendingUp } from 'lucide-react';

import ErrorMessage from '@/components/ui/ErrorMessage';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { Skeleton } from '@/components/ui/skeleton';
import { useLocale } from '@/components/providers/locale-provider';
import { useConstructionDashboard } from '@/hooks/useConstructionDashboard';

interface DashboardStats {
  totalClients?: number;
  totalSuppliers?: number;
  notesThisWeek?: number;
  quotesThisMonth?: number;
  acceptedQuotesValue?: number;
  overdueFollowUps?: number;
  overdueInvoices?: number;
  acceptedNotInvoiced?: number;
  unpaidInvoices?: number;
  nextActionDate?: string | null;
}

function isAbortError(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === 'AbortError';
}

function toWholeNumber(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.trunc(parsed);
}

/**
 * Key figures of the main dashboard. Test report v3 I10: six cards so the grid has no card alone on its row (the next
 * action date is already in the smart actions), and building trades (`siteWork`) see « Réalisé non facturé » from the
 * Pilotage chantiers instead of "accepted, not invoiced" — a chantier is billed by situations, not by converting the
 * quote.
 */
export default function StatCards({ siteWork = false }: { siteWork?: boolean }) {
  const { locale } = useLocale();
  const t = {
    en: {
      loadError: 'Could not load stats.',
      acceptedValue: 'Accepted revenue',
      overdueFollowUps: 'Overdue follow-ups',
      overdueInvoices: 'Overdue invoices',
      acceptedNotInvoiced: 'Accepted, not invoiced',
      completedNotInvoiced: 'Completed, not invoiced',
      unpaidInvoices: 'Open invoices',
      aria: 'Dashboard key metrics',
      subRevenue: 'Validated deal value',
      subOverdueFollowUps: 'Needs immediate follow-up',
      subOverdueInvoices: 'Payment risk right now',
      subAcceptedNotInvoiced: 'Ready to convert to invoice',
      subCompletedNotInvoiced: 'Work done on chantiers, to invoice',
      subUnpaidInvoices: 'Awaiting full payment',
      riskLevel: 'Risk level',
      subRiskLevel: 'Overdue follow-ups and invoices',
    },
    fr: {
      loadError: 'Impossible de charger les statistiques.',
      acceptedValue: 'Chiffre accepté',
      overdueFollowUps: 'Suivis en retard',
      overdueInvoices: 'Factures en retard',
      acceptedNotInvoiced: 'Acceptés non facturés',
      completedNotInvoiced: 'Réalisé non facturé',
      unpaidInvoices: 'Factures ouvertes',
      aria: 'Indicateurs clés',
      subRevenue: 'Valeur des affaires validées',
      subOverdueFollowUps: 'Relance immédiate nécessaire',
      subOverdueInvoices: 'Risque d\'encaissement actuel',
      subAcceptedNotInvoiced: 'À convertir en facture',
      subCompletedNotInvoiced: 'Travaux réalisés sur les chantiers, à facturer',
      subUnpaidInvoices: 'En attente de paiement complet',
      riskLevel: 'Niveau de risque',
      subRiskLevel: 'Suivis et factures en retard',
    },
  }[locale];
  // Same request (SWR key) as the Pilotage block above it, so the figure is the Pilotage's own.
  const construction = useConstructionDashboard('', siteWork);
  const completedNotInvoiced = construction.data?.kpis.money?.completedNotInvoicedHT;

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadStats() {
      setLoading(true);
      try {
        setFetchError(null);
        const response = await fetch('/api/dashboard/stats', {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) throw new Error('Failed to load stats');
        const data = (await response.json()) as DashboardStats;
        setStats(data);
      } catch (caughtError) {
        if (isAbortError(caughtError) || controller.signal.aborted) return;
        setFetchError(t.loadError);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadStats();
    return () => controller.abort();
  }, [t.loadError]);

  const hasStats = stats !== null;
  const showError = Boolean(fetchError) && !hasStats;
  const priceLocale = locale === 'fr' ? 'fr-FR' : 'en-IE';
  const riskCount = toWholeNumber(stats?.overdueFollowUps) + toWholeNumber(stats?.overdueInvoices);

  const CARDS = [
    {
      label: t.acceptedValue,
      value: toWholeNumber(stats?.acceptedQuotesValue),
      type: 'currency' as const,
      subLabel: t.subRevenue,
      Icon: TrendingUp,
      border: 'border border-emerald-200/70 dark:border-emerald-900/50',
      iconBg: 'bg-emerald-50 dark:bg-emerald-950/35',
      iconColor: 'text-emerald-600 dark:text-emerald-300',
      numColor: 'text-emerald-700 dark:text-emerald-300',
      href: '/quotes?status=accepted',
    },
    {
      label: t.overdueFollowUps,
      value: toWholeNumber(stats?.overdueFollowUps),
      type: 'count' as const,
      subLabel: t.subOverdueFollowUps,
      Icon: CalendarClockIcon,
      border: 'border border-red-200/70 dark:border-red-900/50',
      iconBg: 'bg-red-50 dark:bg-red-950/35',
      iconColor: 'text-red-600 dark:text-red-300',
      numColor: 'text-red-700 dark:text-red-300',
      href: '/notes',
    },
    {
      label: t.overdueInvoices,
      value: toWholeNumber(stats?.overdueInvoices),
      type: 'count' as const,
      subLabel: t.subOverdueInvoices,
      Icon: AlertTriangleIcon,
      border: 'border border-rose-200/70 dark:border-rose-900/50',
      iconBg: 'bg-rose-50 dark:bg-rose-950/35',
      iconColor: 'text-rose-600 dark:text-rose-300',
      numColor: 'text-rose-700 dark:text-rose-300',
      href: '/invoices?status=overdue',
    },
    siteWork
      ? {
          label: t.completedNotInvoiced,
          value: toWholeNumber(completedNotInvoiced),
          type: 'currency' as const,
          subLabel: t.subCompletedNotInvoiced,
          Icon: FileWarning,
          border: 'border border-amber-200/70 dark:border-amber-900/50',
          iconBg: 'bg-amber-50 dark:bg-amber-950/35',
          iconColor: 'text-amber-600 dark:text-amber-300',
          numColor: 'text-amber-700 dark:text-amber-300',
          href: '/construction',
          pending: construction.isLoading,
          hidden: !construction.isLoading && (Boolean(construction.error) || typeof completedNotInvoiced !== 'number'),
        }
      : {
          label: t.acceptedNotInvoiced,
          value: toWholeNumber(stats?.acceptedNotInvoiced),
          type: 'count' as const,
          subLabel: t.subAcceptedNotInvoiced,
          Icon: FileText,
          border: 'border border-amber-200/70 dark:border-amber-900/50',
          iconBg: 'bg-amber-50 dark:bg-amber-950/35',
          iconColor: 'text-amber-600 dark:text-amber-300',
          numColor: 'text-amber-700 dark:text-amber-300',
          href: '/quotes?status=accepted',
        },
    {
      label: t.unpaidInvoices,
      value: toWholeNumber(stats?.unpaidInvoices),
      type: 'count' as const,
      subLabel: t.subUnpaidInvoices,
      Icon: ReceiptTextIcon,
      border: 'border border-sky-200/70 dark:border-sky-900/50',
      iconBg: 'bg-sky-50 dark:bg-sky-950/35',
      iconColor: 'text-sky-600 dark:text-sky-300',
      numColor: 'text-sky-700 dark:text-sky-300',
      href: '/invoices',
    },
    {
      label: t.riskLevel,
      value: riskCount,
      type: 'count' as const,
      subLabel: t.subRiskLevel,
      Icon: AlertTriangleIcon,
      border: 'border border-amber-200/70 dark:border-amber-900/50',
      iconBg: 'bg-amber-50 dark:bg-amber-950/35',
      iconColor: 'text-amber-600 dark:text-amber-300',
      numColor: 'text-amber-700 dark:text-amber-300',
      href: '/dashboard',
    },
  ];
  const visibleCards = CARDS.filter((card) => !('hidden' in card && card.hidden));
  // Six cards fill 2 × 3 and 3 × 2; five fill one row of five on wide screens, and the last one spans two columns below.
  const grid = visibleCards.length === 6 ? 'sm:grid-cols-2 2xl:grid-cols-3' : 'sm:grid-cols-2 2xl:grid-cols-5';

  return (
    <section className={`mb-2 grid grid-cols-1 gap-3 ${grid}`} aria-label={t.aria} data-testid="dashboard-stat-cards">
      {showError ? (
        <div className="sm:col-span-2 2xl:col-span-full">
          <ErrorMessage message={fetchError ?? undefined} />
        </div>
      ) : null}

      {visibleCards.map((card, index) => (
        <Link
          key={card.label}
          href={card.href}
          className={`rounded-2xl bg-card px-4 py-3.5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md sm:px-5 sm:py-4 ${card.border} ${visibleCards.length % 2 === 1 && index === visibleCards.length - 1 ? 'sm:col-span-2 2xl:col-span-1' : ''}`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                {card.label}
              </p>
              <div className="mt-2">
                {loading || ('pending' in card && card.pending) ? (
                  <Skeleton className="h-9 w-20" />
                ) : card.type === 'currency' ? (
                  <PriceDisplay
                    cents={card.value}
                    locale={priceLocale}
                    className={`text-3xl font-bold tabular-nums ${card.numColor}`}
                  />
                ) : (
                  <p className={`text-2xl font-bold tabular-nums sm:text-3xl ${card.numColor}`}>{card.value}</p>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">{card.subLabel}</p>
            </div>
            <div className={`shrink-0 rounded-lg p-2.5 ${card.iconBg}`}>
              <card.Icon className={`size-5 ${card.iconColor}`} strokeWidth={1.75} />
            </div>
          </div>
        </Link>
      ))}
    </section>
  );
}