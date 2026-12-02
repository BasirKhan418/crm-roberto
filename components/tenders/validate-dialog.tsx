'use client';

import { useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useProjects } from '@/hooks/useProjects';
import { translate } from '@/lib/i18n/messages';

/** Luxembourg standard VAT rate, used when the company has no default (M04/F2). */
export const FALLBACK_VAT_RATE = 17;

export type ValidateValues = { clientId: string; date: string; defaultVatRate: number; title: string; projectId: string };

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * M04/F2: "Validate and create quote" form (client preselected from the tender, date today, default VAT from the
 * company defaults or 17 %, optional project). The workspace saves pending edits, then POSTs /validate.
 */
export function ValidateDialog({
  open,
  onOpenChange,
  initial,
  defaultVatRate,
  canViewProjects,
  busy,
  errors,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: { clientId: string | null; projectId: string | null; title: string };
  defaultVatRate: number;
  canViewProjects: boolean;
  busy: boolean;
  errors: Record<string, string>;
  onSubmit: (values: ValidateValues) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `tenders.review.ui.${key}`);
  const { projects } = useProjects({ limit: 100 }, open && canViewProjects);
  const [clientId, setClientId] = useState(initial.clientId ?? '');
  const [date, setDate] = useState(todayIso);
  const [vat, setVat] = useState(String(defaultVatRate));
  const [title, setTitle] = useState(initial.title);
  const [projectId, setProjectId] = useState(initial.projectId ?? '');
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const shown = { ...errors, ...localErrors };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const rate = Number(vat.replace(',', '.'));
    const next: Record<string, string> = {};
    if (!clientId) next.clientId = t('clientRequired');
    if (!Number.isFinite(rate) || rate < 0 || rate > 100 || vat.trim() === '') next.defaultVatRate = translate(locale, 'tenders.validation.vatInvalid');
    setLocalErrors(next);
    if (Object.keys(next).length > 0) return;
    onSubmit({ clientId, date, defaultVatRate: rate, title: title.trim(), projectId });
  }

  const error = (key: string) =>
    shown[key] ? (
      <p className="text-xs text-destructive" role="alert" id={`review-validate-${key}-error`}>
        {shown[key]}
      </p>
    ) : null;

  return (
    <ResponsivePanel open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))} title={t('validateTitle')} description={t('validateDescription')} testId="review-validate-panel">
      <form onSubmit={submit} className="space-y-4 pt-2" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="review-validate-client-input">{t('client')}</Label>
          <ClientPicker inputId="review-validate-client-input" value={clientId} onChange={setClientId} onClientSelected={() => undefined} inline />
          {error('clientId')}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="review-validate-date">{t('date')}</Label>
            <Input id="review-validate-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} data-testid="review-validate-date" />
            {error('date')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="review-validate-vat">{t('defaultVat')}</Label>
            <Input
              id="review-validate-vat"
              inputMode="decimal"
              value={vat}
              onChange={(event) => setVat(event.target.value)}
              aria-invalid={Boolean(shown.defaultVatRate)}
              data-testid="review-validate-vat"
            />
            {error('defaultVatRate')}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="review-validate-title">{t('quoteTitle')}</Label>
          <Input id="review-validate-title" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} data-testid="review-validate-title" />
          {error('title')}
        </div>
        {canViewProjects ? (
          <div className="space-y-1.5">
            <Label htmlFor="review-validate-project">{t('project')}</Label>
            <select
              id="review-validate-project"
              className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              data-testid="review-validate-project"
            >
              <option value="">{t('noProject')}</option>
              {projects.map((project) => (
                <option key={project._id} value={project._id}>
                  {project.number} · {project.name}
                </option>
              ))}
            </select>
            {error('projectId')}
          </div>
        ) : null}
        {error('general')}
        <div className="flex justify-end border-t pt-4">
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy} data-testid="review-validate-submit">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('validateSubmit')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
