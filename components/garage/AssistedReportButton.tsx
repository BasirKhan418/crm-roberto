'use client';

import { Loader2Icon, SparklesIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';

/**
 * Garage sector (§19): "Draft with AI" on the restitution recommendations. The server drafts a summary and the
 * recommendations from the facts recorded on the repair order only; the text is added to the field for the user to
 * edit (nothing is saved). Shown only with the "Garage AI assistant" option.
 */
export function AssistedReportButton({ projectId, testDriveNotes, onText }: { projectId: string; testDriveNotes: string; onText: (text: string) => void }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.assist.${key}`);
  const { user } = useAuthMe();
  const [busy, setBusy] = useState(false);
  if (!user?.featureFlags?.aiGarageAssist) return null;

  const draft = async () => {
    setBusy(true);
    const result = await sendBusinessRequest<{ item: { summary: string; recommendations: string } }>(`/api/projects/${projectId}/assisted-report`, 'POST', {
      testDriveNotes: testDriveNotes.trim() || null,
      locale: locale === 'en' ? 'en' : 'fr',
    });
    setBusy(false);
    if (!result.ok) return void toast.error(apiMessageText(locale, result.message, 'garage.assist.errors.failed'));
    const text = [result.data.item.summary, result.data.item.recommendations].filter(Boolean).join('\n\n');
    if (!text) return void toast.info(t('empty'));
    onText(text);
    toast.success(t('done'));
  };

  return (
    <Button type="button" variant="outline" size="sm" className="h-8" disabled={busy} onClick={() => void draft()} title={t('hint')} data-testid="assisted-report-button">
      {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SparklesIcon className="size-4" aria-hidden />}
      {busy ? t('drafting') : t('draft')}
    </Button>
  );
}
