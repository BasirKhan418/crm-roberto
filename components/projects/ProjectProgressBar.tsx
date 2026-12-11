'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { formatPercentNumber } from '@/lib/i18n/number-format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** How far the work of a project is (0–100): a bar and the figure. */
export function ProjectProgressBar({ percent, className }: { percent: number; className?: string }) {
  const { locale } = useLocale();
  const value = Math.min(100, Math.max(0, percent));
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className="h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={translate(locale, 'projects.ui.colProgress')} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-emerald-600" style={{ width: `${value}%` }} />
      </div>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatPercentNumber(locale, value, 0)}</span>
    </div>
  );
}
