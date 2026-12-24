'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { ArrowDownIcon, ArrowUpIcon, CopyIcon, CheckCircle2Icon, DownloadIcon, EllipsisVerticalIcon, EyeIcon, FileTextIcon, FolderKanbanIcon, HistoryIcon, PencilIcon, SendIcon, Trash2Icon } from 'lucide-react';

import { CustomFieldCardValues, CustomFieldCells, CustomFieldHeads, useCustomFieldColumns } from '@/components/custom-fields/customFieldColumns';
import { useWorkflowStepColumn, WorkflowStepCardBadge, WorkflowStepCell, WorkflowStepHead } from '@/components/workflows/WorkflowStepColumn';
import QuoteHistoryDialog from '@/components/quotes/QuoteHistoryDialog';
import QuoteStatusSummary from '@/components/quotes/QuoteStatusSummary';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import type { QuoteStatus } from '@/components/ui/StatusBadge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { vehicleLabel } from '@/lib/vehicles/format';

export interface QuoteListItem {
  _id: string;
  quoteNumber: string;
  clientId: string;
  clientSnapshot: {
    fullName: string;
    email?: string | null;
  };
  date: string;
  totalExcludingTax?: number;
  totalVat?: number;
  totalIncludingTax: number;
  status: QuoteStatus;
  signedStatus?: 'not_signed' | 'signed';
  /** Test report C5: the project created from this quote (GET /api/quotes), billed from the project. */
  sourceProjectId?: string | null;
  /** The project the quote was made for (quote created from a project / repair order). */
  projectId?: string | null;
  convertedToInvoice?: boolean;
  invoiceId?: string | null;
  rejectionAcknowledgedAt?: string | Date | null;
  statusChangedAt?: string | null;
  subject?: string | null;
  customFields?: Record<string, unknown> | null;
  workflowStep?: string | null;
  /** Garage report 18 Dec 2026 (RG6): the vehicle of the quote. */
  vehicleId?: string | null;
  vehicleSnapshot?: { plate?: string | null; make?: string | null; model?: string | null } | null;
  /** Garage report 18 Dec 2026 (RG15): number of the invoice made from the quote (null while it is a draft). */
  invoiceNumber?: string | null;
}

interface QuoteTableProps {
  items: QuoteListItem[];
  loading: boolean;
  visibleColumns?: Partial<Record<QuoteTableColumnKey, boolean>>;
  labels: {
    quoteNumber: string;
    client: string;
    subject: string;
    date: string;
    totalIncludingTax: string;
    status: string;
    invoiceLink: string;
    actions: string;
    quickActions: string;
    view: string;
    edit: string;
    duplicate: string;
    delete: string;
    downloadPdf: string;
    lockEdit: string;
    send: string;
    sendForSignature: string;
    history: string;
    convertToInvoice: string;
    invoiced: string;
    markReviewed: string;
    markReviewing: string;
    /** Test report C5: "Create project" in the ⋮ menu of an accepted quote (construction, projects:create). */
    createProject?: string;
    openProject?: string;
    /** Label of the disabled Delete item of a signed quote or one a project was created from. */
    deleteLocked?: string;
    /** Report v3 I18: one action per state. */
    complete?: string;
    followUp?: string;
    openInvoice?: string;
    declineHandled?: string;
  };
  /** Report v3 I18: building trades show the chantier instead of the invoice link. */
  linkColumn?: 'invoice' | 'project';
  locale: 'en' | 'fr';
  formatDate: (value: string) => string;
  onDelete: (quote: QuoteListItem) => void;
  onDownload: (quote: QuoteListItem) => Promise<void>;
  onDuplicate: (quote: QuoteListItem) => Promise<void>;
  onSend: (quote: QuoteListItem) => void;
  onConvert: (quote: QuoteListItem) => void;
  /** Given when the user may create projects from quotes (construction family, projects:create). */
  onCreateProject?: (quote: QuoteListItem) => void;
  /**
   * Garage browser re-test 19 Dec 2026: a garage quote made from a repair order belongs to it, so the list offers to
   * open that order instead of creating a second one (it stays convertible to an invoice).
   */
  attachedProjectCounts?: boolean;
  onAcknowledge: (quote: QuoteListItem) => Promise<void>;
  duplicatingId?: string | null;
  acknowledgingId?: string | null;
  numberSortOrder?: 'asc' | 'desc';
  onToggleNumberSort?: () => void;
}

export type QuoteTableColumnKey = 'quoteNumber' | 'client' | 'subject' | 'date' | 'totalIncludingTax' | 'status' | 'invoiceLink';

export default function QuoteTable({ items, loading, visibleColumns, labels, linkColumn = 'invoice', locale, formatDate, onDelete, onDownload, onDuplicate, onSend, onConvert, onCreateProject, attachedProjectCounts = false, onAcknowledge, duplicatingId, acknowledgingId, numberSortOrder = 'desc', onToggleNumberSort }: QuoteTableProps) {
  const projectOf = (quote: QuoteListItem): string | null => quote.sourceProjectId ?? (attachedProjectCounts ? (quote.projectId ?? null) : null);
  const router = useRouter();
  const [historyTarget, setHistoryTarget] = useState<QuoteListItem | null>(null);
  const priceLocale = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const isVisible = (column: QuoteTableColumnKey) => visibleColumns?.[column] !== false;
  const cfColumns = useCustomFieldColumns<QuoteListItem>('quote');
  const wfColumn = useWorkflowStepColumn('quote');

  async function markSidebarItemAsRead(entityType: 'quote' | 'invoice', id: string) {
    window.dispatchEvent(new CustomEvent('sidebar-badges:mark-read', { detail: { entityType, id } }));

    try {
      await fetch('/api/sidebar/mark-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType, id }),
        keepalive: true,
      });
    } catch {
      // Navigation should still work even if the sidebar sync fails.
    }

    window.dispatchEvent(new Event('sidebar-badges:refresh'));
  }

  async function openQuote(quote: QuoteListItem) {
    await markSidebarItemAsRead('quote', quote._id);
    router.push(`/quotes/${quote._id}`);
  }

  async function openInvoice(invoiceId: string) {
    await markSidebarItemAsRead('invoice', invoiceId);
    router.push(`/invoices/${invoiceId}`);
  }

  function isNeedsReview(quote: QuoteListItem): boolean {
    return quote.status === 'rejected' && !quote.rejectionAcknowledgedAt;
  }

  function renderPrimaryAction(quote: QuoteListItem, className?: string) {
    const accepted = quote.status === 'accepted' || quote.signedStatus === 'signed';
    const isInvoiced = Boolean(quote.convertedToInvoice && quote.invoiceId);
    const canConvert = accepted && quote.signedStatus === 'signed' && !isInvoiced && !quote.sourceProjectId;
    const actionButton = (
      label: string,
      icon: React.ReactNode,
      onClick: () => void,
      action: string,
      disabled = false,
    ) => (
      <Button
        type="button"
        size="sm"
        className={className}
        disabled={disabled}
        data-testid={`quote-primary-${action}-${quote._id}`}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
      >
        {icon}
        {label}
      </Button>
    );
    const actionLink = (label: string, icon: React.ReactNode, href: string, action: string, onNavigate?: () => void) => (
      <Button type="button" size="sm" variant={action === 'view' ? 'outline' : 'default'} className={className} asChild>
        <Link
          href={href}
          data-testid={`quote-primary-${action}-${quote._id}`}
          onClick={(event) => {
            event.stopPropagation();
            if (onNavigate) {
              event.preventDefault();
              onNavigate();
            }
          }}
        >
          {icon}
          {label}
        </Link>
      </Button>
    );

    // Report v3 I18 / C11: a quote with nothing to charge is completed before it is sent.
    if (quote.status === 'draft') {
      if ((quote.totalIncludingTax ?? 0) <= 0 && labels.complete) {
        return actionLink(labels.complete, <PencilIcon className="size-3.5" />, `/quotes/${quote._id}/edit`, 'complete');
      }
      return actionButton(labels.send, <SendIcon className="size-3.5" />, () => onSend(quote), 'send');
    }
    if (quote.status === 'sent' && labels.followUp) {
      return actionButton(labels.followUp, <SendIcon className="size-3.5" />, () => onSend(quote), 'follow-up');
    }
    if (accepted) {
      const orderId = projectOf(quote);
      if (orderId && labels.openProject) {
        return actionLink(labels.openProject, <FolderKanbanIcon className="size-3.5" />, `/projects/${orderId}`, 'open-project');
      }
      if (onCreateProject && labels.createProject) {
        return actionButton(labels.createProject, <FolderKanbanIcon className="size-3.5" />, () => onCreateProject(quote), 'create-project');
      }
      if (isInvoiced && quote.invoiceId) {
        const invoiceId = quote.invoiceId;
        return actionLink(labels.openInvoice ?? labels.invoiced, <FileTextIcon className="size-3.5" />, `/invoices/${invoiceId}`, 'open-invoice', () => void openInvoice(invoiceId));
      }
      if (canConvert) {
        return actionButton(labels.convertToInvoice, <FileTextIcon className="size-3.5" />, () => onConvert(quote), 'convert');
      }
    }
    if (isNeedsReview(quote)) {
      return actionButton(
        acknowledgingId === quote._id ? labels.markReviewing : labels.markReviewed,
        <CheckCircle2Icon className="size-3.5" />,
        () => void onAcknowledge(quote),
        'acknowledge',
        acknowledgingId === quote._id,
      );
    }
    return actionLink(labels.view, <EyeIcon className="size-3.5" />, `/quotes/${quote._id}`, 'view', () => void openQuote(quote));
  }

  function renderLinkCell(quote: QuoteListItem) {
    if (linkColumn === 'project') {
      return quote.sourceProjectId && labels.openProject ? (
        <Link
          href={`/projects/${quote.sourceProjectId}`}
          className="text-sm font-medium text-(--color-text-info) hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {labels.openProject}
        </Link>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    }
    return quote.convertedToInvoice && quote.invoiceId ? (
      <Link
        href={`/invoices/${quote.invoiceId}`}
        className="text-sm font-medium text-(--color-text-info) hover:underline"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void openInvoice(quote.invoiceId!);
        }}
      >
        {quote.invoiceNumber ? <span className="font-mono" data-testid="quote-row-invoice-number">{quote.invoiceNumber}</span> : labels.invoiced}
      </Link>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  }

  function renderDeclineQuestion(quote: QuoteListItem) {
    if (!isNeedsReview(quote)) return null;
    return (
      <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400" data-testid={`quote-decline-question-${quote._id}`}>
        {labels.declineHandled ?? (locale === 'fr' ? 'Refus traité ?' : 'Decline handled?')}
      </span>
    );
  }

  function renderSecondaryActions(quote: QuoteListItem, align: 'start' | 'end' = 'end', tourTarget: 'mobile' | 'table' = 'table') {
    const canEdit = quote.status === 'draft' || quote.status === 'sent' || quote.status === 'rejected' || quote.status === 'refused';
    const canConvert =
      quote.status === 'accepted' &&
      quote.signedStatus === 'signed' &&
      !quote.convertedToInvoice &&
      !quote.invoiceId &&
      !quote.sourceProjectId;
    const accepted = quote.status === 'accepted' || quote.signedStatus === 'signed';
    const canCreateProject = Boolean(onCreateProject && labels.createProject && accepted && !projectOf(quote));
    const deleteLocked = quote.signedStatus === 'signed' || Boolean(quote.sourceProjectId) || quote.status === 'accepted';
    const moreActionsLabel = locale === 'fr' ? 'Plus d\'actions' : 'More actions';

    const isInvoiced = Boolean(quote.convertedToInvoice && quote.invoiceId);

    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-8 shrink-0"
            data-tour-quote-actions={tourTarget}
            aria-label={`${moreActionsLabel} ${quote.quoteNumber}`}
          >
            <EllipsisVerticalIcon className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-52">
          {quote.status === 'draft' ? (
            <DropdownMenuItem onSelect={() => onSend(quote)}>
              <SendIcon className="size-4" />
              {labels.sendForSignature}
            </DropdownMenuItem>
          ) : null}

          {canEdit ? (
            <DropdownMenuItem asChild>
              <Link href={`/quotes/${quote._id}/edit`}>
                <PencilIcon className="size-4" />
                {labels.edit}
              </Link>
            </DropdownMenuItem>
          ) : null}

          <DropdownMenuItem disabled={duplicatingId === quote._id} onSelect={() => void onDuplicate(quote)}>
            <CopyIcon className="size-4" />
            {labels.duplicate}
          </DropdownMenuItem>

          {canCreateProject ? (
            <DropdownMenuItem onSelect={() => onCreateProject?.(quote)} data-testid={`quote-menu-create-project-${quote._id}`}>
              <FolderKanbanIcon className="size-4" />
              {labels.createProject}
            </DropdownMenuItem>
          ) : null}

          {projectOf(quote) && labels.openProject ? (
            <DropdownMenuItem asChild>
              <Link href={`/projects/${projectOf(quote)}`}>
                <FolderKanbanIcon className="size-4" />
                {labels.openProject}
              </Link>
            </DropdownMenuItem>
          ) : null}

          {canConvert ? (
            <DropdownMenuItem onSelect={() => onConvert(quote)}>
              <FileTextIcon className="size-4" />
              {labels.convertToInvoice}
            </DropdownMenuItem>
          ) : null}

          {isInvoiced && quote.invoiceId ? (
            <DropdownMenuItem asChild>
              <Link
                href={`/invoices/${quote.invoiceId}`}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  void openInvoice(quote.invoiceId!);
                }}
              >
                <FileTextIcon className="size-4" />
                {labels.invoiced}
              </Link>
            </DropdownMenuItem>
          ) : null}

          {isNeedsReview(quote) ? (
            <DropdownMenuItem
              disabled={acknowledgingId === quote._id}
              onSelect={() => void onAcknowledge(quote)}
              className="text-orange-700 focus:bg-orange-50 focus:text-orange-700 dark:text-orange-400 dark:focus:bg-orange-950/40"
            >
              <CheckCircle2Icon className="size-4" />
              {acknowledgingId === quote._id ? labels.markReviewing : labels.markReviewed}
            </DropdownMenuItem>
          ) : null}

          <DropdownMenuItem onSelect={() => void onDownload(quote)}>
            <DownloadIcon className="size-4" />
            {labels.downloadPdf}
          </DropdownMenuItem>

          <DropdownMenuItem onSelect={() => setHistoryTarget(quote)}>
            <HistoryIcon className="size-4" />
            {labels.history}
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem variant="destructive" disabled={deleteLocked} onSelect={() => onDelete(quote)}>
            <Trash2Icon className="size-4" />
            {deleteLocked ? (labels.deleteLocked ?? labels.delete) : labels.delete}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <>
    
      <div className="space-y-2 md:hidden">
        {loading
          ? Array.from({ length: 5 }).map((_, idx) => (
              <div key={`quote-mobile-skeleton-${idx}`} className="rounded-xl border border-border/70 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-2">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <Skeleton className="h-6 w-28" />
                  <div className="flex gap-2">
                    <Skeleton className="h-8 w-16" />
                    <Skeleton className="h-8 w-8" />
                  </div>
                </div>
              </div>
            ))
          : items.map((quote) => {
              return (
              <article
                key={quote._id}
                className="cursor-pointer rounded-xl border border-border/60 bg-card shadow-xs"
                onClick={() => {
                  void openQuote(quote);
                }}
              >
           
                <div className="flex items-start justify-between gap-3 px-4 pt-4.5">
                  <div className="min-w-0">
                    {isVisible('quoteNumber') ? (
                      <p className="truncate text-sm font-semibold text-foreground">{quote.quoteNumber}</p>
                    ) : null}
                    {isVisible('client') ? (
                      <Link
                        href={`/clients/${quote.clientId}`}
                        className="mt-0.5 block truncate text-[12px] font-medium text-muted-foreground hover:text-foreground hover:underline"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {quote.clientSnapshot.fullName}
                      </Link>
                    ) : null}
                    {quote.vehicleSnapshot?.plate ? (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        <span className="font-mono">{quote.vehicleSnapshot.plate}</span>
                        {vehicleLabel(quote.vehicleSnapshot) ? ` · ${vehicleLabel(quote.vehicleSnapshot)}` : ''}
                      </p>
                    ) : null}
                    {isVisible('subject') && quote.subject ? (
                      <p className="mt-0.5 line-clamp-2 text-[12px] text-foreground/80">{quote.subject}</p>
                    ) : null}
                    {isVisible('date') ? <p className="mt-1 text-[11px] text-muted-foreground">{formatDate(quote.date)}</p> : null}
                    <div className="mt-1"><CustomFieldCardValues columns={cfColumns} row={quote} /><WorkflowStepCardBadge workflow={wfColumn} row={quote} /></div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    {isVisible('status') ? renderDeclineQuestion(quote) : null}
                    {isVisible('status') ? <QuoteStatusSummary status={quote.status} statusChangedAt={quote.statusChangedAt} locale={locale} className="items-end" /> : null}
                  </div>
                </div>

             
                <div className="flex items-center justify-between gap-3 px-4 pb-4.5 pt-3">
                  {isVisible('totalIncludingTax') ? (
                    <PriceDisplay
                      cents={quote.totalIncludingTax}
                      locale={priceLocale}
                      className="text-base font-semibold tabular-nums text-foreground"
                    />
                  ) : <span className="text-sm text-muted-foreground">{quote.quoteNumber}</span>}
                  <div className="flex items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
                    {renderPrimaryAction(quote, 'h-8 px-3 text-xs')}
                    {renderSecondaryActions(quote, 'end', 'mobile')}
                  </div>
                </div>
              </article>
            );
            })}
      </div>

      <div className="hidden overflow-hidden rounded-xl border border-border/70 bg-white md:block dark:bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {isVisible('quoteNumber') ? (
                <TableHead className="h-11 pl-5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {onToggleNumberSort ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                      onClick={onToggleNumberSort}
                    >
                      {labels.quoteNumber}
                      {numberSortOrder === 'asc' ? <ArrowUpIcon className="size-3.5" /> : <ArrowDownIcon className="size-3.5" />}
                    </Button>
                  ) : (
                    labels.quoteNumber
                  )}
                </TableHead>
              ) : null}
              {isVisible('client') ? <TableHead className="h-11 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{labels.client}</TableHead> : null}
              {isVisible('subject') ? <TableHead className="h-11 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{labels.subject}</TableHead> : null}
              {isVisible('date') ? <TableHead className="h-11 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{labels.date}</TableHead> : null}
              {isVisible('totalIncludingTax') ? <TableHead className="h-11 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{labels.totalIncludingTax}</TableHead> : null}
              {isVisible('status') ? <TableHead className="h-11 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{labels.status}</TableHead> : null}
              {isVisible('invoiceLink') ? <TableHead className="h-11 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{labels.invoiceLink}</TableHead> : null}
              <CustomFieldHeads columns={cfColumns} />
                    <WorkflowStepHead workflow={wfColumn} />
              <TableHead className="h-11 pr-4 text-right text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{labels.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading
              ? Array.from({ length: 6 }).map((_, idx) => (
                  <TableRow key={`quote-skeleton-${idx}`}>
                    {isVisible('quoteNumber') ? <TableCell className="py-4 pl-5"><Skeleton className="h-5 w-20 rounded-full" /></TableCell> : null}
                    {isVisible('client') ? (
                      <TableCell className="py-4">
                        <div className="space-y-1.5">
                          <Skeleton className="h-4 w-32" />
                          <Skeleton className="h-3 w-20" />
                        </div>
                      </TableCell>
                    ) : null}
                    {isVisible('subject') ? <TableCell className="py-4"><Skeleton className="h-5 w-20 rounded-full" /></TableCell> : null}
                    {isVisible('date') ? <TableCell className="py-4"><Skeleton className="h-4 w-24" /></TableCell> : null}
                    {isVisible('totalIncludingTax') ? <TableCell className="py-4"><Skeleton className="h-5 w-24" /></TableCell> : null}
                    {isVisible('status') ? <TableCell className="py-4"><Skeleton className="h-5 w-16 rounded-full" /></TableCell> : null}
                    {isVisible('invoiceLink') ? <TableCell className="py-4"><Skeleton className="h-5 w-16 rounded-full" /></TableCell> : null}
                    {cfColumns.map((column) => <TableCell key={column.id} className="py-4"><Skeleton className="h-4 w-16" /></TableCell>)}
                    {wfColumn ? <TableCell className="py-4"><Skeleton className="h-4 w-16" /></TableCell> : null}
                    <TableCell className="py-4 pr-4"><Skeleton className="ml-auto h-8 w-32" /></TableCell>
                  </TableRow>
                ))
              : items.map((quote) => {
                  return (
                  <TableRow
                    key={quote._id}
                    className="group cursor-pointer border-b border-border/45 bg-white transition-colors last:border-0 hover:bg-muted/20 dark:bg-card"
                    onClick={() => {
                      void openQuote(quote);
                    }}
                  >
                    {/* Client */}
                    {/* Quote number (first column) */}
                    {isVisible('quoteNumber') ? (
                      <TableCell
                        className="py-4 pl-5 align-middle text-sm font-semibold text-foreground"
                      >
                        {quote.quoteNumber}
                      </TableCell>
                    ) : null}

                    {/* Client */}
                    {isVisible('client') ? (
                      <TableCell className="py-4 align-middle">
                        <Link
                          href={`/clients/${quote.clientId}`}
                          className="block text-sm font-semibold text-foreground hover:text-(--color-text-info) hover:underline"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {quote.clientSnapshot.fullName}
                        </Link>
                        {quote.vehicleSnapshot?.plate ? (
                          <span className="mt-0.5 block text-xs text-muted-foreground" data-testid="quote-row-vehicle">
                            <span className="font-mono">{quote.vehicleSnapshot.plate}</span>
                            {vehicleLabel(quote.vehicleSnapshot) ? ` · ${vehicleLabel(quote.vehicleSnapshot)}` : ''}
                          </span>
                        ) : null}
                      </TableCell>
                    ) : null}

                    {/* Subject */}
                    {isVisible('subject') ? (
                      <TableCell className="max-w-[22rem] py-4 align-middle whitespace-normal">
                        {quote.subject ? (
                          <span className="line-clamp-2 text-sm text-foreground/85" title={quote.subject}>{quote.subject}</span>
                        ) : (
                          <span className="text-xs text-muted-foreground/60">—</span>
                        )}
                      </TableCell>
                    ) : null}

                    {/* Date */}
                    {isVisible('date') ? (
                      <TableCell className="py-4 align-middle text-sm text-muted-foreground">
                        {formatDate(quote.date)}
                      </TableCell>
                    ) : null}

                    {/* Amount */}
                    {isVisible('totalIncludingTax') ? (
                      <TableCell className="py-4 align-middle">
                        <PriceDisplay
                          cents={quote.totalIncludingTax}
                          locale={priceLocale}
                          className="text-[15px] font-semibold tabular-nums text-foreground"
                        />
                      </TableCell>
                    ) : null}

                    {/* Status badge + REVIEW indicator for unacknowledged rejections */}
                    {isVisible('status') ? (
                    <TableCell className="py-4 align-middle">
                      <div className="flex flex-col items-start gap-1">
                        <QuoteStatusSummary status={quote.status} statusChangedAt={quote.statusChangedAt} locale={locale} />
                        {renderDeclineQuestion(quote)}
                      </div>
                    </TableCell>
                    ) : null}

                    {isVisible('invoiceLink') ? (
                      <TableCell className="py-4 align-middle text-sm">{renderLinkCell(quote)}</TableCell>
                    ) : null}

                    <CustomFieldCells columns={cfColumns} row={quote} />
                    <WorkflowStepCell workflow={wfColumn} row={quote} />

                    {/* Actions: primary + dropdown */}
                    <TableCell className="py-4 pr-4 align-middle">
                      <div className="flex items-center justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
                        {renderPrimaryAction(quote, 'h-8 px-3 text-xs')}
                        {renderSecondaryActions(quote, 'end', 'table')}
                      </div>
                    </TableCell>
                  </TableRow>
                );
                })}
          </TableBody>
        </Table>
      </div>

      {historyTarget ? (
        <QuoteHistoryDialog
          quoteId={historyTarget._id}
          quoteNumber={historyTarget.quoteNumber}
          currentStatus={historyTarget.status}
          locale={locale}
          label={labels.history}
          open={Boolean(historyTarget)}
          hideTrigger
          onOpenChange={(next) => {
            if (!next) setHistoryTarget(null);
          }}
        />
      ) : null}
    </>
  );
}
