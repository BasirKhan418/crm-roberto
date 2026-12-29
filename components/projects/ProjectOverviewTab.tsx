'use client';

import Link from 'next/link';
import { ExternalLinkIcon } from 'lucide-react';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { UserAvatarStack } from '@/components/business/UserAvatarStack';
import { CustomFieldValuesList } from '@/components/custom-fields/CustomFieldValuesList';
import { ProjectKeyFigures } from '@/components/projects/ProjectKeyFigures';
import { SiteSheetCard } from '@/components/projects/SiteSheetCard';
import { AwaitingDeliveries } from '@/components/purchasing/AwaitingDeliveries';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import type { ProjectSummary } from '@/hooks/useProject';
import type { ProjectListItem } from '@/hooks/useProjects';
import { useAuthMe } from '@/hooks/useAuthMe';
import { VehicleSnapshotCard } from '@/components/vehicles/VehicleSnapshotCard';
import { RepairOrderSummary } from '@/components/garage/RepairOrderSummary';
import { showsSiteWork, usesVehicles } from '@/lib/industry/modules';
import { hasModuleActionAccess } from '@/lib/module-access';
import { formatDay, mapsUrl } from '@/lib/business-center/format';
import { countryName } from '@/lib/countries';
import { getQuoteStatusLabel, translate } from '@/lib/i18n/messages';

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

/** M03/F2: key figures and information, team, site address and summary counts (the status is in the page header). */
export function ProjectOverviewTab({
  project,
  summary,
  canViewFinancials,
}: {
  project: ProjectListItem;
  summary: ProjectSummary | null;
  canViewFinancials: boolean;
}) {
  const { locale } = useLocale();
  const { user: me } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);
  const site = (project.siteAddress ?? null) as { street?: string | null; postalCode?: string | null; city?: string | null; country?: string | null; notes?: string | null } | null;
  const maps = mapsUrl(site);
  const notSet = t('notSet');

  const counts = summary?.counts;
  return (
    <div className="space-y-4">
      <ProjectKeyFigures project={project} canViewFinancials={canViewFinancials} />
      {/* Client spec 21 Dec 2026 §3.5: the site sheet (no prices) for the site lead. */}
      {showsSiteWork(me) && hasModuleActionAccess({ role: me?.role, modulePermissions: me?.modulePermissions, moduleKey: 'progress', action: 'view' }) ? (
        <SiteSheetCard projectId={project._id} locked={project.status === 'cancelled' || project.status === 'completed'} />
      ) : null}
      {/* Client report 27 Dec 2026 UX-22: receive a delivery without leaving the overview. */}
      <AwaitingDeliveries projectId={project._id} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <section className="space-y-4 rounded-2xl border bg-card p-4 lg:col-span-2" aria-labelledby="project-key-info">
        <h2 id="project-key-info" className="text-base font-semibold">
          {t('keyInfo')}
        </h2>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Info label={t(showsSiteWork(me) ? 'projectOwner' : 'client')}>
            {project.client ? (
              <Link href={`/clients/${project.client._id}`} className="font-medium hover:text-primary">
                {project.client.name}
              </Link>
            ) : (
              notSet
            )}
          </Info>
          {project.billTo ? (
            <Info label={translate(locale, 'quoteTerms.billTo')}>
              <Link href={`/clients/${project.billTo._id}`} className="font-medium hover:text-primary" data-testid="project-bill-to">
                {project.billTo.name}
              </Link>
            </Info>
          ) : null}
          {project.architect ? (
            <Info label={translate(locale, 'quoteTerms.architect')}>
              <Link href={`/clients/${project.architect._id}`} className="font-medium hover:text-primary" data-testid="project-architect">
                {project.architect.name}
              </Link>
            </Info>
          ) : null}
          <Info label={t('manager')}>{project.supervisor?.name ?? notSet}</Info>
          {/* Garage browser re-test 19 Dec 2026 (RG3): a repair order shows its arrival / expected end / pickup
              (repair order summary below), not a second set of dates. */}
          {usesVehicles(me) ? null : (
            <>
              <Info label={t('startDate')}>{formatDay(locale, project.startDate) || notSet}</Info>
              <Info label={t('endDate')}>{formatDay(locale, project.endDate) || notSet}</Info>
            </>
          )}
          {project.budget?.amountExclTax !== undefined ? (
            <Info label={t(usesVehicles(me) ? 'budgetAmountGarage' : 'budgetAmount')}>
              {typeof project.budget?.initialExclTax === 'number' && project.budget.amendmentsExclTax ? (
                <span className="block" data-testid="project-budget-with-amendments">
                  <MoneyOrHidden euros={project.budget.contractExclTax} />
                  <span className="block text-xs text-muted-foreground">
                    {locale === 'fr' ? 'Initial' : 'Initial'} <MoneyOrHidden euros={project.budget.initialExclTax} />{' '}
                    {project.budget.amendmentsExclTax > 0 ? '+' : '−'} {locale === 'fr' ? 'avenants' : 'amendments'}{' '}
                    <MoneyOrHidden euros={Math.abs(project.budget.amendmentsExclTax)} />
                  </span>
                </span>
              ) : (
                <MoneyOrHidden euros={project.budget?.contractExclTax ?? project.budget?.amountExclTax} fallback={notSet} />
              )}
            </Info>
          ) : null}
          {project.budget?.estimatedCostExclTax !== undefined ? (
            <Info label={t('budgetCost')}>
              <MoneyOrHidden euros={project.budget.estimatedCostExclTax} fallback={t('figures.costNotDefined')} />
            </Info>
          ) : null}
          <Info label={usesVehicles(me) ? translate(locale, 'garage.repairOrder.estimatedHours') : t('budgetHours')}>{project.budget?.hours != null ? t('hoursValue', { hours: project.budget.hours }) : notSet}</Info>
          <Info label={t('tags')}>{project.tags && project.tags.length > 0 ? project.tags.join(', ') : notSet}</Info>
        </dl>
        <VehicleSnapshotCard vehicleId={project.vehicleId} snapshot={project.vehicleSnapshot} />
        {typeof project.description === 'string' && project.description ? (
          <p className="whitespace-pre-wrap text-sm text-foreground/90">{project.description}</p>
        ) : null}
        <CustomFieldValuesList entity="project" values={(project.customFields as Record<string, unknown> | undefined) ?? {}} showEmpty />
      </section>

      <div className="space-y-4">
        {usesVehicles(me) ? <RepairOrderSummary repairOrder={project.repairOrder} /> : null}
        {/* Garage report 18 Dec 2026 (FG2): the quote(s) of the repair order, one click away. */}
        {usesVehicles(me) && summary && summary.links.quotes.length > 0 ? (
          <section className="space-y-2 rounded-2xl border bg-card p-4" aria-labelledby="project-linked-quotes" data-testid="repair-order-quotes">
            <h2 id="project-linked-quotes" className="text-base font-semibold">
              {translate(locale, 'garage.repairOrder.linkedQuotes')}
            </h2>
            <ul className="space-y-1 text-sm">
              {summary.links.quotes.map((quote) => (
                <li key={String(quote._id)} className="flex items-center justify-between gap-2">
                  <Link href={`/quotes/${String(quote._id)}`} className="font-medium text-(--color-text-info) hover:underline">
                    {String(quote.quoteNumber ?? '')}
                  </Link>
                  <span className="text-xs text-muted-foreground">{getQuoteStatusLabel(locale, String(quote.status))}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className="space-y-2 rounded-2xl border bg-card p-4" aria-labelledby="project-team">
          <h2 id="project-team" className="text-base font-semibold">
            {t('team')}
          </h2>
          {(project.team ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noTeam')}</p>
          ) : (
            <>
              <UserAvatarStack people={project.team ?? []} max={6} label={t('team')} />
              <ul className="text-sm" data-testid="project-team-list">
                {(project.team ?? []).map((member) => (
                  <li key={member._id}>{member.name}</li>
                ))}
              </ul>
            </>
          )}
        </section>

        {/* Client report 24 Dec 2026 P2-03: who the works are done for. */}
        {project.generalContractor?.name ? (
          <section className="space-y-1 rounded-2xl border bg-card p-4" aria-labelledby="project-general-contractor" data-testid="project-general-contractor">
            <h2 id="project-general-contractor" className="text-base font-semibold">{translate(locale, 'quoteTerms.generalContractor')}</h2>
            <p className="text-sm font-medium">{project.generalContractor.name}</p>
            <p className="text-sm text-muted-foreground">{[project.generalContractor.contactName !== project.generalContractor.name ? project.generalContractor.contactName : null, project.generalContractor.phone, project.generalContractor.email].filter(Boolean).join(' · ')}</p>
          </section>
        ) : null}

        {/* Garage: work in the workshop, the address block only when one was entered. */}
        {!usesVehicles(me) || (site && (site.street || site.city)) ? (
        <section className="space-y-2 rounded-2xl border bg-card p-4" aria-labelledby="project-site">
          <h2 id="project-site" className="text-base font-semibold">
            {t(showsSiteWork(me) ? 'siteAddressConstruction' : 'siteAddress')}
          </h2>
          {site && (site.street || site.city) ? (
            <>
              <address className="text-sm not-italic">
                {site.street ? <span className="block">{site.street}</span> : null}
                <span className="block">{[site.postalCode, site.city].filter(Boolean).join(' ')}</span>
                {site.country ? <span className="block">{countryName(site.country, locale === 'en' ? 'en' : 'fr')}</span> : null}
              </address>
              {site.notes ? <p className="text-xs text-muted-foreground">{site.notes}</p> : null}
              {maps ? (
                <a href={maps} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary hover:underline">
                  <ExternalLinkIcon className="size-3.5" aria-hidden />
                  {t('openInMaps')}
                </a>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t('noAddress')}</p>
          )}
        </section>
        ) : null}
      </div>

      <section className="rounded-2xl border bg-card p-4 lg:col-span-3" aria-label={t('keyInfo')} data-testid="project-summary-counts">
        {counts ? (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {(['quotes', 'invoices', 'expenses', 'documents', 'openTasks', 'upcomingEvents'] as const).map((key) => (
              <div key={key} className="rounded-xl bg-muted/50 p-3">
                <dt className="text-xs text-muted-foreground">{t(`counts.${key}`)}</dt>
                <dd className="text-xl font-bold" data-testid={`project-count-${key}`}>
                  {counts[key]}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <Skeleton className="h-16 w-full" />
        )}
      </section>
      </div>
    </div>
  );
}
