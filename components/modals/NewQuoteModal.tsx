'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { RecordPicker } from '@/components/contacts/RecordPicker';
import BaseAddModal from '@/components/modals/BaseAddModal';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useLocale } from '@/components/providers/locale-provider';
import { companyText } from '@/lib/i18n/company-text';

interface NewQuoteModalProps {
  onClose: () => void;
}

export default function NewQuoteModal({ onClose }: NewQuoteModalProps) {
  const router = useRouter();
  const { locale } = useLocale();

  const t = companyText({
    en: {
      title: 'New quote',
      description: 'Pick a client to start the quote.',
      client: 'Client',
      selectClient: 'Select a client',
      cancel: 'Cancel',
      continue: 'Continue',
      clientRequired: 'Please select a client',
    },
    fr: {
      title: 'Nouveau devis',
      description: 'Choisissez un client pour démarrer le devis.',
      client: 'Client',
      selectClient: 'Sélectionner un client',
      cancel: 'Annuler',
      continue: 'Continuer',
      clientRequired: 'Veuillez sélectionner un client',
    },
  }[locale], locale);

  const [clientId, setClientId] = useState('');
  const [error, setError] = useState('');

  function handleContinue() {
    if (!clientId) {
      setError(t.clientRequired);
      return;
    }

    router.push(`/quotes/new?clientId=${encodeURIComponent(clientId)}`);
    onClose();
  }

  return (
    <BaseAddModal title={t.title} description={t.description} onClose={onClose}>
      {/* Client */}
      <div className="space-y-1.5">
        <Label htmlFor="new-quote-client">{t.client}</Label>
        <RecordPicker
          source="client"
          id="new-quote-client"
          testId="new-quote-client"
          value={clientId}
          onChange={(value) => {
            setClientId(value);
            setError('');
          }}
          noneLabel={t.selectClient}
          invalid={Boolean(error)}
        />
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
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
