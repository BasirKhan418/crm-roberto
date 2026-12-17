'use client';

import { getInvoiceStatusLabel } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type InvoiceStatus = 'draft' | 'unpaid' | 'partial_paid' | 'paid' | 'overdue';

const STATUS_STYLES: Record<InvoiceStatus, { backgroundColor: string; color: string }> = {
  // Client report 17 Dec 2026 (I8): a draft is not issued yet (dashed, neutral).
  draft: {
    backgroundColor: 'transparent',
    color: '#64748b',
  },
  unpaid: {
    backgroundColor: 'rgba(100, 116, 139, 0.11)',
    color: '#475569',
  },
  partial_paid: {
    backgroundColor: 'rgba(217, 119, 6, 0.15)',
    color: '#b45309',
  },
  paid: {
    backgroundColor: 'rgba(34, 197, 94, 0.12)',
    color: '#15803d',
  },
  overdue: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    color: '#b91c1c',
  },
};

type InvoiceStatusBadgeProps = {
  status: InvoiceStatus;
  locale: 'en' | 'fr';
  className?: string;
  /** Client report 17 Dec 2026 (I15): a credit note has its own status, never "Payée". */
  creditNote?: boolean;
  /** Client report 17 Dec 2026 (I15): the whole invoice was cancelled by credit notes (« Annulée par avoir »). */
  fullyCredited?: boolean;
};

export function InvoiceStatusBadge({ status, locale, className, creditNote, fullyCredited }: InvoiceStatusBadgeProps) {
  if (fullyCredited && !creditNote) {
    return (
      <span
        className={cn('inline-block rounded-[10px] px-2.25 py-0.75 text-[11px] font-semibold', className)}
        style={{ backgroundColor: 'rgba(100, 116, 139, 0.11)', color: '#475569' }}
        data-status="credited"
      >
        {locale === 'fr' ? 'Annulée par avoir' : 'Cancelled by credit note'}
      </span>
    );
  }
  if (creditNote) {
    return (
      <span
        className={cn('inline-block rounded-[10px] px-2.25 py-0.75 text-[11px] font-semibold', className)}
        style={{ backgroundColor: 'rgba(124, 58, 237, 0.12)', color: '#6d28d9' }}
      >
        {locale === 'fr' ? 'Avoir imputé' : 'Credit applied'}
      </span>
    );
  }
  const style = STATUS_STYLES[status];
  const label = getInvoiceStatusLabel(locale, status);

  if (status === 'paid' || status === 'overdue') {
    return (
      <span
        className={cn('inline-flex items-center gap-1 rounded-[10px] px-2.25 py-0.75 text-[11px] font-semibold ring-1 ring-inset', className)}
        style={{ backgroundColor: style.backgroundColor, color: style.color, boxShadow: `inset 0 0 0 1px ${style.color}` }}
      >
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75" style={{ backgroundColor: style.color }} />
          <span className="relative inline-flex size-1.5 rounded-full" style={{ backgroundColor: style.color }} />
        </span>
        {label}
      </span>
    );
  }

  return (
    <span
      className={cn('inline-block rounded-[10px] px-2.25 py-0.75 text-[11px] font-semibold', className)}
      style={{ backgroundColor: style.backgroundColor, color: style.color }}
    >
      {label}
    </span>
  );
}
