'use client';

/**
 * Client functional test report 16 Dec 2026, missing feature « Menu Avoirs »: all the company's credit notes in one place
 * (they were only reachable from each invoice). Search, period, totals, links to the credit note, its invoice and project.
 */
import { useRef, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { SearchIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/input';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buildKey } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import type { CreditNoteList } from '@/db/repository/credit-notes';

const TEXT = {
  en: {
    title: 'Credit notes',
    subtitle: 'Every credit note issued, with the invoice it cancels or reduces.',
    search: 'Number, client or reason',
    from: 'From',
    to: 'To',
    number: 'No.',
    date: 'Date',
    client: 'Client',
    invoice: 'Invoice',
    project: 'Project',
    reason: 'Reason',
    excl: 'Excl. VAT',
    incl: 'Incl. VAT',
    total: (n: number) => `${n} credit note${n === 1 ? '' : 's'}`,
    sum: 'Total',
    empty: 'No credit notes',
    emptyBody: 'Credit notes are created from an invoice (Actions › Credit note).',
    loadError: 'The credit notes could not be loaded.',
    previous: 'Previous',
    next: 'Next',
    page: (page: number, pages: number) => `Page ${page} of ${pages}`,
  },
  fr: {
    title: 'Avoirs',
    subtitle: 'Tous les avoirs émis, avec la facture qu’ils annulent ou réduisent.',
    search: 'Numéro, client ou motif',
    from: 'Du',
    to: 'Au',
    number: 'N°',
    date: 'Date',
    client: 'Client',
    invoice: 'Facture',
    project: 'Chantier',
    reason: 'Motif',
    excl: 'HT',
    incl: 'TTC',
    total: (n: number) => `${n} avoir${n > 1 ? 's' : ''}`,
    sum: 'Total',
    empty: 'Aucun avoir',
    emptyBody: 'Un avoir se crée depuis une facture (Actions › Avoir).',
    loadError: 'Les avoirs n’ont pas pu être chargés.',
    previous: 'Précédent',
    next: 'Suivant',
    page: (page: number, pages: number) => `Page ${page} sur ${pages}`,
  },
} as const;

const PAGE_SIZE = 25;

/** A credit note reduces what is owed: its stored (positive) amount is shown negative. */
function Negative({ cents }: { cents: number }) {
  return cents > 0 ? <>−&nbsp;<PriceDisplay cents={cents} /></> : <PriceDisplay cents={0} />;
}

export default function CreditNotesPage() {
  const { locale } = useLocale();
  const t = TEXT[locale === 'en' ? 'en' : 'fr'];
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [debounced, setDebounced] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSearch = (value: string) => {
    setSearch(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setDebounced(value.trim());
      setPage(1);
    }, 300);
  };
  const key = buildKey('/api/invoices/credit-notes', { search: debounced || undefined, from: from || undefined, to: to || undefined, page, limit: PAGE_SIZE });
  const { data, error, isLoading } = useSWR<{ success: boolean; data: CreditNoteList }>(key, fetchJson);
  const list = data?.data;
  const pages = list ? Math.max(1, Math.ceil(list.total / list.limit)) : 1;
  const dateFormat = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });

  return (
    <CrmShell title={t.title}>
      <section className="space-y-5" data-testid="credit-notes-page">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder={t.search}
              aria-label={t.search}
              className="h-10 pl-9"
            />
          </div>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t.from}
            <Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} className="h-10" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t.to}
            <Input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} className="h-10" />
          </label>
        </div>

        {error ? <p className="text-sm text-destructive">{t.loadError}</p> : null}

        {list && list.total === 0 ? (
          <EmptyState message={`${t.empty}. ${t.emptyBody}`} />
        ) : (
          <div className="overflow-x-auto rounded-xl border" tabIndex={0} role="region" aria-label={t.title}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.number}</TableHead>
                  <TableHead>{t.date}</TableHead>
                  <TableHead>{t.client}</TableHead>
                  <TableHead>{t.invoice}</TableHead>
                  <TableHead>{t.project}</TableHead>
                  <TableHead>{t.reason}</TableHead>
                  <TableHead className="text-right">{t.excl}</TableHead>
                  <TableHead className="text-right">{t.incl}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && !list ? (
                  <TableRow><TableCell colSpan={8} className="h-20 text-center text-muted-foreground">…</TableCell></TableRow>
                ) : null}
                {list?.items.map((note) => (
                  <TableRow key={note._id} data-testid="credit-note-row">
                    <TableCell className="whitespace-nowrap font-medium">
                      <Link href={`/invoices/${note._id}`} className="hover:underline">{note.number}</Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{note.date ? dateFormat.format(new Date(note.date)) : '—'}</TableCell>
                    <TableCell className="min-w-32 max-w-48 whitespace-normal">{note.clientName ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {note.invoice ? <Link href={`/invoices/${note.invoice._id}`} className="hover:underline">{note.invoice.number ?? '—'}</Link> : '—'}
                    </TableCell>
                    {/* Browser test 17 Dec 2026: long project names and reasons wrap so the amounts stay on screen. */}
                    <TableCell className="min-w-40 max-w-64 whitespace-normal">
                      {note.project ? <Link href={`/projects/${note.project._id}`} className="hover:underline">{note.project.number} · {note.project.name}</Link> : '—'}
                    </TableCell>
                    <TableCell className="min-w-32 max-w-56 whitespace-normal break-words" title={note.reason ?? undefined}>{note.reason ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-right"><Negative cents={note.totalExcludingTax} /></TableCell>
                    <TableCell className="whitespace-nowrap text-right font-medium"><Negative cents={note.totalIncludingTax} /></TableCell>
                  </TableRow>
                ))}
                {list && list.total > 0 ? (
                  <TableRow className="bg-muted/40 font-semibold">
                    <TableCell colSpan={6}>{t.sum} · {t.total(list.total)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right"><Negative cents={list.sums.totalExcludingTax} /></TableCell>
                    <TableCell className="whitespace-nowrap text-right"><Negative cents={list.sums.totalIncludingTax} /></TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
        )}

        {list && pages > 1 ? (
          <div className="flex items-center justify-end gap-2 text-sm">
            <span className="text-muted-foreground">{t.page(page, pages)}</span>
            <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t.previous}</Button>
            <Button type="button" variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t.next}</Button>
          </div>
        ) : null}
      </section>
    </CrmShell>
  );
}
