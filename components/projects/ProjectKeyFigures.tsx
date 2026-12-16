'use client';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { ProjectProgressBar } from '@/components/projects/ProjectProgressBar';
import { useLocale } from '@/components/providers/locale-provider';
import { useProjectProfitability } from '@/hooks/useProfitability';
import type { ProjectListItem } from '@/hooks/useProjects';
import { formatProfitabilityPercent } from '@/lib/profitability/format';
import { translate } from '@/lib/i18n/messages';

/** Progress, budget used and margin of a project, at the top of its overview. Each figure shows only when it exists. */
export function ProjectKeyFigures({ project, canViewFinancials }: { project: ProjectListItem; canViewFinancials: boolean }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projects.ui.${key}`);
  const { profitability } = useProjectProfitability(canViewFinancials ? project._id : null);
  const figures: Array<{ key: string; label: string; value: React.ReactNode; hint?: React.ReactNode }> = [];

  if (project.progressPercent !== undefined) {
    figures.push({ key: 'progress', label: t('colProgress'), value: <ProjectProgressBar percent={project.progressPercent} className="pt-1" /> });
  }
  if (profitability) {
    figures.push({
      key: 'budget',
      label: t('figures.budgetUsed'),
      value: profitability.budgetExclTax === null ? t('figures.noBudget') : formatProfitabilityPercent(locale, profitability.budgetUsedPct ?? 0),
      hint:
        profitability.budgetExclTax === null ? null : (
          <>
            <MoneyOrHidden euros={profitability.totalCost} /> / <MoneyOrHidden euros={profitability.budgetExclTax} />
          </>
        ),
    });
    figures.push({
      key: 'margin',
      label: t('figures.margin'),
      value: <MoneyOrHidden euros={profitability.margin} className={profitability.margin < 0 ? 'text-destructive' : undefined} />,
      hint: profitability.marginPct === null ? null : formatProfitabilityPercent(locale, profitability.marginPct),
    });
  }
  if (figures.length === 0) return null;

  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="project-key-figures">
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
