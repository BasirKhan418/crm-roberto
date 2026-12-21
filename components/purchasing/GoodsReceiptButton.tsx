'use client';

import { useState } from 'react';

import { TruckIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { GoodsReceiptDialog } from '@/components/purchasing/GoodsReceiptDialog';
import { Button } from '@/components/ui/button';
import { translate } from '@/lib/i18n/messages';

/** Client spec 21 Dec 2026 §5.5: « Réception de marchandises » on the field screen (big touch target). */
export function GoodsReceiptButton({ projectId, disabled }: { projectId: string; disabled?: boolean }) {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className="min-h-14 w-full whitespace-normal" disabled={disabled} onClick={() => setOpen(true)} data-testid={`field-goods-receipt-${projectId}`}>
        <TruckIcon className="size-5 shrink-0" aria-hidden />
        {translate(locale, 'purchasing.goodsReceipt.open')}
      </Button>
      {open ? <GoodsReceiptDialog open onOpenChange={setOpen} projectId={projectId} /> : null}
    </>
  );
}
