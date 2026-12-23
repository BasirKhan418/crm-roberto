'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';

import {
  AlertTriangleIcon,
  BanknoteIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  FileCheckIcon,
  FileIcon,
  FilePenLineIcon,
  HistoryIcon,
  ImageIcon,
  MessageSquareIcon,
  MessageSquareTextIcon,
  PackageCheckIcon,
  PackageMinusIcon,
  ReceiptTextIcon,
  TrendingUpIcon,
  UserCheckIcon,
  VideoIcon,
} from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { useProjectPath } from '@/hooks/useProjectPath';
import { apiMessageText } from '@/hooks/business-query';
import { formatDay } from '@/lib/business-center/format';
import { zonedTime } from '@/lib/calendar/view';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { formatQuantity, formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { auditChangeLine, stockQuantityLine, timelineIcon, type TimelineEntry, type TimelineIcon, type TimelineTarget } from '@/lib/media/ui-timeline';
import { cn } from '@/lib/utils';

const ICONS: Record<TimelineIcon, typeof ImageIcon> = {
  photo: ImageIcon,
  video: VideoIcon,
  document: FileIcon,
  comment: MessageSquareTextIcon,
  alert: AlertTriangleIcon,
  message: MessageSquareIcon,
  receipt: PackageCheckIcon,
  consumption: PackageMinusIcon,
  audit: HistoryIcon,
};

// M07/F1–F2: rows of the M07 sources (lib/projects/timeline.ts): progress entries, amendment events and
// project invoices / credit notes. Money (amendment netExclTax, invoice totalExcludingTax, cents) is only in `refs` for
// viewers with projectFinancials (the API strips it otherwise; invoices are not sent at all): shown only when present.
const M07_ICONS = { progress: TrendingUpIcon, amendment: FilePenLineIcon, invoice: ReceiptTextIcon } as const;
/** Client list 23 Dec 2026 §7: events read from the records themselves (lib/projects/timeline-events.ts). */
const EVENT_ICONS = { task: ClipboardCheckIcon, document: FileIcon, assignment: UserCheckIcon, completion: FileCheckIcon, payment: BanknoteIcon } as const;
const isEventType = (type: string): type is keyof typeof EVENT_ICONS => type in EVENT_ICONS;

function eventDetail(locale: TranslationLocale, item: TimelineEntry): string | null {
  if (item.type === 'assignment') {
    const start = refText(item.refs.startDate);
    const end = refText(item.refs.endDate);
    const days = start && end ? [...new Set([formatDay(locale, start), formatDay(locale, end)])].join(' – ') : null;
    return [refText(item.refs.personName), days].filter(Boolean).join(' · ') || null;
  }
  if (item.type === 'payment') {
    const amount = refNumber(item.refs.amountInclTax);
    return [refText(item.refs.number), amount === null ? null : centsText(locale, amount)].filter(Boolean).join(' · ') || null;
  }
  if (item.type === 'completion') {
    const version = refNumber(item.refs.version);
    return version !== null && version > 1 ? translate(locale, 'projectMedia.ui.history.version', { version }) : null;
  }
  return refText(item.refs.title);
}

type M07Type = keyof typeof M07_ICONS;
const isM07Type = (type: string): type is M07Type => type === 'progress' || type === 'amendment' || type === 'invoice';
const refText = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);
const refNumber = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const isRefId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);

function centsText(locale: TranslationLocale, cents: number): string {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

function m07TypeLabel(locale: TranslationLocale, item: TimelineEntry): string {
  if (item.type === 'progress') return translate(locale, 'progress.timeline.typeLabel');
  if (item.type === 'amendment') return translate(locale, 'amendments.timeline.typeLabel');
  return translate(locale, `billing.kind.${refText(item.refs.kind) ?? 'standard'}`);
}

function m07Detail(locale: TranslationLocale, item: TimelineEntry): string | null {
  if (item.type === 'progress') {
    const line = translate(locale, 'progress.timeline.detail', {
      number: refText(item.refs.number) ?? '',
      description: refText(item.refs.description) ?? '',
      percent: formatQuantity(locale, refNumber(item.refs.cumulativePercent)),
      quantity: formatQuantityWithUnit(locale, refNumber(item.refs.cumulativeQuantity), refText(item.refs.unit)),
    }).trim();
    return item.refs.isCorrection === true ? `${line} · ${translate(locale, 'progress.timeline.correction')}` : line;
  }
  if (item.type === 'amendment') {
    const net = refNumber(item.refs.netExclTax);
    return [refText(item.refs.number), refText(item.refs.title), net === null ? null : centsText(locale, net)].filter(Boolean).join(' · ') || null;
  }
  const stored = refNumber(item.refs.totalExcludingTax);
  // Browser test 17 Dec 2026: a credit note is stored positive but shows negative, as on its PDF.
  const total = stored === null ? null : item.refs.kind === 'credit_note' ? -Math.abs(stored) : stored;
  return [refText(item.refs.number), total === null ? null : centsText(locale, total)].filter(Boolean).join(' · ') || null;
}

/** Where an M07 row leads: the amendment page, the Progress tab, the invoice. */
function m07Target(item: TimelineEntry, projectId: string | null): TimelineTarget {
  if (item.type === 'amendment' && projectId && isRefId(item.refs.amendmentId)) return { kind: 'href', href: `/projects/${projectId}/amendments/${item.refs.amendmentId}` };
  if (item.type === 'progress' && projectId) return { kind: 'href', href: `/projects/${projectId}?tab=progress` };
  if (item.type === 'invoice' && isRefId(item.refs.invoiceId)) return { kind: 'href', href: `/invoices/${item.refs.invoiceId}` };
  return null;
}

/** Text of the item: the user's text for media / messages, a translated i18n key for stock / audit items. */
function summaryText(locale: 'en' | 'fr', item: TimelineEntry): string {
  if (item.type === 'media') {
    if (item.summary) return item.summary;
    const kind = typeof item.refs.kind === 'string' ? item.refs.kind : 'photo';
    return translate(locale, `projectMedia.ui.kinds.${kind}`);
  }
  if (item.type === 'message') return item.summary || translate(locale, 'projectMedia.ui.history.types.message');
  return apiMessageText(locale, item.summary);
}

/**
 * M06/F3: one History row: an icon per type on the vertical line, the summary, a detail line (thread, quantity,
 * audit change, media category), "name · HH:mm" (Luxembourg time) and, for media, the thumbnail. The row is a
 * button (another project tab) or a link (purchase order) when the item has a target.
 */
export function TimelineItem({ item, target: givenTarget, onOpenTab }: { item: TimelineEntry; target: TimelineTarget; onOpenTab: (tab: 'photos' | 'messages', params: Record<string, string>) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.history.${key}`, vars);
  const routeParams = useParams<{ id?: string }>();
  const path = useProjectPath();
  const m07 = isM07Type(item.type) ? item.type : null;
  const target = givenTarget ?? (m07 ? m07Target(item, typeof routeParams?.id === 'string' ? routeParams.id : null) : null);
  const icon = timelineIcon(item);
  const Icon = m07 ? M07_ICONS[m07] : isEventType(item.type) ? EVENT_ICONS[item.type] : ICONS[icon];
  // The later events of one record (sent, done…) carry their event in the id, so every row stays unique.
  const event = refText(item.refs.event);
  const testId = `timeline-item-${item.id}${event && event !== 'created' ? `-${event}` : ''}`;
  const at = new Date(item.at);
  const time = Number.isNaN(at.getTime()) ? '' : zonedTime(at);
  const thumbUrl = item.type === 'media' && typeof item.refs.thumbUrl === 'string' ? item.refs.thumbUrl : null;
  const category = item.type === 'media' && typeof item.refs.category === 'string' ? translate(locale, `projectMedia.categories.${item.refs.category}`) : null;
  const phase = item.type === 'media' && typeof item.refs.phase === 'string' ? translate(locale, `projectMedia.ui.phases.${item.refs.phase}`) : null;
  const detail = m07
    ? m07Detail(locale, item)
    : isEventType(item.type)
      ? eventDetail(locale, item)
      : item.type === 'message' && typeof item.refs.threadTitle === 'string'
        ? t('inThread', { thread: item.refs.threadTitle })
        : item.type === 'stock'
          ? stockQuantityLine(item, locale)
          : item.type === 'audit'
            ? auditChangeLine(item, { locale, stepLabel: (key) => path?.label(locale, key) ?? null })
            : [phase, category].filter(Boolean).join(' · ') || null;

  // Client report 16 Dec 2026: the day's note typed in « Avancement du jour » shows in the project history too.
  const progressNote = item.type === 'progress' ? refText(item.refs.note) : null;

  const body: ReactNode = (
    <>
      <span
        className={cn(
          'relative z-[1] flex size-9 shrink-0 items-center justify-center rounded-full border bg-background',
          icon === 'alert' ? 'border-red-700 text-red-700 dark:border-red-400 dark:text-red-400' : 'text-foreground'
        )}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-xs font-medium text-muted-foreground">{m07 ? m07TypeLabel(locale, item) : t(`types.${item.type}`)}</span>
        <span className="block text-sm font-medium break-words">{summaryText(locale, item)}</span>
        {detail ? <span className="block text-xs break-words text-muted-foreground">{detail}</span> : null}
        {progressNote ? (
          <span className="block text-xs whitespace-pre-wrap break-words text-foreground/80" data-testid={`timeline-note-${item.id}`}>
            {translate(locale, 'progress.timeline.note', { note: progressNote })}
          </span>
        ) : null}
        <span className="block text-xs text-muted-foreground">{item.actor.name || item.actor.id ? t('byline', { name: item.actor.name || t('unknownActor'), time }) : time}</span>
      </span>
      {thumbUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- presigned private thumbnail (302), explicit size, lazy
        <img src={thumbUrl} alt="" width={48} height={48} loading="lazy" decoding="async" className="size-12 shrink-0 rounded-md bg-muted object-cover" />
      ) : null}
      {target ? <ChevronRightIcon className="size-4 shrink-0 self-center text-muted-foreground" aria-hidden /> : null}
    </>
  );

  const rowClass = 'flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left';
  const interactive = 'min-h-12 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none';
  return (
    <li className="relative" data-type={item.type}>
      {target?.kind === 'href' ? (
        <Link href={target.href} className={cn(rowClass, interactive)} data-testid={testId}>
          {body}
        </Link>
      ) : target?.kind === 'tab' ? (
        <button type="button" className={cn(rowClass, interactive)} onClick={() => onOpenTab(target.tab, target.params)} data-testid={testId}>
          {body}
        </button>
      ) : (
        <div className={rowClass} data-testid={testId}>
          {body}
        </div>
      )}
    </li>
  );
}
