'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';

import { Link2Icon, Loader2Icon, UnlinkIcon } from 'lucide-react';
import { toast } from 'sonner';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import type { ProjectSummary } from '@/hooks/useProject';
import type { ProjectListItem } from '@/hooks/useProjects';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type LinkType = 'quote' | 'invoice' | 'expense';
type Row = Record<string, unknown>;

/** Display label of a linked record (number, else supplier reference / note, else its date). */
export function linkLabel(locale: 'en' | 'fr', type: LinkType | 'client_attachment', row: Row): string {
  if (type === 'quote') return String(row.quoteNumber ?? '');
  // Client report 18 Dec 2026 (I8): a draft shows « Brouillon », never its technical placeholder number.
  if (type === 'invoice') return row.status === 'draft' || String(row.invoiceNumber ?? '').startsWith('DRAFT-') ? (locale === 'fr' ? 'Brouillon' : 'Draft') : String(row.invoiceNumber ?? '');
  if (type === 'client_attachment') return String(row.fileName ?? '');
  const text = [row.supplierRef, row.notes].find((value) => typeof value === 'string' && value.trim());
  return text ? String(text) : translate(locale, 'projects.ui.links.expenseFallback', { date: formatDay(locale, row.expenseDate as string) });
}

function rowHref(type: LinkType, row: Row): string {
  if (type === 'quote') return `/quotes/${row._id}`;
  if (type === 'invoice') return `/invoices/${row._id}`;
  return `/expenses?expense=${row._id}`;
}

function candidatesUrl(type: LinkType, clientId: string): string {
  if (type === 'quote') return `/api/quotes?clientId=${clientId}&limit=50`;
  if (type === 'invoice') return `/api/invoices?clientId=${clientId}&limit=50`;
  return '/api/expenses?limit=50&sortBy=expenseDate&sortOrder=desc';
}

function LinkExistingDialog({
  open,
  onOpenChange,
  project,
  types,
  onLinked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: ProjectListItem;
  types: LinkType[];
  onLinked: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.links.${key}`, vars);
  const [type, setType] = useState<LinkType>(types[0] ?? 'quote');
  const [busy, setBusy] = useState<string | null>(null);
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const clientId = String(project.clientId);
  const { data, error } = useSWR<{ data?: Row[]; items?: Row[] }>(open ? candidatesUrl(type, clientId) : null, fetchJson, { revalidateOnFocus: false });
  const failed = Boolean(error);
  const rows: Row[] | null = data
    ? (data.data ?? data.items ?? []).filter((row) => {
        if (row.projectId || linkedIds.includes(String(row._id))) return false;
        if (type === 'expense') return !row.clientId || String(row.clientId) === clientId;
        return true;
      })
    : null;

  async function link(row: Row) {
    const id = String(row._id);
    setBusy(id);
    const result = await sendBusinessRequest(`/api/projects/${project._id}/links`, 'POST', { type, id });
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('linked', { label: linkLabel(locale, type, row) }));
    setLinkedIds((prev) => [...prev, id]);
    await onLinked();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg" data-testid="project-link-dialog">
        <DialogHeader>
          <DialogTitle>{t('dialogTitle')}</DialogTitle>
          <DialogDescription>{t('dialogDescription', { client: project.client?.name ?? '' })}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5" role="group">
          {types.map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={type === value ? 'default' : 'outline'}
              aria-pressed={type === value}
              onClick={() => setType(value)}
              data-testid={`project-link-type-${value}`}
            >
              {t(`${value}s`)}
            </Button>
          ))}
        </div>
        {failed ? (
          <p className="text-sm text-destructive">{t('loadFailed')}</p>
        ) : rows === null ? (
          <Skeleton className="h-24 w-full" />
        ) : rows.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{t('noCandidates')}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {rows.map((row) => {
              const label = linkLabel(locale, type, row);
              return (
                <li key={String(row._id)} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{label}</p>
                    <p className="text-xs text-muted-foreground">{formatDay(locale, (row.date ?? row.expenseDate) as string)}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void link(row)}
                    aria-label={t('linkLabel', { label })}
                    data-testid={`project-link-candidate-${String(row._id)}`}
                  >
                    {busy === String(row._id) ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : <Link2Icon className="size-3.5" aria-hidden />}
                    {t('link')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LinkSection({
  title,
  type,
  rows,
  amountKey,
  canEdit,
  onUnlink,
}: {
  title: string;
  type: LinkType | 'client_attachment';
  rows: Row[];
  amountKey?: string;
  canEdit: boolean;
  onUnlink: (type: LinkType | 'client_attachment', row: Row) => void;
}) {
  const { locale } = useLocale();
  return (
    <section className="space-y-2" aria-labelledby={`project-links-${type}`} data-testid={`project-links-${type}`}>
      <h3 id={`project-links-${type}`} className="text-sm font-semibold">
        {title} <span className="text-muted-foreground">({rows.length})</span>
      </h3>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{translate(locale, 'projects.ui.links.none')}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.map((row) => {
            const label = linkLabel(locale, type, row);
            const amount = amountKey ? row[amountKey] : undefined;
            // Client report I1: quote / invoice totals and expense amounts are all stored in cents.
            // Browser test 17 Dec 2026: a credit note is stored positive but reduces what is owed, so it shows negative.
            const sign = type === 'invoice' && row.invoiceKind === 'credit_note' ? -1 : 1;
            const euros = typeof amount === 'number' ? (sign * Math.abs(amount)) / 100 : undefined;
            return (
              <li key={String(row._id)} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <div className="min-w-0">
                  {type === 'client_attachment' ? (
                    <p className="truncate font-medium">{label}</p>
                  ) : (
                    <Link href={rowHref(type, row)} className="block truncate font-medium hover:text-primary">
                      {label}
                    </Link>
                  )}
                  <p className="text-xs text-muted-foreground">{formatDay(locale, (row.date ?? row.expenseDate ?? row.createdAt) as string)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <MoneyOrHidden euros={euros} className="text-xs font-semibold" />
                  {/* Garage report 18 Dec 2026 (RG16): the amounts here are excl. VAT; the lists show incl. VAT. */}
                  {typeof euros === 'number' ? <span className="text-[10px] font-medium text-muted-foreground" data-testid="project-link-amount-basis">{locale === 'fr' ? 'HT' : 'excl. VAT'}</span> : null}
                  {canEdit ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-9"
                      onClick={() => onUnlink(type, row)}
                      aria-label={translate(locale, 'projects.ui.links.unlinkLabel', { label })}
                      data-testid={`project-unlink-${String(row._id)}`}
                    >
                      <UnlinkIcon className="size-3.5" aria-hidden />
                      <span className="hidden sm:inline">{translate(locale, 'projects.ui.links.unlink')}</span>
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** M03/F2: quotes, invoices, expenses and client files linked to the project; link existing / unlink. */
export function ProjectLinksTab({
  project,
  summary,
  canEdit,
  linkableTypes,
  onChanged,
}: {
  project: ProjectListItem;
  summary: ProjectSummary | null;
  canEdit: boolean;
  linkableTypes: LinkType[];
  onChanged: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projects.ui.links.${key}`);
  const [dialogOpen, setDialogOpen] = useState(false);

  async function unlink(type: LinkType | 'client_attachment', row: Row) {
    const result = await sendBusinessRequest(`/api/projects/${project._id}/links`, 'DELETE', { type, id: String(row._id) });
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(translate(locale, 'projects.ui.links.unlinked', { label: linkLabel(locale, type, row) }));
    await onChanged();
  }

  if (!summary) return <Skeleton className="h-48 w-full rounded-2xl" />;
  const empty = ['quotes', 'invoices', 'expenses', 'attachments'].every((key) => summary.links[key as keyof ProjectSummary['links']].length === 0);

  return (
    <div className="space-y-5">
      {canEdit && linkableTypes.length > 0 ? (
        <div className="flex justify-end">
          <Button type="button" variant="outline" onClick={() => setDialogOpen(true)} data-testid="project-link-existing">
            <Link2Icon className="size-4" aria-hidden />
            {t('linkExisting')}
          </Button>
        </div>
      ) : null}
      {empty ? <EmptyState message={t('none')} /> : null}
      <div className={cn('grid grid-cols-1 gap-5 lg:grid-cols-2', empty && 'hidden')}>
        <LinkSection title={t('quotes')} type="quote" rows={summary.links.quotes} amountKey="totalExcludingTax" canEdit={canEdit} onUnlink={(type, row) => void unlink(type, row)} />
        <LinkSection title={t('invoices')} type="invoice" rows={summary.links.invoices} amountKey="totalExcludingTax" canEdit={canEdit} onUnlink={(type, row) => void unlink(type, row)} />
        <LinkSection title={t('expenses')} type="expense" rows={summary.links.expenses} amountKey="amountExclVatCents" canEdit={canEdit} onUnlink={(type, row) => void unlink(type, row)} />
        <LinkSection title={t('attachments')} type="client_attachment" rows={summary.links.attachments} canEdit={canEdit} onUnlink={(type, row) => void unlink(type, row)} />
      </div>
      {dialogOpen ? <LinkExistingDialog open={dialogOpen} onOpenChange={setDialogOpen} project={project} types={linkableTypes} onLinked={onChanged} /> : null}
    </div>
  );
}
