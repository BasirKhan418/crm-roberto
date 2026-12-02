'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  AlertTriangleIcon,
  ChevronRightIcon,
  FileIcon,
  HistoryIcon,
  ImageIcon,
  MessageSquareIcon,
  MessageSquareTextIcon,
  PackageCheckIcon,
  PackageMinusIcon,
  VideoIcon,
} from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { apiMessageText } from '@/hooks/business-query';
import { zonedTime } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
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
export function TimelineItem({ item, target, onOpenTab }: { item: TimelineEntry; target: TimelineTarget; onOpenTab: (tab: 'photos' | 'messages', params: Record<string, string>) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.history.${key}`, vars);
  const icon = timelineIcon(item);
  const Icon = ICONS[icon];
  const at = new Date(item.at);
  const time = Number.isNaN(at.getTime()) ? '' : zonedTime(at);
  const thumbUrl = item.type === 'media' && typeof item.refs.thumbUrl === 'string' ? item.refs.thumbUrl : null;
  const category = item.type === 'media' && typeof item.refs.category === 'string' ? translate(locale, `projectMedia.categories.${item.refs.category}`) : null;
  const phase = item.type === 'media' && typeof item.refs.phase === 'string' ? translate(locale, `projectMedia.ui.phases.${item.refs.phase}`) : null;
  const detail =
    item.type === 'message' && typeof item.refs.threadTitle === 'string'
      ? t('inThread', { thread: item.refs.threadTitle })
      : item.type === 'stock'
        ? stockQuantityLine(item, locale)
        : item.type === 'audit'
          ? auditChangeLine(item)
          : [phase, category].filter(Boolean).join(' · ') || null;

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
        <span className="block text-xs font-medium text-muted-foreground">{t(`types.${item.type}`)}</span>
        <span className="block text-sm font-medium break-words">{summaryText(locale, item)}</span>
        {detail ? <span className="block text-xs break-words text-muted-foreground">{detail}</span> : null}
        <span className="block text-xs text-muted-foreground">{t('byline', { name: item.actor.name || t('unknownActor'), time })}</span>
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
        <Link href={target.href} className={cn(rowClass, interactive)} data-testid={`timeline-item-${item.id}`}>
          {body}
        </Link>
      ) : target?.kind === 'tab' ? (
        <button type="button" className={cn(rowClass, interactive)} onClick={() => onOpenTab(target.tab, target.params)} data-testid={`timeline-item-${item.id}`}>
          {body}
        </button>
      ) : (
        <div className={rowClass} data-testid={`timeline-item-${item.id}`}>
          {body}
        </div>
      )}
    </li>
  );
}
