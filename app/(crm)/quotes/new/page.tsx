'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import QuoteForm from '@/components/quotes/QuoteForm';

function NewQuotePageContent() {
  const { locale } = useLocale();
  const shellTitle = locale === 'fr' ? 'Nouveau devis' : 'New Quote';
  const searchParams = useSearchParams();
  const defaultClientId = searchParams.get('clientId') ?? undefined;
  const defaultVehicleId = searchParams.get('vehicleId') ?? undefined;
  const defaultProjectId = searchParams.get('projectId') ?? undefined;

  return (
    <CrmShell title={shellTitle}>
      <div data-tour-quote-form>
        <QuoteForm mode="create" defaultClientId={defaultClientId} defaultVehicleId={defaultVehicleId} defaultProjectId={defaultProjectId} />
      </div>
    </CrmShell>
  );
}

export default function NewQuotePage() {
  return (
    <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Chargement...</div>}>
      <NewQuotePageContent />
    </Suspense>
  );
}
