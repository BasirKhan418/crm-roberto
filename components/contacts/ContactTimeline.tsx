'use client';

/** Timeline of a contact: notes, interactions and linked records in one list, the most recent first. */
import Link from 'next/link';
import { useState, type ReactNode } from 'react';

import { ClockIcon, PencilIcon, Trash2Icon } from 'lucide-react';

import { OverviewStatus, overviewDates } from '@/components/contacts/ContactActivityList';
import { INTERACTION_COLORS, INTERACTION_DOT_COLORS, INTERACTION_ICONS, type InteractionItem } from '@/components/contacts/interactions';
import type { NoteItem } from '@/components/contacts/ProfileNotes';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import type { ContactOverview, OverviewRow, OverviewSection } from '@/lib/contacts/overview';
import { translate } from '@/lib/i18n/messages';
import { labelColon } from '@/lib/i18n/punctuation';
import { cn } from '@/lib/utils';

export type TimelineEntry = { key: string; date: Date; node: ReactNode };

const PAGE = 30;

export function ContactTimeline({ entries, empty }: { entries: TimelineEntry[]; empty: string }) {
  const { locale } = useLocale();
  const [shown, setShown] = useState(PAGE);
  if (entries.length === 0) return <EmptyState message={empty} />;
  const sorted = [...entries].sort((a, b) => b.date.getTime() - a.date.getTime());
  return (
    <div className="space-y-4">
      <ol className="relative ml-2 space-y-0 border-l border-border/50" data-testid="contact-timeline">
        {sorted.slice(0, shown).map((entry) => (
          <li key={entry.key} className="mb-6 ml-4">
            {entry.node}
          </li>
        ))}
      </ol>
      {sorted.length > shown ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setShown((count) => count + PAGE)} data-testid="contact-timeline-more">
          {translate(locale, 'contacts.showMore')} ({sorted.length - shown})
        </Button>
      ) : null}
    </div>
  );
}

/** One entry: coloured dot and edge, what it is, title, date, then the details. */
export function TimelineCard({ dot, edge, badge, badgeClass, title, date, actions, children }: { dot: string; edge: string; badge: ReactNode; badgeClass?: string; title: ReactNode; date: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <span className={cn('absolute -left-1.5 mt-1.5 size-3 rounded-full border border-border', dot)} />
      <div className={cn('rounded-lg border border-l-4 border-border/70 p-4', edge)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className={cn('inline-flex items-center gap-1 rounded bg-background/60 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground', badgeClass)}>{badge}</span>
            <h3 className="wrap-break-word text-sm font-semibold">{title}</h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{date}</span>
            {actions}
          </div>
        </div>
        {children}
      </div>
    </>
  );
}

function FollowUp({ date, dateFormatter }: { date: string; dateFormatter: Intl.DateTimeFormat }) {
  const { locale } = useLocale();
  return (
    <p className="mt-2 flex items-center gap-1 text-xs text-sky-700 dark:text-sky-400">
      <ClockIcon className="size-3" />
      {translate(locale, 'contacts.notePanel.followUp')}
      {labelColon(locale)} {dateFormatter.format(new Date(date))}
    </p>
  );
}

export function TimelineNote({ note, dateFormatter, onEdit }: { note: NoteItem; dateFormatter: Intl.DateTimeFormat; onEdit: () => void }) {
  const { locale } = useLocale();
  return (
    <TimelineCard
      dot="bg-emerald-400"
      edge="border-l-emerald-400 bg-emerald-50/60 dark:bg-emerald-950/20"
      badge={translate(locale, 'contacts.notePanel.badge')}
      badgeClass="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
      title={note.title}
      date={dateFormatter.format(new Date(note.createdAt))}
      actions={
        <Button type="button" variant="ghost" size="icon-sm" onClick={onEdit} aria-label={translate(locale, 'contacts.notePanel.edit')}>
          <PencilIcon className="size-3.5" />
        </Button>
      }
    >
      <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{note.description}</p>
      {note.followUpDate ? <FollowUp date={note.followUpDate} dateFormatter={dateFormatter} /> : null}
    </TimelineCard>
  );
}

export function TimelineInteraction({ interaction, dateFormatter, onDelete }: { interaction: InteractionItem; dateFormatter: Intl.DateTimeFormat; onDelete: () => void }) {
  const { locale } = useLocale();
  return (
    <TimelineCard
      dot={INTERACTION_DOT_COLORS[interaction.type]}
      edge={INTERACTION_COLORS[interaction.type]}
      badge={<>{INTERACTION_ICONS[interaction.type]} {translate(locale, `contacts.interactionForm.types.${interaction.type}`)}</>}
      title={interaction.title}
      date={dateFormatter.format(new Date(interaction.date))}
      actions={
        <Button type="button" variant="ghost" size="icon-sm" onClick={onDelete} aria-label={translate(locale, 'contacts.interactionForm.remove')}>
          <Trash2Icon className="size-3.5" />
        </Button>
      }
    >
      {interaction.notes ? <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{interaction.notes}</p> : null}
      {interaction.followUpDate ? <FollowUp date={interaction.followUpDate} dateFormatter={dateFormatter} /> : null}
    </TimelineCard>
  );
}

const SECTION_COLORS: Record<OverviewSection, { dot: string; edge: string }> = {
  tenders: { dot: 'bg-fuchsia-400', edge: 'border-l-fuchsia-400 bg-fuchsia-50/40 dark:bg-fuchsia-950/20' },
  projects: { dot: 'bg-indigo-400', edge: 'border-l-indigo-400 bg-indigo-50/40 dark:bg-indigo-950/20' },
  tasks: { dot: 'bg-cyan-400', edge: 'border-l-cyan-400 bg-cyan-50/40 dark:bg-cyan-950/20' },
  planning: { dot: 'bg-sky-400', edge: 'border-l-sky-400 bg-sky-50/40 dark:bg-sky-950/20' },
  quotes: { dot: 'bg-blue-400', edge: 'border-l-blue-400 bg-blue-50/40 dark:bg-blue-950/20' },
  invoices: { dot: 'bg-rose-400', edge: 'border-l-rose-400 bg-rose-50/40 dark:bg-rose-950/20' },
  purchaseOrders: { dot: 'bg-orange-400', edge: 'border-l-orange-400 bg-orange-50/40 dark:bg-orange-950/20' },
  expenses: { dot: 'bg-amber-400', edge: 'border-l-amber-400 bg-amber-50/40 dark:bg-amber-950/20' },
  tickets: { dot: 'bg-teal-400', edge: 'border-l-teal-400 bg-teal-50/40 dark:bg-teal-950/20' },
  documents: { dot: 'bg-slate-400', edge: 'border-l-slate-400 bg-slate-50/40 dark:bg-slate-900/20' },
};

function TimelineRecord({ section, row, label }: { section: OverviewSection; row: OverviewRow; label: string }) {
  const { locale } = useLocale();
  const { dot, edge } = SECTION_COLORS[section];
  const title = row.title || label;
  return (
    <TimelineCard
      dot={dot}
      edge={edge}
      badge={label}
      title={
        row.external ? (
          <a href={row.href} target="_blank" rel="noopener noreferrer" className="hover:underline">{title}</a>
        ) : (
          <Link href={row.href} className="hover:underline">{title}</Link>
        )
      }
      date={overviewDates(section, row, locale)}
    >
      {row.detail ? <p className="mt-1 text-sm text-muted-foreground">{row.detail}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <OverviewStatus section={section} row={row} />
        {row.amountCents !== undefined ? <PriceDisplay cents={row.amountCents} className="text-xs font-semibold" /> : null}
      </div>
    </TimelineCard>
  );
}

/**
 * The linked records as timeline entries. `skip` leaves out what the page already shows in its own way; people planned
 * on a site stay in the planning tab (one line per person and day would hide the rest).
 */
export function overviewTimeline(overview: ContactOverview | undefined, sections: ReadonlyArray<OverviewSection>, label: (section: OverviewSection) => string, skip: (section: OverviewSection, row: OverviewRow) => boolean = () => false): TimelineEntry[] {
  return sections.flatMap((section) =>
    (overview?.[section]?.items ?? [])
      .filter((row) => row.date && row.kind !== 'assignment' && !skip(section, row))
      .map((row) => ({ key: `${section}-${row._id}`, date: new Date(row.date!), node: <TimelineRecord section={section} row={row} label={label(section)} /> }))
  );
}
