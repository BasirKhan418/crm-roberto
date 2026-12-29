'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import useSWR from 'swr';

import { Loader2Icon, PaperclipIcon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { SentOfferComparison } from '@/components/tenders/SentOfferConfirm';
import { RecipientsField, type RecipientsFieldHandle } from '@/components/send/RecipientsField';
import { SEND_WINDOW_CLASS } from '@/components/send/send-window';
import { SendHistoryPanel, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { TenderDetail } from '@/hooks/useTender';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';
import { translate } from '@/lib/i18n/messages';
import { TENDER_ACCEPT_CHANNELS, type TenderAcceptChannel } from '@/lib/tenders/response';
import { uploadTenderAttachment } from '@/lib/tenders/upload-client';
import { cn } from '@/lib/utils';
import { businessToday } from '@/lib/calendar/view';

type Locale = 'en' | 'fr';
type T = (key: string, vars?: Record<string, string | number>) => string;

export type CompanyDocumentItem = { _id: string; name: string; adminType: string | null; expiresAt: string | null; fileName?: string | null };

async function getJson<R>(url: string): Promise<R> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as R;
}

/** §2.6: the company's administrative documents (insurance, certificates), attachable in one click. */
export function useCompanyDocuments(enabled: boolean) {
  const { data, isLoading } = useSWR<{ items: CompanyDocumentItem[] }>(enabled ? '/api/documents?adminOnly=1&limit=100' : null, getJson, { revalidateOnFocus: false });
  return { documents: data?.items ?? [], isLoading };
}

const today = () => businessToday();

/**
 * Client spec 21 Dec 2026 §2.4: « Envoyer la réponse ». The shared recipients field (À = the sender of the tender,
 * Cc = its other recipients, pre-filled), subject, message, and the files: priced bordereau, offer letter, the
 * tender's datasheets / attachments, company documents. After sending the tender is « Répondu ».
 */
export function AnswerSendDialog({
  open,
  onOpenChange,
  tender,
  onSent,
  uncheckedCount,
  missingPrices,
  onShowPositions,
  t,
  locale,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tender: TenderDetail;
  onSent: () => Promise<void> | void;
  /** Lines nobody checked yet, and positions without a price. */
  uncheckedCount: number;
  missingPrices: number;
  onShowPositions: () => void;
  t: T;
  locale: Locale;
}) {
  const { prefill } = useSendPrefill('tender_response', tender._id, open);
  const { documents } = useCompanyDocuments(open);
  const [recipients, setRecipients] = useState<SendRecipients>({ to: tender.responseView?.info.senderEmail ?? '', cc: tender.responseView?.info.ccEmails ?? [] });
  const [edited, setEdited] = useState(false);
  const [applied, setApplied] = useState<typeof prefill>(null);
  if (prefill && prefill !== applied) {
    setApplied(prefill);
    if (!edited && prefill.to) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const [subject, setSubject] = useState(() => t('subjectDefault', { title: tender.title }));
  const [message, setMessage] = useState(() => t('messageDefault', { title: tender.title, company: '' }).replace(/\\n/g, '\n').trimEnd());
  // Client report 24 Dec 2026 P3-02: the message ends with the name of the company.
  const companyName = prefill?.companyName?.trim() || '';
  const [signed, setSigned] = useState(false);
  if (companyName && !signed) {
    setSigned(true);
    setMessage((current) => (current.endsWith(companyName) ? current : `${current}\n\n${companyName}`));
  }
  // Client report 24 Dec 2026 P1-04: both files are made at the moment of the send, from the values on screen.
  const canStamp = tender.status === 'review';
  const [usePriced, setUsePriced] = useState(canStamp);
  const [useLetter, setUseLetter] = useState(true);
  const senderMissing = !tender.responseView?.info.senderEmail && !tender.responseView?.info.senderName;
  const attachments = tender.responseView?.attachments ?? [];
  const [attachmentIds, setAttachmentIds] = useState<string[]>(() => attachments.filter((item) => item.kind === 'datasheet').map((item) => item.attachmentId));
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function toggle(list: string[], id: string, on: boolean): string[] {
    return on ? [...new Set([...list, id])] : list.filter((entry) => entry !== id);
  }

  const recipientsRef = useRef<RecipientsFieldHandle>(null);
  // Client report 27 Dec 2026: one click sends, once. Set in the click itself (the disabled state comes a render later).
  const inFlight = useRef(false);

  async function send() {
    if (inFlight.current) return;
    // An address typed but not confirmed yet is part of this click.
    const typed = recipientsRef.current?.flush() ?? { ok: true as const, value: recipients };
    if (!typed.ok) {
      setErrors({ to: typed.message });
      toast.error(typed.message);
      return;
    }
    const check = checkRecipients(typed.value);
    if (!check.ok) {
      const message = translate(locale, check.messageKey, { email: check.email ?? '' });
      setErrors({ [check.field]: message });
      // The field may be scrolled out of sight: the reason is said where the user looks.
      toast.error(message);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setErrors({});
    const result = await sendBusinessRequest(`/api/tenders/${tender._id}/answer`, 'POST', {
      to: check.value.to,
      cc: check.value.cc,
      subject,
      message,
      attachments: { pricedFile: usePriced, offerLetter: useLetter, attachmentIds, companyDocumentIds: documentIds },
    });
    inFlight.current = false;
    setBusy(false);
    if (!result.ok) {
      const fieldErrors = apiFieldErrors(locale, result.errors);
      setErrors({ ...fieldErrors, general: apiMessageText(locale, result.message) });
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('sent'));
    onOpenChange(false);
    await onSent();
  }

  const fileRow = (id: string, label: string, checked: boolean, onChange: (on: boolean) => void, disabled = false, hint?: string, danger = false) => (
    <label key={id} htmlFor={id} className={cn('flex items-center gap-2 rounded-md border px-2.5 py-2 text-sm', disabled && 'opacity-60', danger && 'border-rose-300')}>
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(value === true)} />
      <PaperclipIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? <span className={cn('shrink-0 text-xs', danger ? 'text-rose-700' : 'text-muted-foreground')}>{hint}</span> : null}
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      {/* A fixed height and buttons outside the scrolling part: the window never moves under the click. */}
      <DialogContent className={cn(SEND_WINDOW_CLASS, 'flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-2xl')} data-testid="respond-send-dialog">
        <DialogHeader>
          <DialogTitle>{t('sendTitle')}</DialogTitle>
          <DialogDescription>{t('sendDescription')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          {/* Client report 24 Dec 2026 P2-02: what is missing, with a way to it; the send stays possible. */}
          {senderMissing || uncheckedCount > 0 || missingPrices > 0 ? (
            <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50/70 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100" role="note" data-testid="respond-send-warnings">
              <p className="font-semibold">{t('warnTitle')}</p>
              <ul className="list-disc space-y-1 pl-5">
                {senderMissing ? (
                  <li>
                    {t('warnSender')}{' '}
                    <button
                      type="button"
                      className="font-medium underline underline-offset-2"
                      onClick={() => {
                        onOpenChange(false);
                        window.setTimeout(() => document.querySelector<HTMLButtonElement>('[data-testid="tender-sender-edit"]')?.click(), 250);
                      }}
                      data-testid="respond-warn-sender"
                    >
                      {t('warnSenderLink')}
                    </button>
                  </li>
                ) : null}
                {uncheckedCount > 0 ? (
                  <li>
                    {t('warnLines', { count: uncheckedCount })}{' '}
                    <Link href={`/tenders/${tender._id}/review?issues=1`} className="font-medium underline underline-offset-2" data-testid="respond-warn-lines">
                      {t('warnLinesLink')}
                    </Link>
                  </li>
                ) : null}
                {missingPrices > 0 ? (
                  <li>
                    {t('warnPrices', { count: missingPrices })}{' '}
                    <button type="button" className="font-medium underline underline-offset-2" onClick={onShowPositions} data-testid="respond-warn-prices">
                      {t('warnPricesLink')}
                    </button>
                  </li>
                ) : null}
              </ul>
            </div>
          ) : null}
          <RecipientsField
            ref={recipientsRef}
            value={recipients}
            onChange={(next) => {
              setEdited(true);
              setRecipients(next);
            }}
            suggestions={prefill?.suggestions ?? []}
            disabled={busy}
            testId="respond-recipients"
          />
          {errors.to || errors.cc ? <p className="text-sm text-rose-700">{errors.to || errors.cc}</p> : null}
          <div className="space-y-1.5">
            <Label htmlFor="respond-subject">{t('subject')}</Label>
            <Input id="respond-subject" value={subject} maxLength={300} onChange={(event) => setSubject(event.target.value)} aria-invalid={Boolean(errors.subject) || undefined} />
            {errors.subject ? <p className="text-xs text-rose-700">{errors.subject}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="respond-message">{t('message')}</Label>
            <Textarea id="respond-message" rows={6} value={message} maxLength={10000} onChange={(event) => setMessage(event.target.value)} aria-invalid={Boolean(errors.message) || undefined} />
            {errors.message ? <p className="text-xs text-rose-700">{errors.message}</p> : null}
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">{t('files')}</legend>
            {fileRow('respond-file-priced', t('filePriced'), usePriced, setUsePriced, !canStamp, t('fileFresh'))}
            {fileRow('respond-file-letter', t('fileLetter'), useLetter, setUseLetter, false, t('fileFresh'))}
            {attachments.length ? <p className="pt-1 text-xs font-medium text-muted-foreground">{t('fileAttachments')}</p> : null}
            {attachments.map((item) =>
              fileRow(`respond-file-${item.attachmentId}`, item.fileName, attachmentIds.includes(item.attachmentId), (on) => setAttachmentIds((list) => toggle(list, item.attachmentId, on)))
            )}
            <p className="pt-1 text-xs font-medium text-muted-foreground">{t('companyDocuments')}</p>
            {documents.length === 0 ? <p className="text-xs text-muted-foreground">{t('noCompanyDocuments')}</p> : null}
            {documents.map((document) => {
              const expired = Boolean(document.expiresAt && document.expiresAt.slice(0, 10) < today());
              return fileRow(
                `respond-doc-${document._id}`,
                document.name,
                documentIds.includes(document._id),
                (on) => setDocumentIds((list) => toggle(list, document._id, on)),
                false,
                expired ? t('expired') : undefined,
                expired
              );
            })}
            {errors.attachments ? <p className="text-xs text-rose-700">{errors.attachments}</p> : null}
          </fieldset>
          {errors.general && !errors.attachments && !errors.to && !errors.cc ? <p className="text-sm text-rose-700">{errors.general}</p> : null}
          <SendHistoryPanel docType="tender_response" docId={tender._id} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={() => void send()} disabled={busy} data-testid="respond-send-confirm">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
            {t(busy ? 'sending' : 'sendNow')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Client report 28 Dec 2026: the sending history, reached from the tender itself. */
export function SendHistoryDialog({ open, onOpenChange, tenderId, t }: { open: boolean; onOpenChange: (open: boolean) => void; tenderId: string; t: T }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl" data-testid="respond-history-dialog">
        <DialogHeader>
          <DialogTitle>{t('history')}</DialogTitle>
          <DialogDescription>{t('historyDescription')}</DialogDescription>
        </DialogHeader>
        <SendHistoryPanel docType="tender_response" docId={tenderId} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * §2.5 « Marquer comme accepté ». Client report 28 Dec 2026: what is asked follows the way the client answered —
 * phone, e-mail, on site, written order — and starts from the contact already known on the tender.
 */
export function AcceptDialog({ open, onOpenChange, tender, onDone, t, locale }: { open: boolean; onOpenChange: (open: boolean) => void; tender: TenderDetail; onDone: () => Promise<void> | void; t: T; locale: Locale }) {
  const [channel, setChannel] = useState<TenderAcceptChannel>('phone');
  const [date, setDate] = useState(today);
  const info = tender.responseView?.info;
  const [contactName, setContactName] = useState(info?.contact.name || info?.senderName || '');
  const [contactPhone, setContactPhone] = useState(info?.contact.phone || info?.senderPhone || '');
  const [contactEmail, setContactEmail] = useState(info?.contact.email || info?.senderEmail || '');
  const [location, setLocation] = useState(info?.siteLocation ?? '');
  const [orderReference, setOrderReference] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    let attachment = null;
    if (file) {
      attachment = await uploadTenderAttachment(file);
      if (!attachment) {
        setBusy(false);
        setError(translate(locale, 'tenderResponse.validation.attachmentMissing'));
        return;
      }
    }
    const result = await sendBusinessRequest(`/api/tenders/${tender._id}/response-status`, 'POST', {
      status: 'accepted',
      acceptance: {
        channel,
        date,
        contactName: contactName || null,
        // Only what this way of answering asks for.
        contactPhone: channel === 'phone' ? contactPhone || null : null,
        contactEmail: channel === 'email' ? contactEmail || null : null,
        location: channel === 'on_site' ? location || null : null,
        orderReference: channel === 'written_order' ? orderReference || null : null,
        note: note || null,
        attachment,
      },
    });
    setBusy(false);
    if (!result.ok) {
      setError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('accepted'));
    onOpenChange(false);
    await onDone();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" data-testid="respond-accept-dialog">
        <DialogHeader>
          <DialogTitle>{t('acceptTitle')}</DialogTitle>
          <DialogDescription>{t('acceptDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <SentOfferComparison tender={tender} locale={locale} />
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{t('acceptChannel')}</legend>
            <div className="grid grid-cols-2 gap-2">
              {TENDER_ACCEPT_CHANNELS.map((value) => (
                <label key={value} className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm', channel === value && 'border-primary bg-primary/5')}>
                  <input type="radio" name="accept-channel" value={value} checked={channel === value} onChange={() => setChannel(value)} />
                  {t(`channels.${value}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="accept-date">{t(`acceptDates.${channel}`)}</Label>
              <Input id="accept-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="accept-contact">{t(`acceptContacts.${channel}`)}</Label>
              <Input id="accept-contact" value={contactName} maxLength={120} onChange={(event) => setContactName(event.target.value)} />
            </div>
            {channel === 'phone' ? (
              <div className="space-y-1.5">
                <Label htmlFor="accept-phone">{t('acceptPhone')}</Label>
                <Input id="accept-phone" type="tel" value={contactPhone} maxLength={40} onChange={(event) => setContactPhone(event.target.value)} data-testid="accept-phone" />
              </div>
            ) : channel === 'email' ? (
              <div className="space-y-1.5">
                <Label htmlFor="accept-email">{t('acceptEmail')}</Label>
                <Input id="accept-email" type="email" value={contactEmail} maxLength={254} onChange={(event) => setContactEmail(event.target.value)} data-testid="accept-email" />
              </div>
            ) : channel === 'on_site' ? (
              <div className="space-y-1.5">
                <Label htmlFor="accept-location">{t('acceptLocation')}</Label>
                <Input id="accept-location" value={location} maxLength={300} onChange={(event) => setLocation(event.target.value)} data-testid="accept-location" />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="accept-order">{t('acceptOrder')}</Label>
                <Input id="accept-order" value={orderReference} maxLength={120} onChange={(event) => setOrderReference(event.target.value)} data-testid="accept-order" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="accept-note">{t('acceptNote')}</Label>
            <Textarea id="accept-note" rows={3} value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="accept-file">{t(`acceptDocuments.${channel}`)}</Label>
            <Input id="accept-file" type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            {channel === 'written_order' && !file ? <p className="text-xs text-muted-foreground">{t('acceptOrderHint')}</p> : null}
          </div>
          {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={busy || !date} data-testid="respond-accept-confirm">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('acceptConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** §2.5 « Refusé » / « Sans suite » with an optional reason. */
export function CloseDialog({
  status,
  onOpenChange,
  tender,
  onDone,
  t,
  locale,
}: {
  status: 'refused' | 'no_follow_up' | null;
  onOpenChange: (open: boolean) => void;
  tender: TenderDetail;
  onDone: () => Promise<void> | void;
  t: T;
  locale: Locale;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!status) return;
    setBusy(true);
    setError(null);
    const result = await sendBusinessRequest(`/api/tenders/${tender._id}/response-status`, 'POST', { status, reason: reason || null });
    setBusy(false);
    if (!result.ok) {
      setError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('closed'));
    setReason('');
    onOpenChange(false);
    await onDone();
  }

  return (
    <Dialog open={status !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="respond-close-dialog">
        <DialogHeader>
          <DialogTitle>{status === 'refused' ? t('closeTitleRefused') : t('closeTitleNoFollowUp')}</DialogTitle>
          <DialogDescription>{t('closeDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="close-reason">{t('closeReason')}</Label>
          <Textarea id="close-reason" rows={3} value={reason} maxLength={2000} onChange={(event) => setReason(event.target.value)} />
          {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={busy} data-testid="respond-close-confirm">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('closeConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
