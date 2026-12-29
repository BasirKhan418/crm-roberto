'use client';

/**
 * Client spec 21 Dec 2026 §1.3 (G3): the « Envois » history of a document — to whom (À / Cc), when, by whom, and per
 * recipient whether the e-mail was opened.
 */
import { useId } from 'react';
import useSWR from 'swr';
import { CheckCircle2Icon, CircleIcon, MailIcon, PaperclipIcon, XCircleIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { translate } from '@/lib/i18n/messages';
import { isSendRunning } from '@/lib/invoices/send-state';
import type { SendDocType, SendRecipients, RecipientSuggestion } from '@/lib/send/recipients';
import type { DocumentSendView } from '@/db/repository/document-send';
import { cn } from '@/lib/utils';

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as T;
}

export function sendHistoryKey(docType: SendDocType, docId: string | null | undefined): string | null {
  return docId ? `/api/document-sends?docType=${docType}&docId=${docId}` : null;
}

export function useSendHistory(docType: SendDocType, docId: string | null | undefined) {
  const { data, error, isLoading, isValidating, mutate } = useSWR<{ items: DocumentSendView[] }>(sendHistoryKey(docType, docId), getJson, {
    // Client report 27 Dec 2026: while an e-mail is leaving, its status is followed without reloading the page.
    refreshInterval: (latest) => (latest?.items.some((item) => isSendRunning(item)) ? 3000 : 0),
  });
  return { items: data?.items ?? [], error, isLoading, isValidating, mutate };
}

/** Pre-filled recipients of the send window (loaded while it is open). */
export function useSendPrefill(docType: SendDocType, docId: string | null | undefined, open: boolean) {
  const { data, isLoading } = useSWR<SendRecipients & { suggestions: RecipientSuggestion[]; companyName?: string | null }>(
    open && docId ? `/api/send/prefill?docType=${docType}&docId=${docId}` : null,
    getJson,
    { revalidateOnFocus: false },
  );
  return { prefill: data ?? null, isLoading };
}

export function SendHistoryPanel({ docType, docId, className }: { docType: SendDocType; docId: string; className?: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `sendDialog.history.${key}`, vars);
  const headingId = useId();
  const { items, isLoading, isValidating } = useSendHistory(docType, docId);
  const dateTime = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });

  return (
    <section className={cn('space-y-2', className)} aria-labelledby={headingId} data-testid="send-history">
      <h3 id={headingId} className="inline-flex items-center gap-2 text-sm font-semibold">
        <MailIcon className="size-4 text-muted-foreground" aria-hidden />
        {t('title')}
      </h3>
      {isLoading || (isValidating && items.length === 0) ? (
        <Skeleton className="h-16 w-full" />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ol className="space-y-2">
          {items.map((send) => (
            <li key={send._id} className="rounded-lg border p-2.5 text-sm" data-testid="send-history-item">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="font-medium">{dateTime.format(new Date(send.sentAt))}</span>
                <span className="text-xs text-muted-foreground">
                  {send.sentBy?.name ? t('sentBy', { name: send.sentBy.name }) : null}
                  {send.status === 'failed' ? <span className="ml-2 font-medium text-destructive">{t('failed')}</span> : null}
                  {send.status === 'pending' ? <span className="ml-2">{t('pending')}</span> : null}
                </span>
              </div>
              {send.subject ? <p className="mt-0.5 truncate text-xs text-muted-foreground">{send.subject}</p> : null}
              {/* Client report 24 Dec 2026 P1-04: the exact copies that left. */}
              {send.attachments.some((item) => item.file) ? (
                <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs" data-testid="send-history-files">
                  {send.attachments.map((item, index) =>
                    item.file ? (
                      <li key={`${send._id}-file-${index}`}>
                        <a href={`/api/document-sends/${send._id}/attachments/${index}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2">
                          <PaperclipIcon className="size-3" aria-hidden />
                          {item.name}
                        </a>
                      </li>
                    ) : null,
                  )}
                </ul>
              ) : null}
              <ul className="mt-1.5 space-y-1">
                {send.recipients.map((recipient) => (
                  <li key={`${send._id}-${recipient.email}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="w-6 shrink-0 font-semibold text-muted-foreground">{recipient.role === 'to' ? t('roleTo') : t('roleCc')}</span>
                    <span className="min-w-0 truncate">{recipient.email}</span>
                    {send.status === 'failed' ? (
                      <XCircleIcon className="size-3.5 text-destructive" aria-hidden />
                    ) : recipient.openedAt ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400" data-testid="send-history-opened">
                        <CheckCircle2Icon className="size-3.5" aria-hidden />
                        {t('opened', { date: dateTime.format(new Date(recipient.openedAt)) })}
                        {recipient.openCount > 1 ? ` · ${t('openedCount', { count: recipient.openCount })}` : null}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <CircleIcon className="size-3" aria-hidden />
                        {t('notOpened')}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
