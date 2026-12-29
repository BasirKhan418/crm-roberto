/**
 * Client report 27 Dec 2026: the sending status of an invoice, apart from its validation (draft / validated) and its
 * payment. Computed from the send history (DocumentSend) and, for older sends, from `sentAt` / `sendHistory`.
 * Pure: the list route, the invoice page and the tests use the same rule.
 */
import type { SendDocType } from '@/lib/send/recipients';

/** The sends of the invoice itself (its reminders are not). */
export const INVOICE_SENDS: SendDocType[] = ['invoice', 'decompte'];

export type InvoiceSendStatus = 'not_sent' | 'sending' | 'sent' | 'failed';

/** `at`: date of the send shown. `to`: main recipient. `ccCount`: number of copies. `sentBefore`: sent at least once. */
export type InvoiceSendState = { status: InvoiceSendStatus; at: string | null; to: string | null; ccCount: number; sentBefore: boolean };

export type LatestSend = { status: 'pending' | 'sent' | 'failed'; sentAt: Date | string; to: string | null; ccCount: number };

export const INVOICE_SEND_FILTERS = ['sent', 'not_sent', 'failed'] as const;
export type InvoiceSendFilter = (typeof INVOICE_SEND_FILTERS)[number];

export function isInvoiceSendFilter(value: unknown): value is InvoiceSendFilter {
  return INVOICE_SEND_FILTERS.includes(value as InvoiceSendFilter);
}

/** A send still "pending" after this time is not shown as running any more (the process stopped). */
const PENDING_MAX_MS = 30 * 60 * 1000;

const time = (value: Date | string | null | undefined): number => (value ? new Date(value).getTime() : 0);

export function isSendRunning(send: { status: string; sentAt: Date | string }, now: number = Date.now()): boolean {
  return send.status === 'pending' && now - time(send.sentAt) < PENDING_MAX_MS;
}

export function invoiceSendState(
  input: {
    sentAt?: Date | string | null;
    sendHistory?: ReadonlyArray<{ sentAt?: Date | string | null; to?: ReadonlyArray<string> | null; cc?: ReadonlyArray<string> | null }> | null;
    /** Newest first or any order; reminders excluded. */
    sends?: ReadonlyArray<LatestSend> | null;
  },
  now: number = Date.now(),
): InvoiceSendState {
  const sends = [...(input.sends ?? [])].sort((a, b) => time(b.sentAt) - time(a.sentAt));
  const lastSent = sends.find((send) => send.status === 'sent') ?? null;
  const sentBefore = Boolean(input.sentAt) || lastSent !== null;
  const latest = sends[0] ?? null;
  const of = (status: InvoiceSendStatus, send: LatestSend): InvoiceSendState => ({ status, at: new Date(send.sentAt).toISOString(), to: send.to, ccCount: send.ccCount, sentBefore });

  if (latest && isSendRunning(latest, now)) return of('sending', latest);
  // `sentAt` is written after the e-mail left: a failure is only shown when nothing was sent after it.
  if (latest?.status === 'failed' && time(latest.sentAt) > time(input.sentAt)) return of('failed', latest);
  if (!sentBefore) return { status: 'not_sent', at: null, to: null, ccCount: 0, sentBefore: false };

  const history = [...(input.sendHistory ?? [])].sort((a, b) => time(b.sentAt) - time(a.sentAt))[0];
  const at = Math.max(time(input.sentAt), time(lastSent?.sentAt));
  return {
    status: 'sent',
    at: new Date(at).toISOString(),
    to: lastSent?.to ?? history?.to?.[0] ?? null,
    ccCount: lastSent ? lastSent.ccCount : Math.max(0, (history?.to?.length ?? 0) - 1) + (history?.cc?.length ?? 0),
    sentBefore: true,
  };
}

/** The send history items (GET /api/document-sends) that are sends of the invoice itself, not its reminders. */
export function invoiceSendsOf(items: ReadonlyArray<{ docType: SendDocType; status: 'pending' | 'sent' | 'failed'; sentAt: string; recipients: ReadonlyArray<{ email: string; role: 'to' | 'cc' }> }>): LatestSend[] {
  return items
    .filter((item) => INVOICE_SENDS.includes(item.docType))
    .map((item) => ({
      status: item.status,
      sentAt: item.sentAt,
      to: item.recipients.find((recipient) => recipient.role === 'to')?.email ?? null,
      ccCount: item.recipients.filter((recipient) => recipient.role === 'cc').length,
    }));
}
