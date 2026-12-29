'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ArrowLeftIcon, CheckIcon, ExternalLinkIcon, Loader2Icon, PackageCheckIcon, PackageOpenIcon, SendIcon, Trash2Icon, XCircleIcon } from 'lucide-react';
import { toast } from 'sonner';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { StateDialog } from '@/components/materials/StateDialog';
import { PoRiskBadges, PoStatusBadge } from '@/components/purchase-orders/po-badges';
import { PoLinesEditor } from '@/components/purchase-orders/PoLinesEditor';
import { PoReasonDialog, type PoReasonAction } from '@/components/purchase-orders/PoReasonDialog';
import { PoReceiveDialog } from '@/components/purchase-orders/PoReceiveDialog';
import { PoSupplierInvoices } from '@/components/purchase-orders/PoSupplierInvoices';
import { PoSendDialog } from '@/components/purchase-orders/PoSendDialog';
import { GoodsReceiptDialog } from '@/components/purchasing/GoodsReceiptDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { OrderWarnings } from '@/components/purchasing/OrderWarnings';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { usePurchaseOrder, useRefreshPurchaseOrders, type PurchaseOrderItem } from '@/hooks/usePurchaseOrders';
import { formatDateTime, formatDay } from '@/lib/business-center/format';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import type { PurchaseOrdersUiAccess } from '@/lib/materials/ui-access';
import { formatQuantityWithUnit, remainingLineQty } from '@/lib/materials/ui-format';
import { availablePoActions, canEditPoLines, canValidateAndSend, type PoActionContext, type PoBarAction } from '@/lib/materials/ui-po';

type Dialog = { kind: 'reason'; action: PoReasonAction } | { kind: 'send' } | { kind: 'receive' } | { kind: 'goodsReceipt' } | { kind: 'delete' } | null;

/** Read-only lines (every status but an editable draft). Money only when the API returned it. */
function LinesTable({ locale, order }: { locale: TranslationLocale; order: PurchaseOrderItem }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  return (
    <section className="space-y-2 rounded-2xl border bg-card p-4" aria-labelledby="po-lines-title">
      <h2 id="po-lines-title" className="text-base font-semibold">
        {t('linesTitle')}
      </h2>
      <ol className="divide-y">
        {order.lines.map((line, index) => (
          <li key={line._id} className="space-y-1 py-2 text-sm" data-testid={`po-line-${index}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 font-semibold">
                <span className="text-muted-foreground">{index + 1}. </span>
                {line.description}
              </p>
              {typeof line.totalExclTax === 'number' ? (
                <span className="font-semibold whitespace-nowrap">
                  <MoneyOrHidden euros={line.totalExclTax} />
                </span>
              ) : null}
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">{t('ordered')}</dt>
                <dd data-testid={`po-line-ordered-${index}`}>{formatQuantityWithUnit(locale, line.quantity, line.unit)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('received')}</dt>
                <dd>{formatQuantityWithUnit(locale, line.receivedQty, line.unit)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('remaining')}</dt>
                <dd>{formatQuantityWithUnit(locale, remainingLineQty(line), line.unit)}</dd>
              </div>
              {typeof line.unitPriceExclTax === 'number' ? (
                <div>
                  <dt className="text-muted-foreground">{t('unitPrice')}</dt>
                  <dd>
                    <MoneyOrHidden euros={line.unitPriceExclTax} /> · {t('vatShort', { rate: line.vatRate })}
                  </dd>
                </div>
              ) : null}
            </dl>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Totals({ locale, order }: { locale: TranslationLocale; order: PurchaseOrderItem }) {
  if (typeof order.totalExclTax !== 'number') return null;
  const t = (key: string) => translate(locale, `purchaseOrders.ui.${key}`);
  return (
    <dl className="grid grid-cols-3 gap-2" data-testid="po-totals">
      <div className="rounded-xl border bg-card p-3">
        <dt className="text-xs text-muted-foreground">{t('totalExclTax')}</dt>
        <dd className="text-sm font-semibold" data-testid="po-total-excl">
          <MoneyOrHidden euros={order.totalExclTax} />
        </dd>
      </div>
      <div className="rounded-xl border bg-card p-3">
        <dt className="text-xs text-muted-foreground">{t('totalVat')}</dt>
        <dd className="text-sm font-semibold">
          <MoneyOrHidden euros={order.totalVat} />
        </dd>
      </div>
      <div className="rounded-xl border bg-card p-3">
        <dt className="text-xs text-muted-foreground">{t('totalInclTax')}</dt>
        <dd className="text-sm font-semibold" data-testid="po-total-incl">
          <MoneyOrHidden euros={order.totalInclTax} />
        </dd>
      </div>
    </dl>
  );
}

/** Deliveries, newest first, with the quantities per line and the delivery-note photo when one was attached. */
function ReceiptsTimeline({ locale, order, canViewMedia }: { locale: TranslationLocale; order: PurchaseOrderItem; canViewMedia: boolean }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const lines = new Map(order.lines.map((line) => [line._id, line]));
  const receipts = [...order.receipts].sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
  return (
    <section className="space-y-2 rounded-2xl border bg-card p-4" aria-labelledby="po-receipts-title" data-testid="po-receipts">
      <h2 id="po-receipts-title" className="text-base font-semibold">
        {t('receiptsTitle')}
      </h2>
      {receipts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noReceipts')}</p>
      ) : (
        <ol className="relative space-y-3 border-l pl-4">
          {receipts.map((receipt) => (
            <li key={receipt._id} className="relative text-sm" data-testid={`po-receipt-${receipt._id}`}>
              <span className="absolute top-1.5 -left-[1.3rem] size-2.5 rounded-full bg-emerald-600" aria-hidden />
              <p className="font-semibold">{formatDateTime(locale, receipt.receivedAt)}</p>
              {receipt.receivedBy ? <p className="text-xs text-muted-foreground">{t('receivedBy', { name: receipt.receivedBy.name })}</p> : null}
              <ul className="mt-1 space-y-0.5 text-xs">
                {receipt.lines.map((entry) => {
                  const line = lines.get(entry.lineId);
                  return (
                    <li key={entry.lineId}>
                      {line?.description ?? '–'} · {formatQuantityWithUnit(locale, entry.quantity, line?.unit)}
                    </li>
                  );
                })}
              </ul>
              {receipt.condition ? (
                <span
                  className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${
                    receipt.condition === 'complete'
                      ? 'border-emerald-600 text-emerald-800 dark:text-emerald-200'
                      : receipt.condition === 'missing'
                        ? 'border-amber-600 text-amber-800 dark:text-amber-200'
                        : 'border-red-600 text-red-800 dark:text-red-200'
                  }`}
                  data-testid={`po-receipt-condition-${receipt._id}`}
                >
                  {translate(locale, `purchasing.receipt.conditions.${receipt.condition}`)}
                </span>
              ) : null}
              {receipt.note ? <p className="mt-1 text-xs whitespace-pre-line">{receipt.note}</p> : null}
              {receipt.photoUrl || receipt.signatureUrl ? (
                <div className="mt-1 flex flex-wrap items-end gap-3">
                  {receipt.photoUrl ? (
                    <a href={receipt.photoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2" data-testid={`po-receipt-photo-${receipt._id}`}>
                      <ExternalLinkIcon className="size-3" aria-hidden />
                      {t('openDeliveryNote')}
                    </a>
                  ) : null}
                  {receipt.signatureUrl ? (
                    <figure className="space-y-0.5">
                      {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-checked file route */}
                      <img src={receipt.signatureUrl} alt={translate(locale, 'purchasing.goodsReceipt.signatureAlt')} className="h-12 w-auto rounded border bg-white" data-testid={`po-receipt-signature-${receipt._id}`} />
                      {receipt.signedByName ? <figcaption className="text-xs text-muted-foreground">{receipt.signedByName}</figcaption> : null}
                    </figure>
                  ) : null}
                </div>
              ) : null}
              {receipt.deliveryNoteMediaId && order.projectId && canViewMedia ? (
                <a
                  href={`/api/projects/${order.projectId}/media/${receipt.deliveryNoteMediaId}/file?variant=original`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2"
                >
                  <ExternalLinkIcon className="size-3" aria-hidden />
                  {t('openDeliveryNote')}
                </a>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const ORDER_NOT_LEFT: ReadonlySet<string> = new Set(['draft', 'pending_approval', 'approved']);

const BAR_ICONS: Partial<Record<PoBarAction, typeof CheckIcon>> = {
  submit: SendIcon,
  approve: CheckIcon,
  reject: XCircleIcon,
  send: SendIcon,
  resend: SendIcon,
  receive: PackageOpenIcon,
  delete: Trash2Icon,
};

const BAR_TEST_IDS: Partial<Record<PoBarAction, string>> = {
  submit: 'po-submit',
  approve: 'po-approve',
  reject: 'po-reject-open',
  send: 'po-send-open',
  resend: 'po-send-open',
  receive: 'po-receive-open',
  close_short: 'po-close-short-open',
  cancel: 'po-cancel-open',
  delete: 'po-delete-open',
};

/**
 * M06/F2: one purchase order: header (number, supplier, project link, status, expected day, risks), lines (editable in
 * draft, totals from the server after saving), an action bar driven by the status + the caller's rights
 * (lib/materials/ui-po.ts availablePoActions), Send / Receive / reason dialogs and the receipts timeline.
 */
export function PurchaseOrderDetail({ id, access, userId, role, canViewMedia, finalise = false }: { id: string; access: PurchaseOrdersUiAccess; userId: string; role: string | null; canViewMedia: boolean; /** Opens « Valider et envoyer » (from the creation window). */ finalise?: boolean }) {
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchaseOrders.ui.${key}`, vars);
  const { order, isLoading, error, mutate } = usePurchaseOrder(id);
  const refreshAll = useRefreshPurchaseOrders();
  const [dialog, setDialog] = useState<Dialog>(finalise ? { kind: 'send' } : null);
  const [busy, setBusy] = useState<PoBarAction | null>(null);
  const [dirty, setDirty] = useState(false);

  const applyOrder = (next: PurchaseOrderItem) => {
    void mutate({ success: true, item: next }, { revalidate: false });
    void refreshAll();
  };
  const close = (open: boolean) => {
    if (open) return;
    setDialog(null);
    if (finalise) router.replace(`/purchase-orders/${id}`);
  };

  if (error) {
    return (
      <div className="space-y-3">
        <ErrorMessage message={error.status === 404 ? t('notFound') : t('loadFailed')} />
        <div className="flex gap-2">
          {error.status !== 404 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          ) : null}
          <Button asChild variant="outline" size="sm">
            <Link href="/purchase-orders">{t('backToList')}</Link>
          </Button>
        </div>
      </div>
    );
  }
  if (isLoading || !order) {
    return (
      <div className="space-y-3" role="status" aria-label={t('loading')}>
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  const editable = canEditPoLines(order.status, access.canEdit);
  const actionContext: PoActionContext = {
    status: order.status,
    hasReceipts: order.receipts.length > 0,
    submittedById: order.submittedBy?._id ?? null,
    userId,
    role,
    rights: { canEdit: access.canEdit, canManage: access.canManage, canDelete: access.canDelete },
  };
  const actions = availablePoActions(actionContext);
  // Client report 27 Dec 2026 UX-21: one step for who may approve; the others keep « Soumettre » then « Valider ».
  const canFinalise = canValidateAndSend(actionContext);
  // Client spec 21 Dec 2026 §5.5: the mobile receipt (photo + condition + signature) on every order still to deliver.
  const canGoodsReceipt = access.canEdit && (order.status === 'sent' || order.status === 'partially_received');
  const approveBlocked = actions.find((entry) => entry.action === 'approve')?.disabledReason === 'approver_is_requester';

  async function runDirect(action: 'submit' | 'approve') {
    if (!order) return;
    setBusy(action);
    const result = await sendBusinessRequest<{ item: PurchaseOrderItem }>(`/api/purchase-orders/${order._id}/${action}`, 'POST');
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      void mutate();
      return;
    }
    toast.success(t(`done.${action}`, { number: order.number }));
    applyOrder(result.data.item);
  }

  async function remove() {
    if (!order) return;
    setBusy('delete');
    const result = await sendBusinessRequest(`/api/purchase-orders/${order._id}`, 'DELETE');
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('done.delete', { number: order.number }));
    setDialog(null);
    void refreshAll();
    router.push('/purchase-orders');
  }

  function onAction(action: PoBarAction) {
    if (action === 'submit' || action === 'approve') void runDirect(action);
    else if (action === 'reject' || action === 'cancel' || action === 'close_short') setDialog({ kind: 'reason', action });
    else if (action === 'send' || action === 'resend') setDialog({ kind: 'send' });
    else if (action === 'receive') setDialog({ kind: 'receive' });
    else if (action === 'delete') setDialog({ kind: 'delete' });
  }

  return (
    <div className="space-y-4">
      <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-11 sm:min-h-8">
        <Link href="/purchase-orders">
          <ArrowLeftIcon className="size-4" aria-hidden />
          {t('backToList')}
        </Link>
      </Button>

      {ORDER_NOT_LEFT.has(order.status) ? <OrderWarnings address={order.deliveryAddress} contact={order.deliveryContact ?? null} toSite={order.deliveryTarget === 'project'} overOrders={order.overOrders ?? []} /> : null}

      <header className="space-y-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-heading text-2xl font-bold tracking-tight" data-testid="po-number">
              {order.number}
            </h1>
            <p className="text-sm break-words text-muted-foreground">{order.supplier?.name ?? '–'}</p>
          </div>
          <PoStatusBadge locale={locale} status={order.status} testId="po-status" />
        </div>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">{t('project')}</dt>
            <dd>
              {order.project ? (
                access.canViewProjects ? (
                  <Link href={`/projects/${order.project._id}?tab=materials`} className="underline underline-offset-2" data-testid="po-project-link">
                    {`${order.project.number} ${order.project.name}`.trim()}
                  </Link>
                ) : (
                  `${order.project.number} ${order.project.name}`.trim()
                )
              ) : (
                t('noProject')
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('expectedDate')}</dt>
            <dd data-testid="po-expected-date">{order.expectedDeliveryDate ? formatDay(locale, order.expectedDeliveryDate) : t('notSet')}</dd>
          </div>
          <div className="sm:col-span-3">
            <dt className="text-xs text-muted-foreground">{translate(locale, 'purchasing.delivery.deliverTo')}</dt>
            <dd className="whitespace-pre-line" data-testid="po-delivery-address">
              {order.deliveryTarget ? (
                <span className="font-medium" data-testid="po-delivery-target">
                  {translate(locale, order.deliveryTarget === 'depot' ? 'purchasing.delivery.depot' : 'purchasing.delivery.site')}
                  {' · '}
                </span>
              ) : null}
              {order.deliveryAddress || t('notSet')}
              {order.deliveryContact ? (
                <span className="block text-xs text-muted-foreground" data-testid="po-delivery-contact">
                  {translate(locale, 'purchasing.delivery.siteLead', { name: order.deliveryContact.name ?? '–', phone: order.deliveryContact.phone ?? '–' })}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('requestedBy')}</dt>
            <dd>{order.requestedBy?.name ?? '–'}</dd>
          </div>
          {order.submittedBy ? (
            <div>
              <dt className="text-xs text-muted-foreground">{t('submittedBy')}</dt>
              <dd>{order.submittedBy.name}</dd>
            </div>
          ) : null}
          {order.approvedBy ? (
            <div>
              <dt className="text-xs text-muted-foreground">{t('approvedBy')}</dt>
              <dd>{order.approvedBy.name}</dd>
            </div>
          ) : null}
          {order.sentAt ? (
            <div>
              <dt className="text-xs text-muted-foreground">{t('sentAt')}</dt>
              <dd>
                {formatDateTime(locale, order.sentAt)}
                {order.sentTo.length > 0 ? <span className="block text-xs break-words text-muted-foreground">{order.sentTo.join(', ')}</span> : null}
              </dd>
            </div>
          ) : null}
        </dl>
        <PoRiskBadges locale={locale} flags={order.riskFlags} testIdPrefix="po-risk" />
        {order.status === 'draft' && order.rejectedReason ? (
          <p className="rounded-lg border border-amber-700 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100" data-testid="po-rejected-reason">
            {t('rejectedWith', { reason: order.rejectedReason })}
          </p>
        ) : null}
        {order.status === 'cancelled' && order.cancelReason ? <p className="text-sm text-muted-foreground">{t('cancelledWith', { reason: order.cancelReason })}</p> : null}
        {order.hasPdf && order.pdfUrl ? (
          <a href={order.pdfUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-2" data-testid="po-pdf-link">
            <ExternalLinkIcon className="size-4" aria-hidden />
            {t('previewPdf')}
          </a>
        ) : null}
      </header>

      {actions.length > 0 || canGoodsReceipt ? (
        <div className="space-y-2" data-testid="po-action-bar">
          <div className="flex flex-wrap gap-2">
            {canGoodsReceipt ? (
              <Button type="button" className="min-h-11 flex-1 sm:min-h-9 sm:flex-none" disabled={busy !== null} onClick={() => setDialog({ kind: 'goodsReceipt' })} data-testid="po-goods-receipt-open">
                <PackageCheckIcon className="size-4" aria-hidden />
                {translate(locale, 'purchasing.goodsReceipt.open')}
              </Button>
            ) : null}
            {canFinalise ? (
              <Button type="button" className="min-h-11 flex-1 sm:min-h-9 sm:flex-none" disabled={busy !== null || dirty} aria-describedby={dirty ? 'po-unsaved' : undefined} onClick={() => setDialog({ kind: 'send' })} data-testid="po-validate-send-open">
                <SendIcon className="size-4" aria-hidden />
                {t('actions.validateSend')}
              </Button>
            ) : null}
            {/* Client report 24 Dec 2026 P3-25: one button for a delivery. */}
            {actions.filter(({ action }) => !(canGoodsReceipt && action === 'receive')).map(({ action, disabledReason }) => {
              const Icon = BAR_ICONS[action];
              const primary = (!canFinalise && (action === 'submit' || action === 'approve')) || action === 'send' || action === 'receive';
              const blockedByDraft = dirty && (action === 'submit' || action === 'delete');
              return (
                <Button
                  key={action}
                  type="button"
                  variant={primary ? 'default' : 'outline'}
                  className="min-h-11 flex-1 sm:min-h-9 sm:flex-none"
                  disabled={Boolean(disabledReason) || busy !== null || blockedByDraft}
                  aria-describedby={disabledReason ? 'po-approve-blocked' : blockedByDraft ? 'po-unsaved' : undefined}
                  onClick={() => onAction(action)}
                  data-testid={BAR_TEST_IDS[action]}
                >
                  {busy === action ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
                  {t(`actions.${action}`)}
                </Button>
              );
            })}
          </div>
          {approveBlocked ? (
            <p id="po-approve-blocked" className="text-sm text-muted-foreground" data-testid="po-approve-blocked">
              {t('approverIsRequesterHint')}
            </p>
          ) : null}
          {dirty ? (
            <p id="po-unsaved" className="text-sm text-amber-800 dark:text-amber-200">
              {t('unsavedLines')}
            </p>
          ) : null}
        </div>
      ) : null}

      <Totals locale={locale} order={order} />
      {editable ? <PoLinesEditor key={order.updatedAt ?? order._id} order={order} canViewCost={access.canViewCost} onSaved={applyOrder} onDirtyChange={setDirty} /> : <LinesTable locale={locale} order={order} />}
      {!editable && order.notes ? (
        <section className="rounded-2xl border bg-card p-4 text-sm" aria-labelledby="po-notes-title">
          <h2 id="po-notes-title" className="text-base font-semibold">
            {t('notes')}
          </h2>
          <p className="mt-1 whitespace-pre-line">{order.notes}</p>
        </section>
      ) : null}
      <ReceiptsTimeline locale={locale} order={order} canViewMedia={canViewMedia} />
      {order.status !== 'draft' && order.status !== 'cancelled' ? <PoSupplierInvoices orderId={order._id} /> : null}

      {dialog?.kind === 'reason' ? <PoReasonDialog order={order} action={dialog.action} onOpenChange={close} onDone={applyOrder} /> : null}
      {dialog?.kind === 'send' && (canFinalise || order.status === 'approved' || order.status === 'sent') ? <PoSendDialog order={order} onOpenChange={close} onDone={applyOrder} onRefresh={() => void refreshAll()} /> : null}
      {dialog?.kind === 'receive' ? <PoReceiveDialog order={order} canManage={access.canManage} canAttachDeliveryNote={access.canAttachDeliveryNote} onOpenChange={close} onDone={applyOrder} /> : null}
      {dialog?.kind === 'goodsReceipt' ? (
        <GoodsReceiptDialog
          open
          onOpenChange={close}
          orderId={order._id}
          projectId={order.projectId}
          onDone={() => {
            void mutate();
            void refreshAll();
          }}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <StateDialog open onOpenChange={close} title={t('confirm.delete', { number: order.number })} description={t('confirmDescription.delete')} testId="po-delete-dialog">
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setDialog(null)}>
              {t('back')}
            </Button>
            <Button type="button" variant="destructive" className="min-h-11 sm:min-h-9" disabled={busy === 'delete'} onClick={() => void remove()} data-testid="po-delete-confirm">
              {busy === 'delete' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('actions.delete')}
            </Button>
          </DialogFooter>
        </StateDialog>
      ) : null}
    </div>
  );
}
