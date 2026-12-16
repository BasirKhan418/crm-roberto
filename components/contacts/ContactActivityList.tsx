'use client';

/** One activity of a 360° profile: the linked records, what is going on first and then the previous ones. */
import Link from 'next/link';
import type { ReactNode } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import { PoStatusBadge } from '@/components/purchase-orders/po-badges';
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge';
import { TenderStatusBadge } from '@/components/tenders/TenderStatusBadge';
import { TicketStatusBadge } from '@/components/tickets/ticket-status-badge';
import { Badge } from '@/components/ui/badge';
import EmptyState from '@/components/ui/EmptyState';
import { InvoiceStatusBadge } from '@/components/ui/InvoiceStatusBadge';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { StatusBadge, type QuoteStatus } from '@/components/ui/StatusBadge';
import type { OverviewList, OverviewRow, OverviewSection } from '@/lib/contacts/overview';
import { getExpensePaymentStatusLabel } from '@/lib/expenses/labels';
import type { ExpensePaymentStatus } from '@/lib/expenses/constants';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import type { PurchaseOrderStatus } from '@/lib/materials/constants';
import type { ProjectStatusValue } from '@/lib/projects/status';
import type { TaskStatus } from '@/lib/tasks/constants';
import type { TenderStatus } from '@/lib/tenders/constants';
import type { TicketStatus } from '@/lib/tickets/constants';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

const intlLocale = (locale: TranslationLocale) => (locale === 'fr' ? 'fr-FR' : 'en-GB');

export function OverviewStatus({ section, row }: { section: OverviewSection; row: OverviewRow }) {
  const { locale } = useLocale();
  if (!row.status) return null;
  switch (section) {
    case 'tenders':
      return <TenderStatusBadge status={row.status as TenderStatus} />;
    case 'projects':
      return <ProjectStatusBadge status={row.status as ProjectStatusValue} step={row.step} />;
    case 'tasks':
      return <TaskStatusBadge status={row.status as TaskStatus} />;
    case 'planning':
      return <Badge variant="secondary">{translate(locale, row.kind === 'assignment' ? `planning.ui.roles.${row.status}` : `calendar.types.${row.status}`)}</Badge>;
    case 'quotes':
      return <StatusBadge status={row.status as QuoteStatus} />;
    case 'invoices':
      return <InvoiceStatusBadge status={row.status as Parameters<typeof InvoiceStatusBadge>[0]['status']} locale={locale} />;
    case 'purchaseOrders':
      return <PoStatusBadge locale={locale} status={row.status as PurchaseOrderStatus} />;
    case 'expenses':
      return <Badge variant="outline">{getExpensePaymentStatusLabel(row.status as ExpensePaymentStatus, locale)}</Badge>;
    case 'tickets':
      return <TicketStatusBadge status={row.status as TicketStatus} locale={locale} />;
    case 'documents':
      return <Badge variant="secondary">{translate(locale, `documents.categories.${row.status}`)}</Badge>;
  }
}

/** "12 déc. 2026", "14 déc. 2026, 09:00 – 10:30", "1 déc. 2026 – 20 déc. 2026", "… · échéance 31 déc. 2026". */
export function overviewDates(section: OverviewSection, row: OverviewRow, locale: TranslationLocale): string {
  // Luxembourg wall time, like the calendar and the planning (whatever the viewer's time zone).
  const day = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', year: 'numeric', timeZone: BUSINESS_TIME_ZONE });
  const time = new Intl.DateTimeFormat(intlLocale(locale), { hour: '2-digit', minute: '2-digit', timeZone: BUSINESS_TIME_ZONE });
  const start = row.date ? new Date(row.date) : null;
  const end = row.endDate ? new Date(row.endDate) : null;
  if (section === 'planning' && start && end && !row.allDay && day.format(start) === day.format(end)) {
    return `${day.format(start)}, ${time.format(start)} – ${time.format(end)}`;
  }
  if (section === 'projects' || section === 'planning') {
    const parts = [start, end].filter((value): value is Date => value !== null).map((value) => day.format(value));
    return [...new Set(parts)].join(' – ');
  }
  const deadline = end ? translate(locale, section === 'purchaseOrders' ? 'contacts.deliveryOn' : 'contacts.dueOn', { date: day.format(end) }) : null;
  return [start ? day.format(start) : null, deadline].filter(Boolean).join(' · ');
}

function ActivityRow({ section, row }: { section: OverviewSection; row: OverviewRow }) {
  const { locale } = useLocale();
  const className =
    'flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3 shadow-sm transition-colors hover:border-primary/50 hover:bg-secondary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between sm:px-4';
  // Being the client of a project needs no label on the client's own profile; the other relations do.
  const relations = (row.relations ?? []).filter((relation) => relation !== 'client' || (row.relations ?? []).length > 1);
  const content = (
    <>
      <span className="min-w-0">
        <span className="block wrap-break-word text-sm font-semibold">{row.title || translate(locale, `contacts.sections.${section}`)}</span>
        {row.detail ? <span className="block wrap-break-word text-xs text-muted-foreground">{row.detail}</span> : null}
        <span className="mt-0.5 block text-xs text-muted-foreground">{overviewDates(section, row, locale)}</span>
      </span>
      <span className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
        {relations.map((relation) => (
          <Badge key={relation} variant="outline">{translate(locale, `contacts.relations.${relation}`)}</Badge>
        ))}
        <OverviewStatus section={section} row={row} />
        {row.amountCents !== undefined ? <PriceDisplay cents={row.amountCents} className="text-sm font-semibold tabular-nums" /> : null}
      </span>
    </>
  );
  return row.external ? (
    <a href={row.href} target="_blank" rel="noopener noreferrer" className={className} data-testid="contact-activity-row">{content}</a>
  ) : (
    <Link href={row.href} className={className} data-testid="contact-activity-row">{content}</Link>
  );
}

export function ContactActivityList({ section, list, action }: { section: OverviewSection; list: OverviewList; action?: ReactNode }) {
  const { locale } = useLocale();
  const planning = section === 'planning';
  const groups =
    section === 'documents'
      ? [{ key: 'all', label: null, rows: list.items }]
      : [
          { key: 'current', label: translate(locale, planning ? 'contacts.upcoming' : 'contacts.current'), rows: list.items.filter((row) => row.current) },
          { key: 'previous', label: translate(locale, planning ? 'contacts.past' : 'contacts.previous'), rows: list.items.filter((row) => !row.current) },
        ];
  // The next appointment comes first; everything else is listed from the most recent.
  if (planning) groups[0].rows = [...groups[0].rows].reverse();
  return (
    <div className="space-y-5" data-testid={`contact-activity-${section}`}>
      {action ? <div className="flex flex-wrap justify-end gap-2">{action}</div> : null}
      {list.items.length === 0 ? <EmptyState message={translate(locale, 'contacts.nothing')} /> : null}
      {groups.filter((group) => group.rows.length > 0).map((group) => (
        <section key={group.key} className="space-y-2" data-testid={`contact-activity-${section}-${group.key}`}>
          {group.label ? (
            <h3 className="text-sm font-semibold text-muted-foreground">
              {group.label} <span className="font-normal">({group.rows.length})</span>
            </h3>
          ) : null}
          <ul className="space-y-2">
            {group.rows.map((row) => (
              <li key={`${row.kind ?? section}-${row._id}`}>
                <ActivityRow section={section} row={row} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {list.total > list.items.length ? <p className="text-xs text-muted-foreground">{translate(locale, 'contacts.shownOf', { count: list.items.length, total: list.total })}</p> : null}
    </div>
  );
}
