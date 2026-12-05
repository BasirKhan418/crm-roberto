'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Activity, ChevronDown, ChevronLeft, ChevronRight, Clock3, Download, FileClock, Gauge, KeyRound, LayoutTemplate, RefreshCw, Settings2, ShieldAlert, ShieldCheck, Users } from 'lucide-react';
import { toast } from 'sonner';

import { getAuditActionLabel, getAuditDescription, getAuditSecondaryBadge, getAuditTargetLabel } from '@/lib/audit-log-presenter';
import { getCompanyFeatureLabel, getCompanyStatusLabel, getConnectionEventLabel, getConnectionEventMeta, getUserAccountStatusLabel } from '@/lib/admin-presenters';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button, buttonVariants } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { CompanyQuotasCard } from '@/components/usage/company-quotas-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useLocale } from '@/components/providers/locale-provider';
import { ApplyTemplateDialog } from '@/components/admin/commercial/ApplyTemplateDialog';
import { CompanyExportCard } from '@/components/admin/company-export/CompanyExportCard';
import { EffectiveModulesCard, LicenceCard } from '@/components/admin/commercial/LicenceCard';
import { commercialMessages } from '@/components/admin/commercial/messages';
import { useAdminModules, useAdminPlans, useAdminSubscriptionDetail } from '@/hooks/useAdminCommercial';
import { localizeServerMessage } from "@/lib/i18n/client-locale";

type CompanyDetailPayload = {
  company: {
    _id: string;
    name: string;
    slug: string;
    status: 'active' | 'suspended';
    ownerUserId?: { name?: string; email?: string } | null;
    featureFlags: Record<string, boolean>;
  };
  users: Array<{ _id: string; name?: string; email: string; role?: string; account_status?: string }>;
  auditLogs: Array<{ _id: string; action: string; entityType: string; entityId?: string; fieldName?: string | null; source?: string | null; newValue?: unknown; performedAt?: string; performedBy?: { name?: string; email?: string } | null }>;
  auditPagination: PaginationMeta;
  connectionLogs: Array<{ _id: string; eventType: string; ipAddress?: string | null; deviceLabel?: string | null; role?: string | null; createdAt?: string; userId?: { name?: string; email?: string; role?: string } | null }>;
  connectionPagination: PaginationMeta;
};

type PaginationMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

const LOG_LIMIT = 8;
const emptyPagination: PaginationMeta = { page: 1, limit: LOG_LIMIT, total: 0, totalPages: 0 };

const messages = {
  en: {
    eyebrow: 'Company workspace',
    refresh: 'Refresh',
    featureFlags: 'Feature access',
    companyUsers: 'Users',
    auditLogs: 'Activity log',
    connectionLogs: 'Connection log',
    companyOverview: 'Status',
    auditDescription: 'Recent business actions for this company.',
    connectionDescription: 'Recent sign-in and access activity for this company.',
    usersDescription: 'Assigned users and current account state.',
    featureDescription: 'Enable or disable platform modules for this company.',
    activeUsers: 'Active users',
    activeModules: 'Active modules',
    owner: 'Owner',
    slug: 'Slug',
    showing: 'showing',
    of: 'of',
    previous: 'Previous',
    next: 'Next',
    page: 'Page',
    noAuditLogs: 'No audit activity recorded yet for this company.',
    noConnectionLogs: 'No connection activity recorded yet for this company.',
    noUsers: 'No users are assigned to this company yet.',
    changedArea: 'Changed area',
    source: 'Source',
    notRecorded: 'not recorded',
    saveFlags: 'Save flags',
    saveSuccess: 'Feature flags updated.',
    saveError: 'Failed to update feature flags.',
    statusSuccess: 'Company status updated.',
    statusError: 'Failed to update company status.',
    loadError: 'Failed to load company.',
    suspend: 'Suspend company',
    activate: 'Activate company',
    cancel: 'Cancel',
    proceed: 'Proceed',
    companyFallback: 'Company',
    system: 'System',
    sections: 'Company sections',
    tabLicence: 'Licence & modules',
    tabOptions: 'Options & quotas',
    tabUsers: 'Users',
    tabActivity: 'Activity',
    tabExport: 'Data export',
    confirmSuspendTitle: (name: string) => `Suspend ${name}?`,
    confirmSuspendText: 'All of its users are signed out at once and can no longer sign in, until the company is activated again. Its data is kept.',
    confirmActivateTitle: (name: string) => `Activate ${name}?`,
    confirmActivateText: 'Its users can sign in again straight away, with the modules of its licence.',
  },
  fr: {
    eyebrow: 'Espace entreprise',
    refresh: 'Actualiser',
    featureFlags: 'Fonctionnalités',
    companyUsers: 'Utilisateurs',
    auditLogs: 'Journal d’activité',
    connectionLogs: 'Journal de connexion',
    companyOverview: 'Statut',
    auditDescription: 'Dernières actions métier enregistrées pour cette entreprise.',
    connectionDescription: 'Historique récent des connexions et accès pour cette entreprise.',
    usersDescription: 'Utilisateurs rattachés et état actuel de leur compte.',
    featureDescription: 'Activez ou désactivez les modules disponibles pour cette entreprise.',
    activeUsers: 'Utilisateurs actifs',
    activeModules: 'Modules actifs',
    owner: 'Propriétaire',
    slug: 'Slug',
    showing: 'affichage',
    of: 'sur',
    previous: 'Précédent',
    next: 'Suivant',
    page: 'Page',
    noAuditLogs: 'Aucune activité métier enregistrée pour cette entreprise.',
    noConnectionLogs: 'Aucune activité de connexion enregistrée pour cette entreprise.',
    noUsers: 'Aucun utilisateur rattaché à cette entreprise.',
    changedArea: 'Zone modifiée',
    source: 'Source',
    notRecorded: 'non renseigné',
    saveFlags: 'Enregistrer les modifications',
    saveSuccess: 'Fonctionnalités mises à jour.',
    saveError: 'Échec de la mise à jour des fonctionnalités.',
    statusSuccess: 'Statut de l’entreprise mis à jour.',
    statusError: 'Échec de la mise à jour du statut.',
    loadError: 'Échec du chargement de l’entreprise.',
    suspend: 'Suspendre l’entreprise',
    activate: 'Réactiver l’entreprise',
    cancel: 'Annuler',
    proceed: 'Confirmer',
    companyFallback: 'Entreprise',
    system: 'Système',
    sections: 'Sections de l’entreprise',
    tabLicence: 'Licence et modules',
    tabOptions: 'Options et quotas',
    tabUsers: 'Utilisateurs',
    tabActivity: 'Activité',
    tabExport: 'Export des données',
    confirmSuspendTitle: (name: string) => `Suspendre ${name} ?`,
    confirmSuspendText: 'Tous ses utilisateurs sont déconnectés immédiatement et ne peuvent plus se connecter tant que l’entreprise n’est pas réactivée. Ses données sont conservées.',
    confirmActivateTitle: (name: string) => `Réactiver ${name} ?`,
    confirmActivateText: 'Ses utilisateurs peuvent se reconnecter immédiatement, avec les modules de sa licence.',
  },
} as const;

function toneClass(tone: 'green' | 'red' | 'amber' | 'blue' | 'slate') {
  if (tone === 'green') return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300';
  if (tone === 'red') return 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300';
  if (tone === 'amber') return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300';
  if (tone === 'blue') return 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300';
  return 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300';
}

function formatDateTime(value?: string, locale: 'en' | 'fr' = 'en') {
  if (!value) return locale === 'fr' ? 'Date indisponible' : 'Date not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return locale === 'fr' ? 'Date indisponible' : 'Date not recorded';
  return date.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function PaginationControls({
  label,
  pagination,
  loading,
  previousLabel,
  nextLabel,
  pageLabel,
  showingLabel,
  ofLabel,
  onPageChange,
}: {
  label: string;
  pagination: PaginationMeta;
  loading: boolean;
  previousLabel: string;
  nextLabel: string;
  pageLabel: string;
  showingLabel: string;
  ofLabel: string;
  onPageChange: (page: number) => void;
}) {
  const start = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const end = Math.min(pagination.page * pagination.limit, pagination.total);
  const hasPrevious = pagination.page > 1;
  const hasNext = pagination.totalPages > 0 && pagination.page < pagination.totalPages;

  return (
    <div className="flex flex-col gap-2 border-t border-slate-200/70 pt-3 text-sm text-muted-foreground dark:border-slate-800/70 sm:flex-row sm:items-center sm:justify-between">
      <span>{label}: {showingLabel} {start}-{end} {ofLabel} {pagination.total}</span>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" className="h-9 rounded-full" disabled={loading || !hasPrevious} onClick={() => onPageChange(pagination.page - 1)}>
          <ChevronLeft className="size-4" />
          {previousLabel}
        </Button>
        <span className="min-w-20 text-center text-xs font-medium text-slate-500">{pageLabel} {pagination.totalPages === 0 ? 0 : pagination.page} / {pagination.totalPages}</span>
        <Button type="button" variant="outline" size="sm" className="h-9 rounded-full" disabled={loading || !hasNext} onClick={() => onPageChange(pagination.page + 1)}>
          {nextLabel}
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function MetricCard({ title, value, icon: Icon }: { title: string; value: number | string; icon: typeof Users }) {
  return (
    <Card className="overflow-hidden rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
      <CardContent className="flex items-center gap-3 p-3 sm:p-4">
        <div className="hidden rounded-xl bg-blue-50 p-2 text-blue-700 ring-1 ring-blue-100 sm:block dark:bg-blue-950/40 dark:text-blue-300 dark:ring-blue-900/60">
          <Icon className="size-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs">{title}</p>
          <p className="truncate text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl dark:text-slate-50">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}

const TABS = ['licence', 'options', 'users', 'activity', 'export'] as const;
type CompanyTab = (typeof TABS)[number];

export default function AdminCompanyDetailPage() {
  const params = useParams<{ id: string }>();
  const { locale } = useLocale();
  const t = messages[locale];
  const tc = commercialMessages[locale];
  const companyId = typeof params?.id === 'string' ? params.id : '';
  // M09/F4: licence (subscription) detail + catalogue for the Licence / Effective modules cards.
  const licence = useAdminSubscriptionDetail(companyId || null);
  const { plans } = useAdminPlans();
  const { modules } = useAdminModules();
  const [templateOpen, setTemplateOpen] = useState(false);
  // The open section is kept in the URL (?tab=), so a reload or a shared link opens the same one.
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const [tab, setTab] = useState<CompanyTab>(TABS.includes(requestedTab as CompanyTab) ? (requestedTab as CompanyTab) : 'licence');
  // Keep the open tab visible in the tab bar (it scrolls sideways on phones); only the bar scrolls, not the page.
  const tabBarRef = useRef<HTMLDivElement>(null);
  const changeTab = (value: string) => {
    if (!TABS.includes(value as CompanyTab)) return;
    setTab(value as CompanyTab);
    const url = new URL(window.location.href);
    if (value === 'licence') url.searchParams.delete('tab');
    else url.searchParams.set('tab', value);
    window.history.replaceState(null, '', url.pathname + url.search);
  };

  const [data, setData] = useState<CompanyDetailPayload | null>(null);
  const [auditPage, setAuditPage] = useState(1);
  const [connectionPage, setConnectionPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState(false);
  const hasData = Boolean(data);
  useEffect(() => {
    const bar = tabBarRef.current;
    const active = bar?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (!bar || !active || bar.scrollWidth <= bar.clientWidth) return;
    bar.scrollTo({ left: Math.max(0, active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2), behavior: 'smooth' });
  }, [tab, hasData]);

  const loadCompany = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const query = new URLSearchParams({
        auditPage: String(auditPage),
        auditLimit: String(LOG_LIMIT),
        connectionPage: String(connectionPage),
        connectionLimit: String(LOG_LIMIT),
      });
      const response = await fetch(`/api/admin/companies/${companyId}?${query.toString()}`, { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as { success?: boolean; data?: CompanyDetailPayload; message?: string } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(localizeServerMessage(payload?.message || t.loadError));
      }
      setData(payload.data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.loadError);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [auditPage, companyId, connectionPage, t.loadError]);

  useEffect(() => {
    void loadCompany();
  }, [loadCompany]);

  const activeUsers = useMemo(() => data?.users.filter((user) => user.account_status === 'active').length ?? 0, [data?.users]);
  const activeModules = useMemo(() => Object.values(data?.company.featureFlags || {}).filter(Boolean).length, [data?.company.featureFlags]);
  const ownerLabel = data?.company.ownerUserId?.name || data?.company.ownerUserId?.email || '-';

  async function updateStatus() {
    if (!data) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/admin/companies/${data.company._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: data.company.status === 'active' ? 'suspended' : 'active' }),
      });
      const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(localizeServerMessage(payload?.message || t.statusError));
      }
      toast.success(t.statusSuccess);
      setConfirmStatus(false);
      await Promise.all([loadCompany(), licence.mutate()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.statusError);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <AlertDialog open={confirmStatus} onOpenChange={(open) => { if (!saving) setConfirmStatus(open); }}>
        <AlertDialogContent data-testid="company-status-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {data?.company.status === 'active' ? t.confirmSuspendTitle(data?.company.name ?? '') : t.confirmActivateTitle(data?.company.name ?? '')}
            </AlertDialogTitle>
            <AlertDialogDescription>{data?.company.status === 'active' ? t.confirmSuspendText : t.confirmActivateText}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction
              className={data?.company.status === 'active' ? buttonVariants({ variant: 'destructive' }) : undefined}
              disabled={saving}
              onClick={(event) => {
                // Stay open while the change is saved; updateStatus closes it once it succeeded.
                event.preventDefault();
                void updateStatus();
              }}
              data-testid="company-status-confirm-action"
            >
              {data?.company.status === 'active' ? t.suspend : t.activate}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {data ? (
        <ApplyTemplateDialog
          companyId={data.company._id}
          open={templateOpen}
          onOpenChange={setTemplateOpen}
          onApplied={() => {
            setTemplateOpen(false);
            void loadCompany();
          }}
          locale={locale}
          t={tc}
        />
      ) : null}

      <div className="space-y-6">
        <div className="flex flex-col gap-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between dark:border-slate-800/70 dark:bg-slate-950/40">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300">
                <ShieldCheck className="size-3.5" />
                {t.eyebrow}
              </span>
              {data ? (
                <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${toneClass(data.company.status === 'active' ? 'green' : 'red')}`}>
                  {getCompanyStatusLabel(data.company.status, locale)}
                </span>
              ) : null}
            </div>
            <h1 className="truncate font-heading text-2xl font-bold tracking-tight text-foreground">{data?.company.name || t.companyFallback}</h1>
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <div className="flex min-w-0 gap-1">
                <dt>{t.slug}:</dt>
                <dd className="truncate font-mono text-xs leading-5 text-slate-700 dark:text-slate-300">{data?.company.slug || '-'}</dd>
              </div>
              <div className="flex min-w-0 gap-1">
                <dt>{t.owner}:</dt>
                <dd className="truncate text-slate-700 dark:text-slate-300">{ownerLabel}</dd>
              </div>
            </dl>
          </div>
          <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 sm:flex sm:flex-wrap lg:justify-end">
            <Button variant="outline" className="h-10 rounded-full px-3" onClick={() => void Promise.all([loadCompany(), licence.mutate()])} disabled={loading}>
              <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
              {t.refresh}
            </Button>
            {data ? (
              <Button variant="outline" className="h-10 rounded-full px-3" onClick={() => setTemplateOpen(true)} data-testid="apply-template-open">
                <LayoutTemplate className="size-4" />
                <span className="truncate">{tc.template.action}</span>
              </Button>
            ) : null}
            {data ? (
              <Button className="h-10 rounded-full px-4 min-[480px]:col-span-2" variant={data.company.status === 'active' ? 'destructive' : 'default'} onClick={() => setConfirmStatus(true)} disabled={saving}>
                {data.company.status === 'active' ? t.suspend : t.activate}
              </Button>
            ) : null}
          </div>
        </div>

        {loading && !data ? (
          <div className="space-y-3">
            <Skeleton className="h-40 rounded-xl" />
            <Skeleton className="h-40 rounded-xl" />
          </div>
        ) : data ? (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <MetricCard title={t.companyOverview} value={getCompanyStatusLabel(data.company.status, locale)} icon={ShieldAlert} />
            <MetricCard title={t.companyUsers} value={data.users.length} icon={Users} />
            <MetricCard title={t.activeUsers} value={activeUsers} icon={Users} />
            <MetricCard title={t.activeModules} value={activeModules} icon={Settings2} />
          </div>
        ) : null}

        {loading && !data ? null : data ? (
          <Tabs value={tab} onValueChange={changeTab} className="gap-4">
            {/* One row that scrolls sideways on narrow screens instead of wrapping. */}
            <div ref={tabBarRef} className="no-scrollbar relative -mx-1 overflow-x-auto px-1">
              <TabsList aria-label={t.sections} className="h-auto! w-max min-w-full justify-start gap-1 rounded-xl p-1 sm:min-w-0">
              <TabsTrigger value="licence" className="h-9 flex-none gap-1.5 rounded-lg px-3">
                <KeyRound className="size-4" aria-hidden="true" />
                {t.tabLicence}
              </TabsTrigger>
              <TabsTrigger value="options" className="h-9 flex-none gap-1.5 rounded-lg px-3">
                <Gauge className="size-4" aria-hidden="true" />
                {t.tabOptions}
              </TabsTrigger>
              <TabsTrigger value="users" className="h-9 flex-none gap-1.5 rounded-lg px-3">
                <Users className="size-4" aria-hidden="true" />
                {t.tabUsers} <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{data.users.length}</span>
              </TabsTrigger>
              <TabsTrigger value="activity" className="h-9 flex-none gap-1.5 rounded-lg px-3">
                <Activity className="size-4" aria-hidden="true" />
                {t.tabActivity}
              </TabsTrigger>
              <TabsTrigger value="export" className="h-9 flex-none gap-1.5 rounded-lg px-3">
                <Download className="size-4" aria-hidden="true" />
                {t.tabExport}
              </TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value="licence" className="space-y-4">
              {/* M09/F4: licence editor + resolved entitlements (above the legacy feature flags). */}
              <LicenceCard
                companyId={data.company._id}
                detail={licence.detail}
                isLoading={licence.isLoading}
                error={licence.error}
                onRetry={() => void licence.mutate()}
                plans={plans}
                modules={modules}
                onSaved={async () => {
                  await Promise.all([licence.mutate(), loadCompany()]);
                }}
                locale={locale}
                t={tc}
              />
              <EffectiveModulesCard detail={licence.detail} modules={modules} locale={locale} t={tc} />

              {/* M09/F4: the pre-M09 feature toggle card, kept read only behind a collapsed section. */}
              <details className="group rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40" data-testid="legacy-flags">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                  {tc.legacy.summary}
                  <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <Card className="rounded-2xl border-0 bg-transparent shadow-none">
                  <CardHeader>
                    <CardTitle className="font-heading text-xl">{t.featureFlags}</CardTitle>
                    <CardDescription>{tc.legacy.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {Object.entries(data.company.featureFlags).map(([key, enabled]) => (
                      <div key={key} className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-3 dark:border-slate-800/70 dark:bg-slate-900/30">
                        <div className="flex items-center gap-2">
                          <span className={`size-2 rounded-full ${enabled ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          <span id={`legacy-flag-${key}`} className="text-sm font-medium text-slate-900 dark:text-slate-50">{getCompanyFeatureLabel(key, locale)}</span>
                        </div>
                        <Switch checked={enabled} disabled aria-labelledby={`legacy-flag-${key}`} />
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </details>
            </TabsContent>

            <TabsContent value="options">
              {/* M06/F5: paid chat options, quotas and current-month usage. */}
              <CompanyQuotasCard companyId={data.company._id} onSaved={() => void loadCompany()} />
            </TabsContent>

            <TabsContent value="users">
              <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
                <CardHeader>
                  <CardTitle className="font-heading text-xl">{t.companyUsers}</CardTitle>
                  <CardDescription>{t.usersDescription}</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-2 lg:grid-cols-2">
                  {data.users.length > 0 ? data.users.map((user) => (
                    <div key={user._id} className="min-w-0 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-sm dark:border-slate-800/70 dark:bg-slate-900/30">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="font-medium text-slate-950 dark:text-slate-50">{user.name || user.email}</div>
                        <Badge variant={user.account_status === 'active' ? 'default' : 'destructive'} className="rounded-full">{getUserAccountStatusLabel(user.account_status, locale)}</Badge>
                        <Badge variant="outline" className="rounded-full">{user.role || t.notRecorded}</Badge>
                      </div>
                      <div className="mt-1 truncate text-muted-foreground">{user.email}</div>
                    </div>
                  )) : <div className="rounded-xl border border-dashed lg:col-span-2 border-slate-200 p-4 text-sm text-muted-foreground dark:border-slate-800">{t.noUsers}</div>}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="activity" className="grid items-start gap-4 xl:grid-cols-2">
              <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 font-heading text-xl"><Activity className="size-5 text-blue-600" />{t.auditLogs}</CardTitle>
                  <CardDescription>{t.auditDescription}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {data.auditLogs.length > 0 ? data.auditLogs.map((log) => {
                    const actor = log.performedBy?.name || log.performedBy?.email || t.system;
                    const action = getAuditActionLabel(log.action, locale);
                    const target = getAuditTargetLabel(log, locale);
                    const secondaryBadge = getAuditSecondaryBadge(log);
                    return (
                      <div key={log._id} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-sm dark:border-slate-800/70 dark:bg-slate-900/30">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 font-medium text-slate-950 dark:text-slate-50">
                              <span>{actor} {action} {target}</span>
                              {secondaryBadge ? <Badge variant="outline" className="rounded-full">{secondaryBadge}</Badge> : null}
                            </div>
                            <div className="text-muted-foreground">{getAuditDescription(log, locale)}</div>
                          </div>
                          <div className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="size-3.5" />{formatDateTime(log.performedAt, locale)}</div>
                        </div>
                      </div>
                    );
                  }) : <div className="rounded-xl border border-dashed border-slate-200 p-4 text-sm text-muted-foreground dark:border-slate-800">{t.noAuditLogs}</div>}
                  <PaginationControls
                    label={t.auditLogs}
                    pagination={data.auditPagination || emptyPagination}
                    loading={loading}
                    previousLabel={t.previous}
                    nextLabel={t.next}
                    pageLabel={t.page}
                    showingLabel={t.showing}
                    ofLabel={t.of}
                    onPageChange={setAuditPage}
                  />
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 font-heading text-xl"><FileClock className="size-5 text-emerald-600" />{t.connectionLogs}</CardTitle>
                  <CardDescription>{t.connectionDescription}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {data.connectionLogs.length > 0 ? data.connectionLogs.map((log) => {
                    const event = getConnectionEventMeta(log.eventType, locale);
                    return (
                      <div key={log._id} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-sm dark:border-slate-800/70 dark:bg-slate-900/30">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="font-medium text-slate-950 dark:text-slate-50">{event.title}</div>
                              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${toneClass(event.tone)}`}>{getConnectionEventLabel(log.eventType, locale)}</span>
                            </div>
                            <div className="text-muted-foreground">{event.description}</div>
                            <div className="text-muted-foreground">{log.userId?.name || log.userId?.email || '-'} • {log.deviceLabel || log.ipAddress || t.notRecorded}</div>
                          </div>
                          <div className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="size-3.5" />{formatDateTime(log.createdAt, locale)}</div>
                        </div>
                      </div>
                    );
                  }) : <div className="rounded-xl border border-dashed border-slate-200 p-4 text-sm text-muted-foreground dark:border-slate-800">{t.noConnectionLogs}</div>}
                  <PaginationControls
                    label={t.connectionLogs}
                    pagination={data.connectionPagination || emptyPagination}
                    loading={loading}
                    previousLabel={t.previous}
                    nextLabel={t.next}
                    pageLabel={t.page}
                    showingLabel={t.showing}
                    ofLabel={t.of}
                    onPageChange={setConnectionPage}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="export">
              {/* M10/F1: Super Admin per-company data export (GDPR-style ZIP). */}
              <CompanyExportCard companyId={data.company._id} locale={locale} />
            </TabsContent>
          </Tabs>
        ) : null}
      </div>
    </>
  );
}