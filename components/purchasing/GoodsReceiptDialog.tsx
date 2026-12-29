'use client';

import { useState, type FormEvent, useRef } from 'react';

import { CameraIcon, CheckCircle2Icon, Loader2Icon, PackageCheckIcon } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';

import { useLocale } from '@/components/providers/locale-provider';
import { RemainingAfter } from '@/components/purchasing/RemainingAfter';
import SignatureCanvas from '@/components/sign/SignatureCanvas';
import { Button } from '@/components/ui/button';
import { useAuthMe } from '@/hooks/useAuthMe';
import { hasModuleActionAccess } from '@/lib/route-access';
import { unitText } from '@/lib/units/display';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendFormRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { formatQuantityWithUnit, parseQuantityText, toDecimalText } from '@/lib/materials/ui-format';
import { cn } from '@/lib/utils';

export type OpenOrderForReceipt = {
  _id: string;
  number: string;
  status: string;
  supplierName: string;
  projectId: string | null;
  projectLabel: string | null;
  deliveryTarget: 'depot' | 'project' | null;
  expectedDeliveryDate: string | null;
  lines: Array<{ _id: string; description: string; unit: string; quantity: number; receivedQty: number; remaining: number }>;
};

type Condition = 'complete' | 'missing' | 'damaged';
const CONDITIONS: Condition[] = ['complete', 'missing', 'damaged'];
const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf';

/**
 * Client spec 21 Dec 2026 §5.5 « Réception de marchandises » (made for a phone on site):
 *  1. the order (pre-selected from an order, or picked among the open orders of the site / company),
 *  2. photo of the delivery note (required — the camera opens on phones),
 *  3. Complet / Manquant / Endommagé + remark (required unless complete), quantities per line (all remaining by default),
 *  4. finger signature, 5. save → order « Livré » / « Livré partiellement », stock in, « Matériaux arrivés » notification.
 * POST /api/purchase-orders/[id]/goods-receipt (multipart). One receiptId per dialog: a double tap never receives twice.
 */
export function GoodsReceiptDialog({
  open,
  onOpenChange,
  projectId,
  orderId,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Lists only the open orders of this site. */
  projectId?: string | null;
  /** Pre-selected order (from the order page). */
  orderId?: string | null;
  onDone?: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.goodsReceipt.${key}`, vars);
  const query = projectId ? `?projectId=${projectId}` : '';
  const { data, isLoading, error } = useSWR<{ items: OpenOrderForReceipt[] }>(open ? `/api/purchase-orders/open-for-receipt${query}` : null, fetchJson, { revalidateOnFocus: false });
  const orders = data?.items ?? [];
  const [pickedId, setPickedId] = useState<string | null>(orderId ?? null);
  const order = orders.find((entry) => entry._id === (pickedId ?? (orders.length === 1 ? orders[0]._id : null))) ?? null;
  const openerRef = useRef<HTMLElement | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [condition, setCondition] = useState<Condition | null>(null);
  const [remark, setRemark] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [signature, setSignature] = useState<string | null>(null);
  // Client report 24 Dec 2026 P2-25: the person who receives is proposed; they can type another name.
  const { user } = useAuthMe();
  const [typedSigner, setSignedByName] = useState<string | null>(null);
  const signedByName = typedSigner ?? user?.name ?? '';
  const formRef = useRef<HTMLFormElement>(null);
  // One window for every delivery (P3-25): a manager may also record more than what was ordered.
  const canManage = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'purchaseOrders', action: 'manage' });
  const [allowOver, setAllowOver] = useState(false);
  const [found, setErrors] = useState<Record<string, string>>({});
  // A message goes away as soon as what it asks for is there, without saving again.
  const settled: Record<string, boolean> = { photo: Boolean(photo), condition: Boolean(condition), signature: Boolean(signature), remark: condition === 'complete' || Boolean(remark.trim()) };
  const errors = Object.fromEntries(Object.entries(found).filter(([key]) => !settled[key]));
  const [saving, setSaving] = useState(false);
  const [receiptId] = useState(() => {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  });

  const quantityText = (line: OpenOrderForReceipt['lines'][number]) => quantities[line._id] ?? toDecimalText(line.remaining, locale === 'fr' ? 'fr' : 'en');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!order) return;
    const next: Record<string, string> = {};
    if (!photo) next.photo = translate(locale, 'purchasing.receipt.photoRequired');
    if (!condition) next.condition = translate(locale, 'purchasing.receipt.conditionRequired');
    if (condition && condition !== 'complete' && !remark.trim()) next.remark = translate(locale, 'purchasing.receipt.remarkRequired');
    if (!signature) next.signature = translate(locale, 'purchasing.receipt.signatureRequired');
    const lines: Array<{ lineId: string; quantity: number }> = [];
    for (const line of order.lines) {
      const value = parseQuantityText(quantityText(line));
      if (value === undefined || (typeof value === 'number' && value < 0)) {
        next[`line-${line._id}`] = t('invalidQuantity');
        continue;
      }
      if (typeof value === 'number' && value > line.remaining + 1e-9 && !(canManage && allowOver)) {
        next[`line-${line._id}`] = t('moreThanRemaining', { remaining: formatQuantityWithUnit(locale, line.remaining, line.unit) });
        continue;
      }
      if (typeof value === 'number' && value > 0) lines.push({ lineId: line._id, quantity: value });
    }
    if (!next.condition && lines.length === 0 && Object.keys(next).every((key) => !key.startsWith('line-'))) next.lines = translate(locale, 'purchasing.receipt.nothingReceived');
    setErrors(next);
    if (Object.keys(next).length > 0) {
      // P3-25: the first missing thing comes into view with its message.
      window.requestAnimationFrame(() => formRef.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      return;
    }
    const form = new FormData();
    form.set('photo', photo as File);
    form.set('signature', signature as string);
    form.set('condition', condition as string);
    form.set('remark', remark.trim());
    form.set('lines', JSON.stringify(lines));
    form.set('receiptId', receiptId);
    if (canManage && allowOver) form.set('allowOverDelivery', 'true');
    if (signedByName.trim()) form.set('signedByName', signedByName.trim());
    setSaving(true);
    const result = await sendFormRequest(`/api/purchase-orders/${order._id}/goods-receipt`, form);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      const field = (result.payload?.field as string | undefined) ?? null;
      setErrors(field ? { [field]: apiMessageText(locale, result.message) } : Object.keys(fields).length ? fields : { form: apiMessageText(locale, result.message) });
      return;
    }
    toast.success(t('saved', { number: order.number }));
    onDone?.();
    onOpenChange(false);
  }

  const errorText = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-red-700 dark:text-red-300" role="alert" data-testid={`goods-receipt-error-${key}`}>
        {errors[key]}
      </p>
    ) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-xl"
        data-testid="goods-receipt-dialog"
        // Opened from state, without a trigger: the button that opened it gets the focus back (as StateDialog does).
        onOpenAutoFocus={() => {
          openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          if (!openerRef.current?.isConnected) return;
          event.preventDefault();
          openerRef.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackageCheckIcon className="size-5" aria-hidden />
            {t('title')}
          </DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            {t('loading')}
          </div>
        ) : error ? (
          <p className="text-sm text-red-700 dark:text-red-300">{t('loadFailed')}</p>
        ) : orders.length === 0 ? (
          <p className="rounded-lg border bg-muted/40 p-3 text-sm" data-testid="goods-receipt-none">
            {t('noOpenOrder')}
          </p>
        ) : (
          <form ref={formRef} className="space-y-4" onSubmit={submit} noValidate>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t('step1')}</h3>
              <ul className="space-y-2" data-testid="goods-receipt-orders">
                {orders.map((entry) => {
                  const active = order?._id === entry._id;
                  return (
                    <li key={entry._id}>
                      <button
                        type="button"
                        className={cn('w-full rounded-lg border p-3 text-left text-sm', active ? 'border-primary bg-primary/5' : 'hover:bg-muted/50')}
                        aria-pressed={active}
                        onClick={() => {
                          setPickedId(entry._id);
                          setQuantities({});
                        }}
                        data-testid={`goods-receipt-order-${entry.number}`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{entry.number}</span>
                          <span className="text-xs text-foreground/80">{translate(locale, `purchaseOrders.ui.statusLabel.${entry.status}`)}</span>
                        </span>
                        <span className="block truncate text-xs text-foreground/80">
                          {[entry.supplierName, entry.deliveryTarget === 'depot' ? translate(locale, 'purchasing.delivery.depot') : entry.projectLabel, entry.expectedDeliveryDate ? t('expected', { date: formatDay(locale, entry.expectedDeliveryDate) }) : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
            {order ? (
              <>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('step2')}</h3>
                  <label
                    htmlFor="goods-receipt-photo"
                    className={cn('flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 text-sm font-medium', photo ? 'border-emerald-600 text-emerald-800 dark:text-emerald-200' : '', errors.photo && 'border-red-600')}
                  >
                    {photo ? <CheckCircle2Icon className="size-5" aria-hidden /> : <CameraIcon className="size-5" aria-hidden />}
                    <span className="truncate">{photo ? photo.name : t('takePhoto')}</span>
                    {photo ? null : <span className="text-xs font-normal text-muted-foreground">({t('required')})</span>}
                  </label>
                  <input
                    id="goods-receipt-photo"
                    type="file"
                    accept={PHOTO_ACCEPT}
                    capture="environment"
                    className="sr-only"
                    onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
                    data-testid="goods-receipt-photo"
                  />
                  {errorText('photo')}
                </section>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('step3')}</h3>
                  <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('step3')}>
                    {CONDITIONS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={condition === value}
                        className={cn(
                          'min-h-12 rounded-lg border px-2 text-sm font-medium',
                          condition === value && value === 'complete' && 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
                          condition === value && value === 'missing' && 'border-amber-600 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100',
                          condition === value && value === 'damaged' && 'border-red-600 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100',
                        )}
                        onClick={() => setCondition(value)}
                        data-testid={`goods-receipt-condition-${value}`}
                      >
                        {translate(locale, `purchasing.receipt.conditions.${value}`)}
                      </button>
                    ))}
                  </div>
                  {errorText('condition')}
                  <div className="space-y-1.5">
                    <Label htmlFor="goods-receipt-remark">{condition && condition !== 'complete' ? t('remarkRequired') : t('remark')}</Label>
                    <Textarea id="goods-receipt-remark" rows={2} maxLength={1000} value={remark} onChange={(event) => setRemark(event.target.value)} placeholder={t('remarkPlaceholder')} data-testid="goods-receipt-remark" />
                    {errorText('remark')}
                  </div>
                  <div className="space-y-2" data-testid="goods-receipt-lines">
                    <p className="text-xs text-muted-foreground">{t('quantitiesHint')}</p>
                    {order.lines
                      .filter((line) => line.remaining > 0)
                      .map((line) => (
                        <div key={line._id} className="flex items-center gap-2">
                          <Label htmlFor={`goods-receipt-qty-${line._id}`} className="block min-w-0 flex-1 text-sm font-normal">
                            <span className="block break-words">{line.description}</span>
                            <span className="block text-xs text-muted-foreground">{t('remaining', { quantity: formatQuantityWithUnit(locale, line.remaining, line.unit) })}</span>
                            <RemainingAfter id={`goods-receipt-after-${line._id}`} remaining={line.remaining} text={quantityText(line)} unit={line.unit} />
                          </Label>
                          <Input
                            id={`goods-receipt-qty-${line._id}`}
                            className="h-11 w-28 text-right"
                            inputMode="decimal"
                            autoComplete="off"
                            value={quantityText(line)}
                            onChange={(event) => {
                              setErrors(Object.fromEntries(Object.entries(found).filter(([key]) => key !== `line-${line._id}` && key !== 'lines')));
                              setQuantities((current) => ({ ...current, [line._id]: event.target.value }));
                            }}
                            aria-invalid={Boolean(errors[`line-${line._id}`])}
                            data-testid={`goods-receipt-qty-${line._id}`}
                          />
                          <span className="w-10 text-xs text-muted-foreground">{unitText(line.unit)}</span>
                        </div>
                      ))}
                    {order.lines.map((line) => (errors[`line-${line._id}`] ? <p key={line._id} role="alert" className="text-xs text-red-700 dark:text-red-300">{`${line.description} : ${errors[`line-${line._id}`]}`}</p> : null))}
                    {errorText('lines')}
                    {canManage && order.lines.some((line) => (parseQuantityText(quantityText(line)) ?? 0) > line.remaining + 1e-9) ? (
                      <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
                        <input type="checkbox" className="mt-0.5 size-4" checked={allowOver} onChange={(event) => setAllowOver(event.target.checked)} data-testid="goods-receipt-allow-over" />
                        {t('allowOver')}
                      </label>
                    ) : null}
                  </div>
                </section>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('step4')}</h3>
                  <div className="space-y-1.5">
                    <Label htmlFor="goods-receipt-signer">{t('signedByName')}</Label>
                    <Input id="goods-receipt-signer" maxLength={200} value={signedByName} onChange={(event) => setSignedByName(event.target.value)} autoComplete="name" data-testid="goods-receipt-signer" />
                  </div>
                  <SignatureCanvas
                    onSignatureChange={setSignature}
                    label={t('signatureLabel')}
                    height={160}
                    typedFromName={{ value: signedByName, label: t('signatureFromName'), testId: 'goods-receipt-signature-typed' }}
                    canvasTestId="goods-receipt-signature"
                    clearTestId="goods-receipt-signature-clear"
                  />
                  {errorText('signature')}
                </section>
                {errors.form ? (
                  <p className="text-sm text-red-700 dark:text-red-300" role="alert">
                    {errors.form}
                  </p>
                ) : null}
                <DialogFooter>
                  <Button type="button" variant="outline" className="min-h-12 sm:min-h-9" onClick={() => onOpenChange(false)} disabled={saving}>
                    {t('cancel')}
                  </Button>
                  <Button type="submit" className="min-h-12 sm:min-h-9" disabled={saving} data-testid="goods-receipt-submit">
                    {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PackageCheckIcon className="size-4" aria-hidden />}
                    {t('submit')}
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('pickOrder')}</p>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
