'use client';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { ProjectProgressBar } from '@/components/projects/ProjectProgressBar';
import { useLocale } from '@/components/providers/locale-provider';
import { useProjectProfitability } from '@/hooks/useProfitability';
import type { ProjectListItem } from '@/hooks/useProjects';
import { formatProfitabilityPercent } from '@/lib/profitability/format';
import { translate } from '@/lib/i18n/messages';

/** Progress, cost budget used, projected and actual margin of a project, at the top of its overview. Each figure shows only when it exists. */
export function ProjectKeyFigures({ project, canViewFinancials }: { project: ProjectListItem; canViewFinancials: boolean }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projects.ui.${key}`);
  const { profitability } = useProjectProfitability(canViewFinancials ? project._id : null);
  const figures: Array<{ key: string; label: string; value: React.ReactNode; hint?: React.ReactNode }> = [];

  if (project.progressPercent !== undefined) {
    figures.push({ key: 'progress', label: t('colProgress'), value: <ProjectProgressBar percent={project.progressPercent} className="pt-1" /> });
  }
  if (profitability) {
    const costDefined = profitability.estimatedCost !== null;
    // A cancelled project has no forecast: only its actual margin stays.
    const cancelled = project.status === 'cancelled';
    if (!cancelled) figures.push({
      key: 'budget',
      label: t('figures.budgetUsed'),
      value: costDefined ? formatProfitabilityPercent(locale, profitability.budgetUsedPct) : t('figures.costNotDefined'),
      hint: costDefined ? (
        <>
          <MoneyOrHidden euros={profitability.totalCost} /> / <MoneyOrHidden euros={profitability.estimatedCost} />
        </>
      ) : null,
    });
    // Client list 23 Dec 2026 §5: the projected and the actual margin are two figures.
    for (const [key, margin, percent] of [
      ['projected-margin', profitability.projectedMargin, profitability.projectedMarginPct],
      ['margin', profitability.margin, profitability.marginPct],
    ] as const) {
      if (cancelled && key === 'projected-margin') continue;
      figures.push({
        key,
        label: t(key === 'margin' ? 'figures.actualMargin' : 'figures.projectedMargin'),
        value: <MoneyOrHidden euros={margin} fallback="–" className={margin !== null && margin < 0 ? 'text-destructive' : undefined} />,
        hint: percent !== null ? formatProfitabilityPercent(locale, percent) : key === 'margin' ? t(profitability.invoiced ? 'figures.noCostYet' : 'figures.notInvoiced') : null,
      });
    }
  }
  if (figures.length === 0) return null;

  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="project-key-figures">
      {figures.map((figure) => (
        <div key={figure.key} className="rounded-2xl border bg-card p-4" data-testid={`project-figure-${figure.key}`}>
          <dt className="text-xs font-medium text-muted-foreground">{figure.label}</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{figure.value}</dd>
          {figure.hint ? <dd className="text-xs text-muted-foreground">{figure.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
