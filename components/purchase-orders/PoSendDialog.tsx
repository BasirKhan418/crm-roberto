'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';

import { ExternalLinkIcon, Loader2Icon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { parseRecipients } from '@/lib/materials/ui-po';
import { PURCHASE_ORDER_MESSAGE_MAX, PURCHASE_ORDER_RECIPIENTS_MAX, sendPurchaseOrderSchema } from '@/validators/purchase-order.schema';

/**
 * M06/F2: send an approved order to the supplier (POST /api/purchase-orders/[id]/send) or send it again (resend: true
 * once sent). Recipients: the supplier's email by default, more can be added (validated like the API: valid emails, at
 * most 10). The PDF is rendered by the server at send time; "Preview PDF" appears once a PDF exists.
 */
export function PoSendDialog({ order, onOpenChange, onDone }: { order: PurchaseOrderItem; onOpenChange: (open: boolean) => void; onDone: (order: PurchaseOrderItem) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const resend = order.status === 'sent';
  const initial = resend && order.sentTo.length > 0 ? order.sentTo : order.supplier?.email ? [order.supplier.email.toLowerCase()] : [];
  const [recipients, setRecipients] = useState<string[]>(initial.slice(0, PURCHASE_ORDER_RECIPIENTS_MAX));
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** Adds the typed text (one or several addresses); returns false when something could not be added. */
  function commitDraft(): { ok: boolean; list: string[] } {
    if (!draft.trim()) return { ok: true, list: recipients };
    const { valid, invalid } = parseRecipients(draft);
    const merged = [...recipients];
    for (const email of valid) if (!merged.includes(email)) merged.push(email);
    if (merged.length > PURCHASE_ORDER_RECIPIENTS_MAX) {
      setRecipientError(translate(locale, 'purchaseOrders.validation.tooManyRecipients'));
      return { ok: false, list: recipients };
    }
    setRecipients(merged);
    if (invalid.length > 0) {
      setDraft(invalid.join(', '));
      setRecipientError(t('invalidEmails', { emails: invalid.join(', ') }));
      return { ok: false, list: merged };
    }
    setDraft('');
    setRecipientError(null);
    return { ok: true, list: merged };
  }

  function onDraftKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      event.preventDefault();
      commitDraft();
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const committed = commitDraft();
    if (!committed.ok) return;
    if (committed.list.length === 0) {
      setRecipientError(translate(locale, 'purchaseOrders.recipientsRequired'));
      return;
    }
    const check = sendPurchaseOrderSchema.safeParse({ recipients: committed.list, message, ...(resend ? { resend: true } : {}) });
    if (!check.success) {
      setRecipientError(apiMessageText(locale, check.error.issues[0]?.message));
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>(`/api/purchase-orders/${order._id}/send`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      const recipientField = Object.keys(fields).find((field) => field.startsWith('recipients'));
      if (recipientField) setRecipientError(fields[recipientField]);
      else setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('sentTo', { number: order.number, count: committed.list.length }));
    onDone(result.data.item);
    onOpenChange(false);
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={resend ? t('resendTitle', { number: order.number }) : t('sendTitle', { number: order.number })} description={t('sendDescription')} testId="po-send-dialog" className="sm:max-w-lg">
      <form className="space-y-3" onSubmit={submit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="po-send-recipient">{t('recipients')}</Label>
          {recipients.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5" aria-label={t('recipientsList')} data-testid="po-send-recipients">
              {recipients.map((email) => (
                <li key={email} className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
                  <span className="truncate">{email}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={t('removeRecipient', { email })}
                    onClick={() => setRecipients((current) => current.filter((entry) => entry !== email))}
                  >
                    <XIcon className="size-3" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex gap-2">
            <Input
              id="po-send-recipient"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder={t('recipientPlaceholder')}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onDraftKeyDown}
              aria-invalid={Boolean(recipientError)}
              aria-describedby={recipientError ? 'po-send-recipient-error' : 'po-send-recipient-hint'}
              data-testid="po-send-recipient"
            />
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => commitDraft()} data-testid="po-send-add-recipient">
              {t('addRecipient')}
            </Button>
          </div>
          {recipientError ? (
            <p id="po-send-recipient-error" className="text-xs text-red-700 dark:text-red-300" role="alert">
              {recipientError}
            </p>
          ) : (
            <p id="po-send-recipient-hint" className="text-xs text-muted-foreground">
              {order.supplier?.email ? t('recipientHint') : t('noSupplierEmail')}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="po-send-message">{t('messageOptional')}</Label>
          <Textarea id="po-send-message" rows={4} maxLength={PURCHASE_ORDER_MESSAGE_MAX} value={message} onChange={(event) => setMessage(event.target.value)} data-testid="po-send-message" />
        </div>
        {order.hasPdf && order.pdfUrl ? (
          <a href={order.pdfUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium underline underline-offset-2 sm:min-h-0" data-testid="po-send-preview">
            <ExternalLinkIcon className="size-4" aria-hidden />
            {t('previewPdf')}
          </a>
        ) : (
          <p className="text-xs text-muted-foreground">{t('pdfAtSend')}</p>
        )}
        {formError ? (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="po-send-error">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('back')}
          </Button>
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="po-send-confirm">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {resend ? t('actions.resend') : t('actions.send')}
          </Button>
        </DialogFooter>
      </form>
    </StateDialog>
  );
}
