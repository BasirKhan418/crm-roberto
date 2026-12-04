'use client';

/** M10/F1: status badge of a company export (text never uses opacity, 00-GROUND-RULES §5 contrast trap). */
import { Loader2 } from 'lucide-react';

import { translate } from '@/lib/i18n/messages';
import type { ExportUiStatus } from '@/lib/exports/export-ui';
import { cn } from '@/lib/utils';

const TONES: Record<ExportUiStatus, string> = {
  queued: 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
  running: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200',
  ready: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200',
  failed: 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200',
  expired: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200',
};

export function ExportStatusBadge({ status, locale }: { status: ExportUiStatus; locale: 'en' | 'fr' }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium', TONES[status] ?? TONES.queued)}
      data-testid="admin-company-export-status"
      data-status={status}
    >
      {status === 'queued' || status === 'running' ? <Loader2 className="size-3 animate-spin" aria-hidden="true" /> : null}
      {translate(locale, `adminCompanyExport.status.${status}`)}
    </span>
  );
}
