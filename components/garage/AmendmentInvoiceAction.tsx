'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Loader2Icon, ReceiptIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { apiMessageText } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { invoiceAmendment, type AmendmentView } from '@/hooks/useProjectAmendments';
import { formatInvoiceDisplayNumber, translate } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { hasModuleActionAccess } from '@/lib/route-access';

/**
 * Garage sector (§8): on an ACCEPTED additional-work amendment, "Invoice this work" (invoices:create) creates its invoice
 * once and opens it; once invoiced, a link to the invoice. Nothing for other trades or other statuses.
 */
export function AmendmentInvoiceAction({ projectId, item, onInvoiced }: { projectId: string; item: AmendmentView; onInvoiced: () => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.additionalWork.${key}`, vars);
  const router = useRouter();
  const { user } = useAuthMe();
  const [busy, setBusy] = useState(false);
  if (!usesVehicles(user)) return null;

  if (item.invoiceId) {
    return (
      <Button asChild variant="outline" className="min-h-11">
        <Link href={`/invoices/${item.invoiceId}`} data-testid="amendment-invoice-link">
          <ReceiptIcon className="size-4" aria-hidden />
          {t('viewInvoice')}
        </Link>
      </Button>
    );
  }
  const canInvoice = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'invoices', action: 'create' });
  if (item.status !== 'accepted' || !canInvoice) return null;

  async function run() {
    setBusy(true);
    const result = await invoiceAmendment(projectId, item._id);
    setBusy(false);
    if (!result.ok) {
      const existing = (result.payload?.details as { invoiceId?: string } | undefined)?.invoiceId;
      toast.error(apiMessageText(locale, result.message));
      if (existing) onInvoiced();
      return;
    }
    toast.success(t('invoiced', { number: formatInvoiceDisplayNumber(locale, result.data.item.invoiceNumber) }));
    onInvoiced();
    router.push(`/invoices/${result.data.item.invoiceId}`);
  }

  return (
    <Button type="button" className="min-h-11" disabled={busy} onClick={() => void run()} data-testid="amendment-invoice">
      {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <ReceiptIcon className="size-4" aria-hidden />}
      {busy ? t('invoicing') : t('invoice')}
    </Button>
  );
}
