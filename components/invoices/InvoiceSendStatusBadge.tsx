'use client';

/**
 * Client report 27 Dec 2026: the sending status of an invoice (not sent / sending / sent / failed) with its date and
 * recipient, and its validation status (draft / validated), each apart from the payment status.
 */
import { AlertTriangleIcon, CheckIcon, Loader2Icon, MailIcon } from 'lucide-react';

import { translate } from '@/lib/i18n/messages';
import type { InvoiceSendState, InvoiceSendStatus } from '@/lib/invoices/send-state';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';

const LABEL: Record<InvoiceSendStatus, string> = { not_sent: 'notSent', sending: 'sending', sent: 'sent', failed: 'failed' };
const TONE: Record<InvoiceSendStatus, string> = {
  not_sent: 'bg-slate-100 text-slate-700 dark:bg-slate-800/60 dark:text-slate-300',
  sending: 'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300',
  sent: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  failed: 'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300',
};

/** « à client@exemple.lu, +2 en Cc »; null when nothing was sent. */
export function sendRecipientText(state: InvoiceSendState, locale: Locale): string | null {
  if (!state.to) return null;
  const to = translate(locale, 'sendDialog.status.toRecipient', { email: state.to });
  return state.ccCount > 0 ? `${to}, ${translate(locale, 'sendDialog.status.moreRecipients', { count: state.ccCount })}` : to;
}

export function InvoiceSendStatusBadge({ state, locale, details = false, className }: { state: InvoiceSendState; locale: Locale; /** Date and recipient under the badge. */ details?: boolean; className?: string }) {
  const Icon = state.status === 'sending' ? Loader2Icon : state.status === 'failed' ? AlertTriangleIcon : state.status === 'sent' ? CheckIcon : MailIcon;
  const date = state.at ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(state.at)) : null;
  const recipient = sendRecipientText(state, locale);
  return (
    <span className={cn('inline-flex min-w-0 max-w-full flex-col items-start gap-0.5', className)} data-testid="invoice-send-status" data-send-status={state.status}>
      <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap', TONE[state.status])}>
        <Icon className={cn('size-3', state.status === 'sending' && 'animate-spin')} aria-hidden />
        {translate(locale, `sendDialog.status.${LABEL[state.status]}`)}
      </span>
      {details && date ? <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{date}</span> : null}
      {details && recipient ? (
        <span className="max-w-full truncate text-xs text-muted-foreground" title={recipient}>
          {recipient}
        </span>
      ) : null}
    </span>
  );
}

export function InvoiceValidationBadge({ draft, locale, className }: { draft: boolean; locale: Locale; className?: string }) {
  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap', draft ? 'border border-dashed border-slate-400 text-slate-600 dark:text-slate-300' : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300', className)}
      data-testid="invoice-validation-status"
      data-validation-status={draft ? 'draft' : 'validated'}
    >
      {draft ? null : <CheckIcon className="size-3" aria-hidden />}
      {draft ? (locale === 'fr' ? 'Brouillon' : 'Draft') : locale === 'fr' ? 'Validée' : 'Validated'}
    </span>
  );
}
