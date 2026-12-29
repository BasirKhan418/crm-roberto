'use client';

import { FileImageIcon, FileSpreadsheetIcon, FileTextIcon, Loader2Icon, ScanLineIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import type { TenderSourceType, TenderStatus } from '@/lib/tenders/constants';
import { cn } from '@/lib/utils';

const STATUS_STYLES: Record<TenderStatus, string> = {
  uploaded: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  queued: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  extracting: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  review: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  validated: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  failed: 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
  archived: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
};

export function tenderStatusLabel(locale: 'en' | 'fr', status: TenderStatus, progress = 0): string {
  return translate(locale, `tenders.statuses.${status}`, { percent: Math.max(0, Math.min(100, Math.round(progress))) });
}

type TenderBadgeStats = { itemCount?: number; issueCount?: number; rowCount?: number } | null | undefined;

/**
 * v3 I24: what the list shows for a tender. A tender read without any article is a reading failure, not "to
 * check"; a tender in review says how many lines still need a look ("À vérifier (3)"), and « Lignes vérifiées » once
 * there is none left (client report 28 Dec 2026 BUG-02).
 */
export function tenderDisplay(status: TenderStatus, stats: TenderBadgeStats, settled = false): { style: TenderStatus; key: string; vars?: Record<string, number> } | null {
  // Client report 24 Dec 2026 P3-04: nothing is « to check » on an offer the general contractor already accepted.
  if (status !== 'review' || !stats || settled) return null;
  if ((stats.itemCount ?? 0) === 0) return { style: 'failed', key: 'tenders.ui.noArticles' };
  if (stats.issueCount) return { style: 'review', key: 'tenders.ui.toCheckBadge', vars: { count: stats.issueCount } };
  return { style: 'validated', key: 'tenders.ui.checkedBadge' };
}

/** M04/F1: tender status pill (text + colour, never colour alone). "Extracting x%" while the job runs. */
export function TenderStatusBadge({
  status,
  progress = 0,
  stats,
  testId,
  className,
  settled = false,
}: {
  status: TenderStatus;
  progress?: number;
  /** v3 I24: when given, "À vérifier (n)" and "Échec de lecture" (0 articles) replace the plain review label. */
  stats?: TenderBadgeStats;
  testId?: string;
  className?: string;
  /** The offer was accepted: the badge no longer asks to check its lines. */
  settled?: boolean;
}) {
  const { locale } = useLocale();
  const running = status === 'uploaded' || status === 'queued' || status === 'extracting';
  if (settled && status === 'review') return null;
  const display = tenderDisplay(status, stats, settled);
  const noArticles = display?.key === 'tenders.ui.noArticles';
  return (
    <span
      className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', STATUS_STYLES[display?.style ?? status], className)}
      data-testid={testId}
      data-status={status}
      data-display={noArticles ? 'no_articles' : undefined}
      title={noArticles ? translate(locale, 'tenders.ui.failedHint') : undefined}
    >
      {running ? <Loader2Icon className="size-3 animate-spin" aria-hidden /> : null}
      {display ? translate(locale, display.key, display.vars) : tenderStatusLabel(locale, status, progress)}
    </span>
  );
}

const SOURCE_ICONS: Record<TenderSourceType, typeof FileTextIcon> = {
  xlsx: FileSpreadsheetIcon,
  csv: FileSpreadsheetIcon,
  docx: FileTextIcon,
  pdf_text: FileTextIcon,
  pdf_scan: ScanLineIcon,
  image: FileImageIcon,
};

/** Source type icon + text (Excel, CSV, Word, PDF, Scanned PDF, Photo). */
export function TenderSourceLabel({ sourceType, className }: { sourceType: TenderSourceType; className?: string }) {
  const { locale } = useLocale();
  const Icon = SOURCE_ICONS[sourceType];
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-xs', className)}>
      <Icon className="size-4 text-muted-foreground" aria-hidden />
      {translate(locale, `tenders.sources.${sourceType}`)}
    </span>
  );
}
