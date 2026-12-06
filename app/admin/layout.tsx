'use client';

import type { CSSProperties } from 'react';
import { useMemo } from 'react';
import { usePathname } from 'next/navigation';

import { AdminSidebar } from '@/components/admin-sidebar';
import { LanguageThemeToggle } from '@/components/language-theme-toggle';
import { useLocale } from '@/components/providers/locale-provider';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { WorkspaceHeader } from '@/components/workspace-header';
import { cn } from '@/lib/utils';

const adminMessages = {
  en: {
    eyebrow: 'Super admin',
    badge: 'Platform access',
    panelBadge: 'Admin panel',
    dashboard: {
      title: 'Platform dashboard',
      description: 'Operate companies, feature access, and platform activity from the same workspace framing used across the CRM.',
      tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]',
    },
    companies: {
      title: 'Companies',
      description: 'Review company health, feature exposure, and ownership at a glance before drilling into activity details.',
      tone: 'bg-[radial-gradient(circle_at_top,rgba(16,185,129,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(236,253,245,0.92))]',
    },
    logs: {
      title: 'Platform logs',
      description: 'Review admin activity, access attempts, and platform signals in a more structured operations workspace.',
      tone: 'bg-[radial-gradient(circle_at_top,rgba(244,63,94,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(255,241,242,0.92))]',
    },
    // M09/F3 + F4 (+ the F5 templates pages)
    modules: { title: 'Modules', description: 'The module catalogue: prices, trials, visibility and dependencies.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    plans: { title: 'Plans', description: 'Plans group modules with limits, prices and a trial.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    subscriptions: { title: 'Subscriptions', description: 'Every company licence: plan, status, usage and key dates.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    templates: { title: 'Industry templates', description: 'Terminology, custom fields, workflows and defaults per industry.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    commercial: { title: 'Commercial dashboard', description: 'Registrations, trials, conversions, recurring revenue, churn and consumption.', tone: 'bg-[radial-gradient(circle_at_top,rgba(16,185,129,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(236,253,245,0.92))]' },
    registrations: { title: 'Registrations', description: 'Companies that signed up from the public registration page.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    accounts: { title: 'Accounts', description: 'Find any email address, see its company and status, and recover the account.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    trialSettings: { title: 'Trial & registration', description: 'Registration mode, free trial length, modules, limits, reminders and retention.', tone: 'bg-[radial-gradient(circle_at_top,rgba(245,158,11,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(255,251,235,0.92))]' },
  },
  fr: {
    eyebrow: 'Super admin',
    badge: 'Accès plateforme',
    panelBadge: 'Panneau admin',
    dashboard: {
      title: 'Tableau plateforme',
      description: 'Pilotez les entreprises, les modules et l’activité de la plateforme dans un cadre aligné sur le CRM.',
      tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]',
    },
    companies: {
      title: 'Entreprises',
      description: 'Suivez la santé des entreprises, leurs modules actifs et leur propriétaire avant de consulter les journaux.',
      tone: 'bg-[radial-gradient(circle_at_top,rgba(16,185,129,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(236,253,245,0.92))]',
    },
    logs: {
      title: 'Journaux plateforme',
      description: 'Analysez les actions admin et les tentatives d’accès dans un espace plus clair.',
      tone: 'bg-[radial-gradient(circle_at_top,rgba(244,63,94,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(255,241,242,0.92))]',
    },
    // M09/F3 + F4 (+ the F5 templates pages)
    modules: { title: 'Modules', description: 'Le catalogue des modules : prix, essais, visibilité et dépendances.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    plans: { title: 'Formules', description: 'Les formules regroupent des modules avec des limites, des prix et un essai.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    subscriptions: { title: 'Abonnements', description: 'La licence de chaque entreprise : formule, statut, consommation et dates clés.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    templates: { title: 'Modèles métier', description: 'Terminologie, champs personnalisés, workflows et réglages par métier.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    commercial: { title: 'Tableau commercial', description: 'Inscriptions, essais, conversions, revenu récurrent, résiliations et consommation.', tone: 'bg-[radial-gradient(circle_at_top,rgba(16,185,129,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(236,253,245,0.92))]' },
    registrations: { title: 'Inscriptions', description: 'Les entreprises inscrites depuis la page d’inscription publique.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    accounts: { title: 'Comptes', description: 'Retrouvez n’importe quelle adresse e-mail, voyez son entreprise et son statut, et récupérez le compte.', tone: 'bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(241,245,249,0.96))]' },
    trialSettings: { title: 'Essai & inscription', description: 'Mode d’inscription, durée de l’essai gratuit, modules, limites, rappels et conservation.', tone: 'bg-[radial-gradient(circle_at_top,rgba(245,158,11,0.12),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.4),rgba(255,251,235,0.92))]' },
  },
} as const;

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { locale } = useLocale();
  const isAuthPage = pathname === '/admin/login' || pathname === '/admin/forgot-password';
  const t = adminMessages[locale];

  const routeMeta = useMemo(() => {
    if (pathname.startsWith('/admin/companies')) {
      return t.companies;
    }

    if (pathname.startsWith('/admin/logs')) {
      return t.logs;
    }

    if (pathname.startsWith('/admin/modules')) return t.modules;
    if (pathname.startsWith('/admin/plans')) return t.plans;
    if (pathname.startsWith('/admin/subscriptions')) return t.subscriptions;
    if (pathname.startsWith('/admin/templates')) return t.templates;
    if (pathname.startsWith('/admin/commercial')) return t.commercial;
    if (pathname.startsWith('/admin/registrations')) return t.registrations;
    if (pathname.startsWith('/admin/accounts')) return t.accounts;
    if (pathname.startsWith('/admin/trial-settings')) return t.trialSettings;

    return t.dashboard;
  }, [pathname, t]);

  if (isAuthPage) {
    return (
      <div className="flex min-h-dvh flex-col bg-background">
        {children}
      </div>
    );
  }

  return (
    <SidebarProvider
      style={
        {
          '--sidebar-width': 'calc(var(--spacing) * 70)',
          '--header-height': 'calc(var(--spacing) * 14)',
        } as CSSProperties
      }
    >
      <AdminSidebar variant="inset" />
      <SidebarInset className="overflow-hidden bg-transparent">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(59,130,246,0.10),transparent_24%),radial-gradient(circle_at_bottom_right,rgba(14,165,233,0.08),transparent_28%),linear-gradient(180deg,rgba(255,255,255,0.94),rgba(248,250,252,1))] dark:bg-[radial-gradient(circle_at_top_left,rgba(59,130,246,0.12),transparent_24%),radial-gradient(circle_at_bottom_right,rgba(14,165,233,0.10),transparent_28%),linear-gradient(180deg,rgba(2,6,23,0.94),rgba(15,23,42,1))]" />
        <div className="relative flex min-h-svh flex-1 flex-col">
          <WorkspaceHeader
            title={routeMeta.title}
            description={routeMeta.description}
            actions={
              <>
                <div className="hidden rounded-full border border-slate-200/80 bg-white/80 px-3 py-1 text-xs font-medium text-slate-600 shadow-sm dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-300 lg:inline-flex">
                  {t.panelBadge}
                </div>
                <LanguageThemeToggle className="shrink-0" />
              </>
            }
          />

          <main className="flex min-h-0 flex-1 flex-col">
            <div
              className={cn(
                '@container/main flex min-h-0 min-w-0 flex-1 flex-col gap-4 px-4 py-4 pb-[calc(1rem+var(--app-safe-area-bottom)+var(--app-keyboard-inset-height))] scroll-pb-[calc(5rem+var(--app-keyboard-inset-height))] lg:px-6 lg:py-6',
                routeMeta.tone,
              )}
            >
              <div className="relative min-w-0 overflow-x-clip rounded-[28px] border border-white/70 bg-white/90 p-3 shadow-[0_24px_80px_rgba(15,23,42,0.08)] backdrop-blur-sm dark:border-slate-800/70 dark:bg-slate-950/55 dark:shadow-[0_24px_80px_rgba(2,6,23,0.45)] sm:p-4">
                <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-slate-200/80 to-transparent dark:via-slate-700/70" />
                <div className="relative flex min-w-0 flex-col gap-4 *:min-w-0">
                  {children}
                </div>
              </div>
            </div>
          </main>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
