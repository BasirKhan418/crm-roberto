'use client';

import { useMemo, useState } from 'react';

import { CheckCircle2Icon, FileDownIcon, Loader2Icon, PenLineIcon, PlusIcon, SaveIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { fromLocalInput, toLocalInput } from '@/lib/garage/repair-order';
import SignatureCanvas from '@/components/sign/SignatureCanvas';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useProject } from '@/hooks/useProject';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useVehicleReception, type ReceptionDamage, type VehicleReceptionItem } from '@/hooks/useVehicleReception';
import { RECEPTION_ACCESSORIES, RECEPTION_DAMAGE_KINDS, RECEPTION_WARNING_LIGHTS, RECEPTION_ZONES } from '@/lib/garage/constants';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

type Draft = {
  arrivalAt: string;
  mileageKm: string;
  fuelEighths: number | null;
  batteryPercent: string;
  warningLights: string[];
  reportedIssues: string;
  requestedServices: string;
  damages: ReceptionDamage[];
  accessories: string[];
  belongings: string;
  keysCount: string;
  keysLocation: string;
  expectedPickupAt: string;
  notes: string;
};

/** What a new reception starts from: the repair order's planned times and the vehicle's last known mileage. */
export type ReceptionDefaults = { arrivalAt?: string | null; expectedPickupAt?: string | null; mileageKm?: number | null };

function draftOf(item: VehicleReceptionItem | null, defaults: ReceptionDefaults = {}): Draft {
  const fresh = item === null;
  const mileage = item?.mileageKm ?? (fresh ? defaults.mileageKm : null);
  return {
    arrivalAt: toLocalInput(item?.arrivalAt ?? (fresh ? defaults.arrivalAt : null)),
    mileageKm: mileage != null ? String(mileage) : '',
    fuelEighths: item?.fuelEighths ?? null,
    batteryPercent: item?.batteryPercent != null ? String(item.batteryPercent) : '',
    warningLights: item?.warningLights ?? [],
    reportedIssues: item?.reportedIssues ?? '',
    requestedServices: item?.requestedServices ?? '',
    damages: item?.damages ?? [],
    accessories: item?.accessories ?? [],
    belongings: item?.belongings ?? '',
    keysCount: item?.keysCount != null ? String(item.keysCount) : '',
    keysLocation: item?.keysLocation ?? '',
    expectedPickupAt: toLocalInput(item?.expectedPickupAt ?? (fresh ? defaults.expectedPickupAt : null)),
    notes: item?.notes ?? '',
  };
}

const intOrNull = (value: string) => (value.trim() === '' ? null : Number(value.replace(/\s/g, '')));

function payloadOf(draft: Draft) {
  return {
    arrivalAt: fromLocalInput(draft.arrivalAt),
    mileageKm: intOrNull(draft.mileageKm),
    fuelEighths: draft.fuelEighths,
    batteryPercent: intOrNull(draft.batteryPercent),
    warningLights: draft.warningLights,
    reportedIssues: draft.reportedIssues,
    requestedServices: draft.requestedServices,
    damages: draft.damages.map((damage) => ({ zone: damage.zone, kind: damage.kind, description: damage.description ?? '', mediaIds: damage.mediaIds })),
    accessories: draft.accessories,
    belongings: draft.belongings,
    keysCount: intOrNull(draft.keysCount),
    keysLocation: draft.keysLocation,
    expectedPickupAt: fromLocalInput(draft.expectedPickupAt),
    notes: draft.notes,
  };
}

/**
 * Garage repair order → "Reception" tab (automotive requirements §6): the vehicle reception report, mobile first.
 * Draft saved on demand; the customer signs on this device (full-screen dialog); the signed PDF is then archived.
 */
/** `readOnly` (client report 18 Dec 2026 I4): a cancelled or closed repair order — the report is shown, nothing is saved or signed. */
export function ReceptionTab({ projectId, defaults, readOnly = false }: { projectId: string; defaults?: ReceptionDefaults; readOnly?: boolean }) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.reception.${key}`, vars);
  const { reception, mutate } = useVehicleReception(projectId);
  // Garage browser re-test 19 Dec 2026 (step 4): signing moves the order to « Véhicule reçu »; the header step is reloaded.
  const { mutate: mutateProject } = useProject(projectId);
  const canEdit = !readOnly && hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'edit' });
  // Kept here: saving before the signature reloads the reception, which remounts the form (key = updatedAt).
  const [signOpen, setSignOpen] = useState(false);

  if (reception === undefined) return <Skeleton className="h-96 w-full rounded-2xl" />;
  if (reception?.status === 'signed') return <SignedReception reception={reception} projectId={projectId} />;
  if (!reception && !canEdit) {
    return <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{t('errors.notFound')}</p>;
  }
  return (
    <>
      <ReceptionForm key={reception?.updatedAt ?? 'new'} projectId={projectId} reception={reception ?? null} defaults={defaults} canEdit={canEdit} onSaved={() => mutate()} onSign={() => setSignOpen(true)} />
      {signOpen ? <ReceptionSignDialog projectId={projectId} open={signOpen} onOpenChange={setSignOpen} onSigned={() => Promise.all([mutate(), mutateProject()])} /> : null}
    </>
  );
}

function SignedReception({ reception, projectId }: { reception: VehicleReceptionItem; projectId: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.reception.${key}`, vars);
  const signedAt = reception.signature?.signedAt ? new Date(reception.signature.signedAt).toLocaleString(locale === 'en' ? 'en-GB' : 'fr-LU', { timeZone: BUSINESS_TIME_ZONE }) : '';
  return (
    <div className="space-y-4" data-testid="reception-signed">
      <div className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
        <p className="flex items-center gap-2 text-sm font-medium">
          <CheckCircle2Icon className="size-5 shrink-0" aria-hidden />
          {t('signedOn', { name: reception.signature?.signerName ?? '', date: signedAt })}
        </p>
        {reception.hasPdf ? (
          <Button asChild variant="outline" size="sm" className="min-h-11 sm:min-h-9">
            <a href={`/api/projects/${projectId}/reception/pdf`} target="_blank" rel="noopener noreferrer" data-testid="reception-pdf">
              <FileDownIcon className="size-4" aria-hidden />
              {t('downloadPdf')}
            </a>
          </Button>
        ) : null}
      </div>
      <ReceptionForm projectId={projectId} reception={reception} canEdit={false} onSaved={async () => undefined} />
    </div>
  );
}

function ReceptionForm({
  projectId,
  reception,
  defaults,
  canEdit,
  onSaved,
  onSign,
}: {
  projectId: string;
  reception: VehicleReceptionItem | null;
  defaults?: ReceptionDefaults;
  canEdit: boolean;
  onSaved: () => Promise<unknown>;
  onSign?: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.reception.${key}`, vars);
  const initial = useMemo(() => draftOf(reception, defaults), [reception, defaults]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const signed = reception?.status === 'signed';
  const readOnly = !canEdit || signed;
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const toggle = (key: 'warningLights' | 'accessories', value: string, on: boolean) =>
    setDraft((current) => ({ ...current, [key]: on ? [...new Set([...current[key], value])] : current[key].filter((item) => item !== value) }));
  const setDamage = (index: number, patch: Partial<ReceptionDamage>) =>
    setDraft((current) => ({ ...current, damages: current.damages.map((damage, position) => (position === index ? { ...damage, ...patch } : damage)) }));

  async function save() {
    setSaving(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/reception`, 'PUT', payloadOf(draft));
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    setErrors({});
    toast.success(t('saved'));
    await onSaved();
    return true;
  }

  const err = (key: string) => (errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null);

  return (
    <div className="space-y-4" data-testid="reception-form">
      {!signed ? (
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t('title')}</h2>
          <p className="text-sm text-muted-foreground">{t('description')}</p>
        </div>
      ) : null}
      <fieldset disabled={readOnly || saving} className="space-y-4">
        <section className="grid grid-cols-1 gap-3 rounded-2xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="reception-arrival">{t('arrivalAt')}</Label>
            <Input id="reception-arrival" type="datetime-local" value={draft.arrivalAt} onChange={(event) => set('arrivalAt', event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reception-mileage">{t('mileageKm')}</Label>
            <Input id="reception-mileage" inputMode="numeric" value={draft.mileageKm} onChange={(event) => set('mileageKm', event.target.value)} data-testid="reception-mileage" aria-invalid={Boolean(errors.mileageKm)} />
            {err('mileageKm')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reception-pickup">{t('expectedPickupAt')}</Label>
            <Input id="reception-pickup" type="datetime-local" value={draft.expectedPickupAt} onChange={(event) => set('expectedPickupAt', event.target.value)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <span className="text-sm font-medium">{t('fuel')}</span>
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('fuel')}>
              {Array.from({ length: 9 }, (_, value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={draft.fuelEighths === value}
                  onClick={() => set('fuelEighths', draft.fuelEighths === value ? null : value)}
                  className={cn(
                    'min-h-11 min-w-11 rounded-md border text-sm tabular-nums sm:min-h-9 sm:min-w-9',
                    draft.fuelEighths === value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted',
                  )}
                  data-testid={`reception-fuel-${value}`}
                >
                  {t('fuelValue', { value })}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reception-battery">{t('battery')}</Label>
            <Input id="reception-battery" inputMode="numeric" value={draft.batteryPercent} onChange={(event) => set('batteryPercent', event.target.value)} aria-invalid={Boolean(errors.batteryPercent)} />
            {err('batteryPercent')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reception-keys">{t('keysCount')}</Label>
            <Input id="reception-keys" inputMode="numeric" value={draft.keysCount} onChange={(event) => set('keysCount', event.target.value)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="reception-keys-location">{t('keysLocation')}</Label>
            <Input id="reception-keys-location" maxLength={200} value={draft.keysLocation} onChange={(event) => set('keysLocation', event.target.value)} />
          </div>
        </section>

        <section className="space-y-2 rounded-2xl border bg-card p-4">
          <h3 className="text-sm font-semibold">{t('warningLights')}</h3>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5">
            {RECEPTION_WARNING_LIGHTS.map((light) => (
              <label key={light} className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted/50 sm:min-h-9">
                <Checkbox checked={draft.warningLights.includes(light)} onCheckedChange={(on) => toggle('warningLights', light, on === true)} data-testid={`reception-light-${light}`} />
                {t(`lights.${light}`)}
              </label>
            ))}
          </div>
        </section>

        <section className="grid grid-cols-1 gap-3 rounded-2xl border bg-card p-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="reception-issues">{t('reportedIssues')}</Label>
            <Textarea id="reception-issues" rows={3} maxLength={4000} value={draft.reportedIssues} onChange={(event) => set('reportedIssues', event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reception-services">{t('requestedServices')}</Label>
            <Textarea id="reception-services" rows={3} maxLength={4000} value={draft.requestedServices} onChange={(event) => set('requestedServices', event.target.value)} />
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{t('damages')}</h3>
            {!readOnly ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-9"
                onClick={() => set('damages', [...draft.damages, { zone: 'front', kind: 'scratch', description: '', mediaIds: [] }])}
                disabled={draft.damages.length >= 40}
                data-testid="reception-add-damage"
              >
                <PlusIcon className="size-4" aria-hidden />
                {t('addDamage')}
              </Button>
            ) : null}
          </div>
          {draft.damages.length === 0 ? <p className="text-sm text-muted-foreground">{translate(locale, 'garage.reception.pdf.noDamage')}</p> : null}
          <ul className="space-y-2">
            {draft.damages.map((damage, index) => (
              <li key={damage._id ?? index} className="grid grid-cols-1 gap-2 rounded-xl border p-2 sm:grid-cols-[10rem_9rem_1fr_auto]" data-testid={`reception-damage-${index}`}>
                <select className={nativeSelectClass} value={damage.zone} onChange={(event) => setDamage(index, { zone: event.target.value })} aria-label={t('zone')}>
                  {RECEPTION_ZONES.map((zone) => (
                    <option key={zone} value={zone}>
                      {t(`zones.${zone}`)}
                    </option>
                  ))}
                </select>
                <select className={nativeSelectClass} value={damage.kind} onChange={(event) => setDamage(index, { kind: event.target.value })} aria-label={t('kind')}>
                  {RECEPTION_DAMAGE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`damageKinds.${kind}`)}
                    </option>
                  ))}
                </select>
                <Input value={damage.description ?? ''} maxLength={500} placeholder={t('damageDescription')} onChange={(event) => setDamage(index, { description: event.target.value })} aria-label={t('damageDescription')} />
                {!readOnly ? (
                  <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-9" aria-label={t('removeDamage')} onClick={() => set('damages', draft.damages.filter((_, position) => position !== index))}>
                    <Trash2Icon className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {err('damages')}
          <p className="text-xs text-muted-foreground">{t('photosHint')}</p>
        </section>

        <section className="space-y-2 rounded-2xl border bg-card p-4">
          <h3 className="text-sm font-semibold">{t('accessories')}</h3>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-4">
            {RECEPTION_ACCESSORIES.map((item) => (
              <label key={item} className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted/50 sm:min-h-9">
                <Checkbox checked={draft.accessories.includes(item)} onCheckedChange={(on) => toggle('accessories', item, on === true)} />
                {t(`accessoryItems.${item}`)}
              </label>
            ))}
          </div>
        </section>

        <section className="grid grid-cols-1 gap-3 rounded-2xl border bg-card p-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="reception-belongings">{t('belongings')}</Label>
            <Textarea id="reception-belongings" rows={2} maxLength={1000} value={draft.belongings} onChange={(event) => set('belongings', event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reception-notes">{t('notes')}</Label>
            <Textarea id="reception-notes" rows={2} maxLength={4000} value={draft.notes} onChange={(event) => set('notes', event.target.value)} />
          </div>
        </section>
      </fieldset>

      {!readOnly ? (
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => void save()} disabled={saving || (!dirty && Boolean(reception))} data-testid="reception-save">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SaveIcon className="size-4" aria-hidden />}
            {reception ? t('save') : t('start')}
          </Button>
          <Button
            type="button"
            className="min-h-11 sm:min-h-9"
            onClick={async () => {
              if (dirty || !reception) {
                if (!(await save())) return;
              }
              onSign?.();
            }}
            disabled={saving}
            data-testid="reception-sign"
          >
            <PenLineIcon className="size-4" aria-hidden />
            {t('sign')}
          </Button>
        </div>
      ) : null}

    </div>
  );
}

function ReceptionSignDialog({ projectId, open, onOpenChange, onSigned }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void; onSigned: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.reception.${key}`);
  const [signerName, setSignerName] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  // The dialog only mounts on the client (opened by a click): the viewport is known at the first render.
  const [padHeight] = useState(() => (typeof window === 'undefined' ? 220 : Math.round(Math.min(360, Math.max(160, window.innerHeight * 0.35)))));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/reception/sign`, 'POST', { signerName, signerEmail, signatureDataUrl: signature ?? '' });
    setPending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('signedToast'));
    onOpenChange(false);
    await onSigned();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[100dvh] w-full max-w-2xl overflow-y-auto sm:max-h-[90vh]" data-testid="reception-sign-dialog">
        <DialogTitle>{t('signTitle')}</DialogTitle>
        <DialogDescription>{t('signIntro')}</DialogDescription>
        <form onSubmit={(event) => void submit(event)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="reception-signer">{t('signerName')}</Label>
              <Input id="reception-signer" value={signerName} maxLength={200} onChange={(event) => setSignerName(event.target.value)} data-testid="reception-signer" aria-invalid={Boolean(errors.signerName)} />
              {errors.signerName ? <p className="text-xs text-destructive">{errors.signerName}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reception-signer-email">{t('signerEmail')}</Label>
              <Input id="reception-signer-email" type="email" value={signerEmail} maxLength={320} onChange={(event) => setSignerEmail(event.target.value)} aria-invalid={Boolean(errors.signerEmail)} />
              {errors.signerEmail ? <p className="text-xs text-destructive">{errors.signerEmail}</p> : null}
            </div>
          </div>
          <SignatureCanvas onSignatureChange={setSignature} label={t('sign')} height={padHeight} canvasTestId="reception-signature" clearTestId="reception-signature-clear" />
          {errors.signatureDataUrl ? <p className="text-xs text-destructive">{errors.signatureDataUrl}</p> : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={pending || !signature || signerName.trim() === ''} data-testid="reception-confirm-sign">
              {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PenLineIcon className="size-4" aria-hidden />}
              {t('confirmSign')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
