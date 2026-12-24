'use client';

import { useState, type FormEvent } from 'react';

import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useClients } from '@/hooks/useClients';
import { openProjects, useProjects } from '@/hooks/useProjects';
import { apiMessageText } from '@/hooks/business-query';
import { translate } from '@/lib/i18n/messages';
import { clientPayloadFromName, sameClientName } from '@/lib/tenders/document-info';

/** Luxembourg standard VAT rate, used when the company has no default (M04/F2). */
export const FALLBACK_VAT_RATE = 17;

/** Client report 17 Dec 2026 B3/B4: billToClientId carries the syndic the document names (empty = the client). */
export type ValidateValues = { clientId: string; billToClientId: string; date: string; defaultVatRate: number; title: string; projectId: string };

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * M04/F2: "Validate and create quote" form (client preselected from the tender, date today, default VAT from the
 * company defaults or 17 %, optional project). The workspace saves pending edits, then POSTs /validate.
 * v3 I14: the subject and VAT rate come from the document when it gives them; when the document names a maître
 * d'ouvrage other than the chosen client, a warning offers to use the matching client or to create it.
 * Client report 17 Dec 2026 B3/B4: the owner (maître d'ouvrage) and the syndic are shown apart; the syndic is
 * proposed as "Facturer à" (matching client preselected, or created in one click).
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
  initial: { clientId: string | null; projectId: string | null; title: string; documentClientName?: string | null; documentSyndicName?: string | null; /** Who sent the tender: proposed as « Facturer à » (client report 24 Dec 2026 P2-03). */ senderClientId?: string | null; senderName?: string | null; senderEmail?: string | null; senderPhone?: string | null };
  defaultVatRate: number;
  canViewProjects: boolean;
  busy: boolean;
  errors: Record<string, string>;
  onSubmit: (values: ValidateValues) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `tenders.review.ui.${key}`);
  const { projects: allProjects } = useProjects({ limit: 100 }, open && canViewProjects);
  const projects = openProjects(allProjects, initial.projectId);
  const { clients, refetch: refetchClients } = useClients();
  const [pickerRefresh, setPickerRefresh] = useState(0);
  const [creatingClient, setCreatingClient] = useState(false);
  const sender = {
    name: initial.senderName?.trim() || initial.senderEmail?.trim() || null,
    match: clients.find((client) => client._id === initial.senderClientId || (initial.senderEmail && client.email?.toLowerCase() === initial.senderEmail.toLowerCase()) || (initial.senderName && sameClientName(client.fullName, initial.senderName))) ?? null,
  };
  const [clientChoice, setClientId] = useState<string | null>(initial.clientId);
  // Nobody named as client: the one who sent the tender is the client of the offer.
  const clientId = clientChoice ?? initial.senderClientId ?? sender.match?._id ?? '';
  // The syndic the document names is billed; else the sender of the tender.
  const documentSyndic = initial.documentSyndicName?.trim() || null;
  const syndicName = documentSyndic ?? sender.name;
  const syndicMatch = documentSyndic ? (clients.find((client) => sameClientName(client.fullName, documentSyndic)) ?? null) : sender.match;
  const [billToChoice, setBillToChoice] = useState<string | null>(null);
  // The syndic's client is proposed once the client list has loaded, until the user picks another one.
  const billToClientId = billToChoice ?? syndicMatch?._id ?? '';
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
    onSubmit({ clientId, billToClientId: billToClientId && billToClientId !== clientId ? billToClientId : '', date, defaultVatRate: rate, title: title.trim(), projectId });
  }

  const documentName = initial.documentClientName?.trim() || null;
  const chosen = clients.find((client) => client._id === clientId) ?? null;
  const match = documentName ? (clients.find((client) => sameClientName(client.fullName, documentName)) ?? null) : null;
  const mismatch = documentName !== null && !(chosen && sameClientName(chosen.fullName, documentName));

  async function createDocumentClient(name: string | null = documentName, select: (id: string) => void = setClientId, contact: { email?: string | null; phone?: string | null } = {}) {
    if (!name) return;
    setCreatingClient(true);
    try {
      const response = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...clientPayloadFromName(name), ...(contact.email ? { email: contact.email } : {}), ...(contact.phone ? { phone: contact.phone } : {}) }),
      });
      const body = (await response.json().catch(() => ({}))) as { data?: { _id?: string }; message?: string };
      if (!response.ok || !body.data?._id) {
        toast.error(body.message ? apiMessageText(locale, body.message) : translate(locale, 'tenderInfo.createFailed'));
        return;
      }
      select(body.data._id);
      setPickerRefresh((value) => value + 1);
      await refetchClients();
      toast.success(translate(locale, 'tenderInfo.clientCreated', { name }));
    } catch {
      toast.error(translate(locale, 'tenderInfo.createFailed'));
    } finally {
      setCreatingClient(false);
    }
  }

  const error = (key: string) =>
    shown[key] ? (
      <p className="text-xs text-destructive" role="alert" id={`review-validate-${key}-error`}>
        {shown[key]}
      </p>
    ) : null;

  return (
    <ResponsivePanel open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))} title={t('validateTitle')} description={t('validateDescription')} testId="review-validate-panel"
      // Client already known (tender import): focusing its picker would open the list over it and hide the name.
      initialFocusSelector={clientId ? '[data-testid="review-validate-submit"]' : undefined}
    >
      <form onSubmit={submit} className="space-y-4 pt-2" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="review-validate-client-input">{t('client')}</Label>
          <ClientPicker inputId="review-validate-client-input" value={clientId} onChange={setClientId} onClientSelected={() => undefined} inline refreshKey={pickerRefresh} />
          {error('clientId')}
          {mismatch && documentName ? (
            <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-sm dark:bg-amber-950/30" data-testid="review-validate-client-mismatch">
              <p className="flex items-start gap-2 text-amber-900 dark:text-amber-100">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {chosen ? translate(locale, 'tenderInfo.clientMismatch', { name: documentName }) : translate(locale, 'tenderInfo.clientNamed', { name: documentName })}
              </p>
              <div className="flex flex-wrap gap-2">
                {match ? (
                  <Button type="button" size="sm" variant="outline" className="h-auto max-w-full whitespace-normal py-1.5 text-left" onClick={() => setClientId(match._id)} data-testid="review-validate-use-client">
                    {translate(locale, 'tenderInfo.useExisting', { name: match.fullName })}
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" className="h-auto max-w-full whitespace-normal py-1.5 text-left" disabled={creatingClient} onClick={() => void createDocumentClient()} data-testid="review-validate-create-client">
                    {creatingClient ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                    {translate(locale, 'tenderInfo.createClient', { name: documentName })}
                  </Button>
                )}
              </div>
            </div>
          ) : null}
        </div>
        {syndicName ? (
          <div className="space-y-1.5" data-testid="review-validate-bill-to">
            <Label htmlFor="review-validate-bill-to-input">{t('billTo')}</Label>
            <p className="text-xs text-muted-foreground">{documentSyndic ? t('billToHint').replace('{name}', syndicName) : translate(locale, 'tenderResponse.respond.billToSender', { name: syndicName })}</p>
            <ClientPicker inputId="review-validate-bill-to-input" value={billToClientId} onChange={setBillToChoice} onClientSelected={() => undefined} inline refreshKey={pickerRefresh} />
            {!syndicMatch ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto max-w-full whitespace-normal py-1.5 text-left"
                disabled={creatingClient}
                onClick={() => void createDocumentClient(syndicName, setBillToChoice, documentSyndic ? {} : { email: initial.senderEmail, phone: initial.senderPhone })}
                data-testid="review-validate-create-syndic"
              >
                {creatingClient ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {translate(locale, 'tenderInfo.createClient', { name: syndicName })}
              </Button>
            ) : null}
          </div>
        ) : null}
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
