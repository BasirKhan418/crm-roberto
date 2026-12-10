'use client';

import Link from 'next/link';
import { useState } from 'react';

import { ExternalLinkIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { UserAvatarStack } from '@/components/business/UserAvatarStack';
import { CustomFieldValuesList } from '@/components/custom-fields/CustomFieldValuesList';
import { projectStatusLabel, ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { WorkflowStepControl } from '@/components/workflows/WorkflowStepControl';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { ProjectSummary } from '@/hooks/useProject';
import type { ProjectListItem, ProjectStatus } from '@/hooks/useProjects';
import { useAuthMe } from '@/hooks/useAuthMe';
import { VehicleSnapshotCard } from '@/components/vehicles/VehicleSnapshotCard';
import { showsConstruction, usesVehicles } from '@/lib/industry/modules';
import { formatDay, mapsUrl } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { allowedProjectStatuses } from '@/lib/projects/status';

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

/** M03/F2: key information, status control + workflow step, team, site address and summary counts. */
export function ProjectOverviewTab({
  project,
  summary,
  role,
  canEdit,
  onChanged,
}: {
  project: ProjectListItem;
  summary: ProjectSummary | null;
  role: string | undefined;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const { user: me } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);
  const [pending, setPending] = useState(false);
  const targets = allowedProjectStatuses(project.status, role);
  const site = (project.siteAddress ?? null) as { street?: string | null; postalCode?: string | null; city?: string | null; country?: string | null; notes?: string | null } | null;
  const maps = mapsUrl(site);
  const notSet = t('notSet');

  async function changeStatus(to: ProjectStatus) {
    setPending(true);
    const result = await sendBusinessRequest(`/api/projects/${project._id}/status`, 'POST', { to });
    setPending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('statusChanged', { status: projectStatusLabel(locale, to) }));
    await onChanged();
  }

  const counts = summary?.counts;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <section className="space-y-4 rounded-2xl border bg-card p-4 lg:col-span-2" aria-labelledby="project-key-info">
        <h2 id="project-key-info" className="text-base font-semibold">
          {t('keyInfo')}
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="project-status-select" className="text-xs">
              {t('changeStatus')}
            </Label>
            <div className="flex items-center gap-2">
              <ProjectStatusBadge status={project.status} />
              {canEdit && targets.length > 0 ? (
                <select
                  id="project-status-select"
                  data-testid="project-status-select"
                  className="h-10 rounded-md border bg-background px-2 text-sm"
                  value=""
                  disabled={pending}
                  onChange={(event) => {
                    if (event.target.value) void changeStatus(event.target.value as ProjectStatus);
                  }}
                >
                  <option value="">{t('changeStatus')}…</option>
                  {targets.map((to) => (
                    <option key={to} value={to}>
                      {projectStatusLabel(locale, to)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs text-muted-foreground">{t('noTransition')}</span>
              )}
              {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            </div>
          </div>
          <WorkflowStepControl entity="project" recordId={project._id} workflowStep={project.workflowStep} locale={locale} onChanged={onChanged} />
        </div>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Info label={t('client')}>
            {project.client ? (
              <Link href={`/clients/${project.client._id}`} className="font-medium hover:text-primary">
                {project.client.name}
              </Link>
            ) : (
              notSet
            )}
          </Info>
          <Info label={t('manager')}>{project.supervisor?.name ?? notSet}</Info>
          <Info label={t('startDate')}>{formatDay(locale, project.startDate) || notSet}</Info>
          <Info label={t('endDate')}>{formatDay(locale, project.endDate) || notSet}</Info>
          {project.budget?.amountExclTax !== undefined ? (
            <Info label={t('budgetAmount')}>
              <MoneyOrHidden euros={project.budget?.amountExclTax} fallback={notSet} />
            </Info>
          ) : null}
          <Info label={t('budgetHours')}>{project.budget?.hours != null ? t('hoursValue', { hours: project.budget.hours }) : notSet}</Info>
          {project.tags && project.tags.length > 0 ? <Info label={t('tags')}>{project.tags.join(', ')}</Info> : null}
        </dl>
        <VehicleSnapshotCard vehicleId={project.vehicleId} snapshot={project.vehicleSnapshot} />
        {typeof project.description === 'string' && project.description ? (
          <p className="whitespace-pre-wrap text-sm text-foreground/90">{project.description}</p>
        ) : null}
        <CustomFieldValuesList entity="project" values={(project.customFields as Record<string, unknown> | undefined) ?? {}} />
      </section>

      <div className="space-y-4">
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

        {/* Garage: work in the workshop, the address block only when one was entered. */}
        {!usesVehicles(me) || (site && (site.street || site.city)) ? (
        <section className="space-y-2 rounded-2xl border bg-card p-4" aria-labelledby="project-site">
          <h2 id="project-site" className="text-base font-semibold">
            {t(showsConstruction(me) ? 'siteAddressConstruction' : 'siteAddress')}
          </h2>
          {site && (site.street || site.city) ? (
            <>
              <address className="text-sm not-italic">
                {site.street ? <span className="block">{site.street}</span> : null}
                <span className="block">{[site.postalCode, site.city].filter(Boolean).join(' ')}</span>
                {site.country ? <span className="block">{site.country}</span> : null}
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
  );
}
