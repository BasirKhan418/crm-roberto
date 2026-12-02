'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { PURCHASE_ORDER_REASON_MAX, reasonSchema } from '@/validators/purchase-order.schema';

export type PoReasonAction = 'reject' | 'cancel' | 'close_short';

const ROUTE: Record<PoReasonAction, string> = { reject: 'reject', cancel: 'cancel', close_short: 'close-short' };

/**
 * M06/F2: reject (back to draft), cancel or close short a purchase order: a reason is required (reasonSchema, same as
 * the API). The server's message is shown when the transition is no longer possible (409).
 */
export function PoReasonDialog({ order, action, onOpenChange, onDone }: { order: PurchaseOrderItem; action: PoReasonAction; onOpenChange: (open: boolean) => void; onDone: (order: PurchaseOrderItem) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const check = reasonSchema.safeParse({ reason });
    if (!check.success) {
      setError(apiMessageText(locale, check.error.issues[0]?.message));
      return;
    }
    setSaving(true);
    setError(null);
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>(`/api/purchase-orders/${order._id}/${ROUTE[action]}`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setError(fields.reason ?? apiMessageText(locale, result.message));
      return;
    }
    toast.success(t(`done.${action}`, { number: order.number }));
    onDone(result.data.item);
    onOpenChange(false);
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={t(`confirm.${action}`, { number: order.number })} description={t(`confirmDescription.${action}`)} testId={`po-${action}-dialog`}>
      <form className="space-y-3" onSubmit={submit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="po-reason">{t('reason')}</Label>
          <Textarea
            id="po-reason"
            rows={3}
            maxLength={PURCHASE_ORDER_REASON_MAX}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'po-reason-error' : undefined}
            data-testid="po-reason"
          />
          {error ? (
            <p id="po-reason-error" className="text-sm text-red-700 dark:text-red-300" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
            {t('back')}
          </Button>
          <Button type="submit" variant={action === 'close_short' ? 'default' : 'destructive'} className="min-h-11 sm:min-h-9" disabled={saving} data-testid={`po-${action}-confirm`}>
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t(`actions.${action}`)}
          </Button>
        </DialogFooter>
      </form>
    </StateDialog>
  );
}
