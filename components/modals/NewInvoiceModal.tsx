'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { RecordPicker } from '@/components/contacts/RecordPicker';
import BaseAddModal from '@/components/modals/BaseAddModal';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useLocale } from '@/components/providers/locale-provider';
import { companyText } from '@/lib/i18n/company-text';

interface NewInvoiceModalProps {
  onClose: () => void;
}

export default function NewInvoiceModal({ onClose }: NewInvoiceModalProps) {
  const router = useRouter();
  const { locale } = useLocale();

  const t = companyText({
    en: {
      title: 'New invoice',
      description: 'Pick a client and a due date to start the invoice.',
      client: 'Client',
      selectClient: 'Select a client',
      dueDate: 'Due date',
      cancel: 'Cancel',
      continue: 'Continue',
      clientRequired: 'Please select a client',
      dueDateRequired: 'Due date is required',
    },
    fr: {
      title: 'Nouvelle facture',
      description: 'Choisissez un client et une échéance pour démarrer la facture.',
      client: 'Client',
      selectClient: 'Sélectionner un client',
      dueDate: 'Échéance',
      cancel: 'Annuler',
      continue: 'Continuer',
      clientRequired: 'Veuillez sélectionner un client',
      dueDateRequired: "L'échéance est requise",
    },
  }[locale], locale);

  const [clientId, setClientId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [errors, setErrors] = useState<{ clientId?: string; dueDate?: string }>({});

  function handleContinue() {
    const nextErrors: { clientId?: string; dueDate?: string } = {};
    if (!clientId) nextErrors.clientId = t.clientRequired;
    if (!dueDate) nextErrors.dueDate = t.dueDateRequired;
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const params = new URLSearchParams({ clientId, dueDate });
    router.push(`/invoices/new?${params.toString()}`);
    onClose();
  }

  return (
    <BaseAddModal title={t.title} description={t.description} onClose={onClose}>
      {/* Client */}
      <div className="space-y-1.5">
        <Label htmlFor="new-invoice-client">{t.client}</Label>
        <RecordPicker
          source="client"
          id="new-invoice-client"
          testId="new-invoice-client"
          value={clientId}
          onChange={(value) => setClientId(value)}
          noneLabel={t.selectClient}
          invalid={Boolean(errors.clientId)}
        />
        {errors.clientId ? <p className="text-xs text-destructive">{errors.clientId}</p> : null}
      </div>

      {/* Due date */}
      <div className="space-y-1.5">
        <Label htmlFor="new-invoice-due">{t.dueDate}</Label>
        <input
          id="new-invoice-due"
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        {errors.dueDate ? <p className="text-xs text-destructive">{errors.dueDate}</p> : null}
      </div>

      {/* Footer */}
      <div className="flex gap-2 pt-1">
        <Button type="button" variant="outline" className="flex-1" onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="button" className="flex-1" onClick={handleContinue}>
          {t.continue}
        </Button>
      </div>
    </BaseAddModal>
  );
}
