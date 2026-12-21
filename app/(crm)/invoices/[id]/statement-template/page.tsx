'use client';

import { useParams } from 'next/navigation';

import { StatementTemplateWorkspace } from '@/components/invoices/StatementTemplateWorkspace';

/** Client spec 21 Dec 2026 §4.2: « Remplir le modèle de l'entreprise générale » for a situation. */
export default function StatementTemplatePage() {
  const params = useParams<{ id: string }>();
  return <StatementTemplateWorkspace invoiceId={params.id} />;
}
