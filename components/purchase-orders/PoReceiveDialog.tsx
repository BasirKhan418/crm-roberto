'use client';

import { useRef, useState, type FormEvent } from 'react';

import { AlertTriangleIcon, CameraIcon, Loader2Icon, PaperclipIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { StateDialog } from '@/components/materials/StateDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { RemainingAfter } from '@/components/purchasing/RemainingAfter';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fileMimeType } from '@/hooks/private-upload';
import type { PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { translate } from '@/lib/i18n/messages';
import { formatQuantityWithUnit, remainingLineQty } from '@/lib/materials/ui-format';
import { buildReceiptPlan, receiptCompletesOrder } from '@/lib/materials/ui-po';
import { receiptSchema } from '@/validators/purchase-order.schema';

const DELIVERY_NOTE_ACCEPT = 'image/*,application/pdf';

/** A fresh 24-hex id: the client id of this delivery, so a retried request records it once (receiptId). */
function newReceiptId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Delivery-note photo through the project media API (presign → PUT → create with category "delivery"); returns the
 * media id for deliveryNoteMediaId.
 * `?purpose=delivery` (client report 18 Dec 2026 I4): goods already ordered are still received on a cancelled / closed
 * project, so their delivery note is the one upload the server keeps accepting there.
 */
async function uploadDeliveryNote(projectId: string, file: File): Promise<{ ok: true; mediaId: string } | { ok: false; message: string }> {
  const mimeType = fileMimeType(file);
  const kind = mimeType === 'application/pdf' ? 'document' : 'photo';
  const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string; mediaDraftToken: string } }>(`/api/projects/${projectId}/media/presign?purpose=delivery`, 'POST', {
    fileName: file.name,
    mimeType,
    sizeBytes: file.size,
    kind,
  });
  if (!signed.ok) return { ok: false, message: signed.errors?.[0]?.message ?? signed.message };
  try {
    const put = await fetch(signed.data.item.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file });
    if (!put.ok) return { ok: false, message: 'common.genericErrorRefresh' };
  } catch {
    return { ok: false, message: 'common.genericErrorRefresh' };
  }
  const created = await sendBusinessRequest<{ item: { _id: string } }>(`/api/projects/${projectId}/media?purpose=delivery`, 'POST', {
    kind,
    storageKey: signed.data.item.storageKey,
    mediaDraftToken: signed.data.item.mediaDraftToken,
    category: 'delivery',
  });
  if (!created.ok) return { ok: false, message: created.errors?.[0]?.message ?? created.message };
  return { ok: true, mediaId: created.data.item._id };
}

/**
 * M06/F2: record a delivery (POST /api/purchase-orders/[id]/receipts). Per line: what remains and the quantity
 * received ("12,5" or "12.5"; empty = not delivered). Optional delivery-note photo (project media, category
 * "delivery") when the order has a project and the user may add project media. A confirmation summary is shown before
 * the delivery is recorded; an over-delivery needs purchaseOrders:manage (allowOverDelivery).
 */
export function PoReceiveDialog({
  order,
  canManage,
  canAttachDeliveryNote,
  onOpenChange,
  onDone,
}: {
  order: PurchaseOrderItem;
  canManage: boolean;
  canAttachDeliveryNote: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (order: PurchaseOrderItem) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const fileRef = useRef<HTMLInputElement>(null);
  const [receiptId] = useState(newReceiptId);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const withNote = canAttachDeliveryNote && Boolean(order.projectId);
  const plan = buildReceiptPlan(order.lines, inputs, canManage);
  const lineById = new Map(order.lines.map((line) => [line._id, line]));

  function review(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!plan.ok) {
      const next: Record<string, string> = {};
      for (const [lineId, code] of Object.entries(plan.errors)) {
        next[lineId] = code === 'over' ? t('overDeliveryRefused') : code === 'empty' ? t('receiveNothing') : translate(locale, 'materials.validation.invalidQuantity');
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setStep('confirm');
  }

  async function confirm() {
    if (!plan.ok) return;
    setSaving(true);
    setFormError(null);
    let deliveryNoteMediaId = mediaId;
    if (withNote && file && !deliveryNoteMediaId && order.projectId) {
      const uploaded = await uploadDeliveryNote(order.projectId, file);
      if (!uploaded.ok) {
        setSaving(false);
        setFormError(apiMessageText(locale, uploaded.message));
        return;
      }
      deliveryNoteMediaId = uploaded.mediaId;
      setMediaId(uploaded.mediaId);
    }
    const body = {
      receiptId,
      lines: plan.lines,
      note,
      ...(deliveryNoteMediaId ? { deliveryNoteMediaId } : {}),
      ...(plan.overDelivery ? { allowOverDelivery: true } : {}),
    };
    const check = receiptSchema.safeParse(body);
    if (!check.success) {
      setSaving(false);
      setFormError(apiMessageText(locale, check.error.issues[0]?.message));
      return;
    }
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>(`/api/purchase-orders/${order._id}/receipts`, 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setFormError(Object.values(fields)[0] ?? apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('receiptRecorded', { number: order.number }));
    onDone(result.data.item);
    onOpenChange(false);
  }

  return (
    <StateDialog open onOpenChange={onOpenChange} title={t('receiveTitle', { number: order.number })} description={step === 'form' ? t('receiveDescription') : t('receiveConfirmDescription')} testId="po-receive-dialog" className="sm:max-w-xl">
      {step === 'form' ? (
        <form className="space-y-3" onSubmit={review} noValidate>
          <ol className="space-y-2">
            {order.lines.map((line, index) => {
              const remaining = remainingLineQty(line);
              return (
                <li key={line._id} className="grid grid-cols-1 gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_10rem] sm:items-end">
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold">{line.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {t('remainingOf', { remaining: formatQuantityWithUnit(locale, remaining, line.unit), ordered: formatQuantityWithUnit(locale, line.quantity, line.unit) })}
                    </p>
                    {(inputs[line._id] ?? '').trim() ? <RemainingAfter id={`po-receive-after-${index}`} remaining={remaining} text={inputs[line._id]} unit={line.unit} /> : null}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`po-receive-qty-${index}`}>{t('receivedNow', { unit: line.unit })}</Label>
                    <Input
                      id={`po-receive-qty-${index}`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={inputs[line._id] ?? ''}
                      placeholder={remaining > 0 ? String(remaining) : '0'}
                      onChange={(event) => setInputs((current) => ({ ...current, [line._id]: event.target.value }))}
                      aria-invalid={Boolean(errors[line._id])}
                      aria-describedby={errors[line._id] ? `po-receive-qty-${index}-error` : undefined}
                      data-testid={`po-receive-qty-${index}`}
                    />
                    {errors[line._id] ? (
                      <p id={`po-receive-qty-${index}-error`} className="text-xs text-red-700 dark:text-red-300">
                        {errors[line._id]}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() => setInputs(Object.fromEntries(order.lines.map((line) => [line._id, remainingLineQty(line) > 0 ? String(remainingLineQty(line)) : ''])))}
            data-testid="po-receive-all"
          >
            {t('receiveEverything')}
          </Button>
          {withNote ? (
            <div className="space-y-1.5">
              <Label htmlFor="po-receive-file">{t('deliveryNote')}</Label>
              <input
                id="po-receive-file"
                ref={fileRef}
                type="file"
                accept={DELIVERY_NOTE_ACCEPT}
                className="sr-only"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setMediaId(null);
                }}
                data-testid="po-receive-file"
              />
              {file ? (
                <div className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
                  <PaperclipIcon className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={t('removeDeliveryNote')}
                    onClick={() => {
                      setFile(null);
                      setMediaId(null);
                    }}
                  >
                    <XIcon className="size-4" aria-hidden />
                  </Button>
                </div>
              ) : (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => fileRef.current?.click()}>
                  <CameraIcon className="size-4" aria-hidden />
                  {t('addDeliveryNote')}
                </Button>
              )}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="po-receive-note">{t('noteOptional')}</Label>
            <Textarea id="po-receive-note" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          {errors._form ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {errors._form}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
              {t('back')}
            </Button>
            <Button type="submit" className="min-h-11 sm:min-h-9" data-testid="po-receive-review">
              {t('reviewReceipt')}
            </Button>
          </DialogFooter>
        </form>
      ) : (
        <div className="space-y-3" data-testid="po-receive-summary">
          <ul className="space-y-1 text-sm">
            {plan.ok
              ? plan.lines.map((entry) => {
                  const line = lineById.get(entry.lineId);
                  return (
                    <li key={entry.lineId} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{line?.description}</span>
                      <span className="font-semibold whitespace-nowrap">{formatQuantityWithUnit(locale, entry.quantity, line?.unit)}</span>
                    </li>
                  );
                })
              : null}
          </ul>
          {plan.ok ? <p className="text-sm">{receiptCompletesOrder(order.lines, plan.lines) ? t('willBeReceived') : t('willBePartial')}</p> : null}
          {plan.ok && plan.overDelivery ? (
            <p className="flex items-center gap-2 rounded-lg border border-amber-700 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100" role="status">
              <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
              {t('overDeliveryWarning')}
            </p>
          ) : null}
          {withNote && file ? <p className="text-xs text-muted-foreground">{t('deliveryNoteAttached', { name: file.name })}</p> : null}
          {note.trim() ? <p className="text-xs whitespace-pre-line text-muted-foreground">{note}</p> : null}
          {formError ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="po-receive-error">
              {formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={saving} onClick={() => setStep('form')}>
              {t('edit')}
            </Button>
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={saving} onClick={() => void confirm()} data-testid="po-receive-confirm">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('confirmReceipt')}
            </Button>
          </DialogFooter>
        </div>
      )}
    </StateDialog>
  );
}
