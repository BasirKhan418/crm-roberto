'use client';

import { useState, type FormEvent } from 'react';

import { ExternalLinkIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { OrderWarnings } from '@/components/purchasing/OrderWarnings';
import { RecipientsField } from '@/components/send/RecipientsField';
import { SendHistoryPanel, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';
import { PURCHASE_ORDER_MESSAGE_MAX, sendPurchaseOrderSchema } from '@/validators/purchase-order.schema';

/**
 * M06/F2 + client spec 21 Dec 2026 §1.3/§5.4: send an approved order to the supplier (POST
 * /api/purchase-orders/[id]/send) or send it again (resend once sent), through the shared send window: one main
 * recipient (the supplier's e-mail by default, or the last send's) + unlimited Cc, and the send history. The PDF is
 * rendered by the server at send time; "Preview PDF" appears once a PDF exists.
 */
export function PoSendDialog({ order, onOpenChange, onDone }: { order: PurchaseOrderItem; onOpenChange: (open: boolean) => void; onDone: (order: PurchaseOrderItem) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const resend = order.status === 'sent';
  const fallback: SendRecipients =
    order.sentTo.length > 0 ? { to: order.sentTo[0], cc: order.sentTo.slice(1) } : { to: order.supplier?.email ? order.supplier.email.toLowerCase() : '', cc: [] };
  const { prefill } = useSendPrefill('purchase_order', order._id, true);
  const [recipients, setRecipients] = useState<SendRecipients>(fallback);
  const [edited, setEdited] = useState(false);
  const [applied, setApplied] = useState<typeof prefill>(null);
  if (prefill && prefill !== applied) {
    setApplied(prefill);
    if (!edited && prefill.to) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const [message, setMessage] = useState('');
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const checked = checkRecipients(recipients);
    if (!checked.ok) {
      setRecipientError(translate(locale, checked.messageKey, { email: checked.email ?? '' }));
      return;
    }
    const check = sendPurchaseOrderSchema.safeParse({ to: checked.value.to, cc: checked.value.cc, message, ...(resend ? { resend: true } : {}) });
    if (!check.success) {
      setRecipientError(apiMessageText(locale, check.error.issues[0]?.message));
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>(`/api/purchase-orders/${order._id}/send`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      const recipientField = Object.keys(fields).find((field) => field === 'to' || field.startsWith('cc') || field.startsWith('recipients'));
      if (recipientField) setRecipientError(fields[recipientField]);
      else setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('sentTo', { number: order.number, count: 1 + checked.value.cc.length }));
    onDone(result.data.item);
    onOpenChange(false);
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={resend ? t('resendTitle', { number: order.number }) : t('sendTitle', { number: order.number })} description={t('sendDescription')} testId="po-send-dialog" className="sm:max-w-xl">
      <form className="space-y-3" onSubmit={submit} noValidate>
        <OrderWarnings address={order.deliveryAddress} contact={order.deliveryContact ?? null} toSite={order.deliveryTarget === 'project'} overOrders={order.overOrders ?? []} />
        <RecipientsField
          value={recipients}
          onChange={(next) => {
            setEdited(true);
            setRecipientError(null);
            setRecipients(next);
          }}
          suggestions={prefill?.suggestions ?? []}
          disabled={saving}
          testId="po-send-recipients"
        />
        {recipientError ? (
          <p className="text-xs text-red-700 dark:text-red-300" role="alert" data-testid="po-send-recipient-error">
            {recipientError}
          </p>
        ) : !order.supplier?.email ? (
          <p className="text-xs text-muted-foreground">{t('noSupplierEmail')}</p>
        ) : null}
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
        <SendHistoryPanel docType="purchase_order" docId={order._id} />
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
