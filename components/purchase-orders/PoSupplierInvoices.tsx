'use client';

import { FileScanIcon, Loader2Icon } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';

import { OcrWarnings } from '@/components/expenses/OcrWarnings';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { fetchJson } from '@/hooks/useCustomFields';
import { formatCents } from '@/lib/construction/billing-ui';
import { EXPENSE_ALLOWED_MIME_TYPES, EXPENSE_MAX_FILE_SIZE_BYTES, getExpenseFileExtension } from '@/lib/expenses/upload';
import { apiMessageText } from '@/hooks/business-query';
import type { OcrWarning } from '@/lib/expenses/ocr-document-check';
import { translate } from '@/lib/i18n/messages';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

type SupplierInvoice = { _id: string; status: string; ocrStatus: string | null; supplierRef: string | null; amountInclVatCents: number; expenseDate: string | null; createdAt: string; warnings?: OcrWarning[] };

const isReading = (item: SupplierInvoice) => ['pending', 'queued', 'processing'].includes(item.ocrStatus ?? '');

/**
 * Garage sector, phase 5 (§19): supplier invoices of a purchase order. "Scan the supplier invoice" uploads the file
 * as an expense draft linked to the order (supplier and project from the order), read by the expense OCR; the user
 * completes and validates it in Expenses. Hidden for users without expense access.
 */
export function PoSupplierInvoices({ orderId }: { orderId: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.supplierInvoices.${key}`, vars);
  const key = `/api/purchase-orders/${orderId}/supplier-invoices`;
  const { data, error, mutate } = useSWR<{ success: boolean; items: SupplierInvoice[] }>(key, fetchJson, {
    // Client report 24 Dec 2026 P3-26: the line follows the reading by itself, without reloading the page.
    refreshInterval: (latest) => (latest?.items.some((item) => isReading(item)) ? 5_000 : 0),
  });
  const input = useRef<HTMLInputElement>(null);
  // One file, one draft: a second change event of the file field while it is sent is ignored.
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);

  if (error || !data) return null;

  const upload = async (file: File) => {
    if (sending.current) return;
    const mimeType = file.type === 'image/heif' ? 'image/heic' : file.type;
    if (!(EXPENSE_ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType)) return void toast.error(t('unsupported'));
    if (file.size > EXPENSE_MAX_FILE_SIZE_BYTES) return void toast.error(t('tooLarge'));
    sending.current = true;
    setBusy(true);
    try {
      const presign = await fetch('/api/expenses/upload-presign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileName: file.name, fileType: mimeType, fileSize: file.size }) });
      const signed = (await presign.json().catch(() => null)) as { success?: boolean; uploadUrl?: string; fileUrl?: string; key?: string; message?: string } | null;
      if (!presign.ok || !signed?.uploadUrl || !signed.key || !signed.fileUrl) throw new Error(apiMessageText(locale, signed?.message ?? null, 'garage.supplierInvoices.failed'));
      const put = await fetch(signed.uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': mimeType } });
      if (!put.ok) throw new Error(t('failed'));
      const attachment = { originalName: file.name, displayName: file.name, mimeType, extension: getExpenseFileExtension(file.name, mimeType), sizeBytes: file.size, storageKey: signed.key, url: signed.fileUrl, checksum: null };
      const draft = await fetch('/api/expenses/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachment, purchaseOrderId: orderId }) });
      const created = (await draft.json().catch(() => null)) as { success?: boolean; message?: string; ocrQueued?: boolean } | null;
      if (!draft.ok || !created?.success) throw new Error(apiMessageText(locale, created?.message ?? null, 'garage.supplierInvoices.failed'));
      if (created.ocrQueued === false) toast.warning(t('createdNotRead'));
      else toast.success(t('created'));
      await mutate();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : t('failed'));
    } finally {
      sending.current = false;
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="po-supplier-invoices-title" data-testid="po-supplier-invoices">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="po-supplier-invoices-title" className="text-base font-semibold">
            {t('title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('hint')}</p>
        </div>
        <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => input.current?.click()} data-testid="po-supplier-invoice-scan">
          {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <FileScanIcon className="size-4" aria-hidden />}
          {t('scan')}
        </Button>
        <input
          ref={input}
          type="file"
          accept={EXPENSE_ALLOWED_MIME_TYPES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </div>
      {data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y">
          {data.items.map((item) => (
            <li key={item._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link href={`/expenses/${item._id}`} className="min-w-0 text-sm font-medium underline-offset-2 hover:underline">
                {item.supplierRef || t(isReading(item) ? 'untitled' : 'unnamed')}
                <span className="ml-2 text-xs font-normal text-muted-foreground">{new Date(item.expenseDate ?? item.createdAt).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: BUSINESS_TIME_ZONE })}</span>
              </Link>
              <div className="flex items-center gap-2">
                {item.amountInclVatCents > 0 ? <span className="text-sm tabular-nums">{formatCents(locale === 'en' ? 'en' : 'fr', item.amountInclVatCents)}</span> : null}
                {/* The reading is said once: by the title while there is no reference yet, else by this badge. */}
                {item.ocrStatus && item.ocrStatus !== 'completed' && !(isReading(item) && !item.supplierRef) ? <Badge variant="outline">{t(`ocr.${item.ocrStatus}`)}</Badge> : null}
                <Badge variant={item.status === 'draft' ? 'secondary' : 'default'}>{t(item.status === 'draft' ? 'draft' : 'recorded')}</Badge>
              </div>
              <OcrWarnings locale={locale} warnings={item.warnings} className="w-full" testId={`po-supplier-invoice-warnings-${item._id}`} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
