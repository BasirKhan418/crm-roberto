'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ContactSelect, nativeSelectClass } from '@/components/contacts/ContactSelect';
import { claimText } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { createClaim } from '@/hooks/useClaims';
import { useProjects } from '@/hooks/useProjects';
import { useVehicles } from '@/hooks/useVehicles';
import { CLAIM_TYPES, type ClaimType } from '@/lib/garage/claims';

export type ClaimFormDefaults = { clientId?: string | null; vehicleId?: string | null; projectId?: string | null };

/**
 * Garage sector (§9): opening a claim. Customer → one of the vehicles linked to them → optionally one of their repair
 * orders; type, accident date / place, circumstances, insurer reference. The insurer and policy come from the vehicle
 * (server side) unless chosen here; everything else is completed on the claim page.
 */
export function ClaimFormDialog({ open, onOpenChange, defaults }: { open: boolean; onOpenChange: (open: boolean) => void; defaults?: ClaimFormDefaults }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const router = useRouter();
  const [clientId, setClientId] = useState(defaults?.clientId ?? '');
  const [vehicleId, setVehicleId] = useState(defaults?.vehicleId ?? '');
  const [projectId, setProjectId] = useState(defaults?.projectId ?? '');
  const [type, setType] = useState<ClaimType>('accident');
  const [accidentDate, setAccidentDate] = useState('');
  const [accidentPlace, setAccidentPlace] = useState('');
  const [circumstances, setCircumstances] = useState('');
  const [claimReference, setClaimReference] = useState('');
  const [insurerId, setInsurerId] = useState('');
  // Garage report 18 Dec 2026 (RG8): the vehicle's insurer and policy number are shown prefilled (and editable).
  const [policyNumber, setPolicyNumber] = useState('');
  const [insurerFromVehicle, setInsurerFromVehicle] = useState<{ _id: string; name: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const { vehicles } = useVehicles({ contactId: clientId || null, enabled: Boolean(clientId) });
  const { projects } = useProjects({ clientId: clientId || undefined, limit: 50 }, Boolean(clientId));
  const orders = projects.filter((project) => !vehicleId || !project.vehicleId || project.vehicleId === vehicleId);

  // A vehicle given by the caller (vehicle page, repair order) is prefilled once its list has loaded (adjusted during
  // render, once per vehicle).
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  // Garage browser re-test 19 Dec 2026: a customer with exactly one vehicle gets it selected (with its insurer and
  // policy), so the user does not have to pick the only choice. Done once per customer.
  const [autoPickedFor, setAutoPickedFor] = useState<string | null>(null);
  if (clientId && !vehicleId && autoPickedFor !== clientId && vehicles && vehicles.length === 1) {
    setAutoPickedFor(clientId);
    setVehicleId(vehicles[0]._id);
  }
  const preselected = vehicleId && prefilledFor !== vehicleId ? (vehicles ?? []).find((item) => item._id === vehicleId) : undefined;
  if (preselected) {
    setPrefilledFor(vehicleId);
    if (!insurerId && preselected.insurer) {
      setInsurerFromVehicle(preselected.insurer);
      setInsurerId(preselected.insurer._id);
    }
    if (!policyNumber && preselected.insurancePolicyNumber) setPolicyNumber(preselected.insurancePolicyNumber);
  }

  function chooseVehicle(id: string) {
    setPrefilledFor(id);
    setVehicleId(id);
    const vehicle = (vehicles ?? []).find((item) => item._id === id) ?? null;
    setInsurerFromVehicle(vehicle?.insurer ?? null);
    setInsurerId(vehicle?.insurer?._id ?? '');
    setPolicyNumber(vehicle?.insurancePolicyNumber ?? '');
  }

  async function submit() {
    const next: Record<string, string> = {};
    if (!clientId) next.clientId = t('validation.customerRequired');
    if (!vehicleId) next.vehicleId = t('validation.vehicleRequired');
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setPending(true);
    setApiError(null);
    const result = await createClaim({
      type,
      clientId,
      vehicleId,
      projectId: projectId || null,
      accidentDate: accidentDate || null,
      accidentPlace: accidentPlace || null,
      circumstances: circumstances || null,
      claimReference: claimReference || null,
      insurerId: insurerId || null,
      policyNumber: policyNumber.trim() || null,
    });
    setPending(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setApiError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('actions.created', { number: result.data.item.number }));
    onOpenChange(false);
    router.push(`/claims/${result.data.item._id}`);
  }

  const field = (id: string, label: string, control: React.ReactNode, error?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {control}
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="claim-form">
        <DialogHeader>
          <DialogTitle>{t('new')}</DialogTitle>
          <DialogDescription>{t('subtitle')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            {field(
              'claim-client-input',
              t('fields.customer'),
              <ClientPicker
                inputId="claim-client-input"
                value={clientId}
                onChange={(value) => {
                  setClientId(value);
                  setVehicleId('');
                  setProjectId('');
                }}
                onClientSelected={() => undefined}
                inline
                compact
              />,
              errors.clientId
            )}
          </div>
          {field(
            'claim-vehicle',
            t('fields.vehicle'),
            <select id="claim-vehicle" className={nativeSelectClass} value={vehicleId} onChange={(event) => chooseVehicle(event.target.value)} disabled={!clientId} data-testid="claim-vehicle">
              <option value="">—</option>
              {(vehicles ?? []).map((vehicle) => (
                <option key={vehicle._id} value={vehicle._id}>
                  {vehicle.plate}
                  {vehicle.make || vehicle.model ? ` · ${[vehicle.make, vehicle.model].filter(Boolean).join(' ')}` : ''}
                </option>
              ))}
            </select>,
            errors.vehicleId
          )}
          {field(
            'claim-project',
            t('fields.repairOrder'),
            <select id="claim-project" className={nativeSelectClass} value={projectId} onChange={(event) => setProjectId(event.target.value)} disabled={!clientId} data-testid="claim-project">
              <option value="">{t('fields.noRepairOrder')}</option>
              {orders.map((project) => (
                <option key={project._id} value={project._id}>
                  {project.number} · {project.name}
                </option>
              ))}
            </select>,
            errors.projectId
          )}
          {field(
            'claim-type',
            t('fields.type'),
            <select id="claim-type" className={nativeSelectClass} value={type} onChange={(event) => setType(event.target.value as ClaimType)} data-testid="claim-type">
              {CLAIM_TYPES.map((value) => (
                <option key={value} value={value}>
                  {t(`types.${value}`)}
                </option>
              ))}
            </select>,
            errors.type
          )}
          {field('claim-accident-date', t('fields.accidentDate'), <Input id="claim-accident-date" type="date" value={accidentDate} onChange={(event) => setAccidentDate(event.target.value)} />, errors.accidentDate)}
          {field('claim-accident-place', t('fields.accidentPlace'), <Input id="claim-accident-place" value={accidentPlace} maxLength={200} onChange={(event) => setAccidentPlace(event.target.value)} />, errors.accidentPlace)}
          {field('claim-reference', t('fields.claimReference'), <Input id="claim-reference" value={claimReference} maxLength={80} onChange={(event) => setClaimReference(event.target.value)} />, errors.claimReference)}
          {field('claim-insurer', t('fields.insurer'), <ContactSelect id="claim-insurer" role="insurer" value={insurerId} onChange={setInsurerId} current={insurerFromVehicle} />, errors.insurerId)}
          {field('claim-policy', t('fields.policyNumber'), <Input id="claim-policy" value={policyNumber} maxLength={80} onChange={(event) => setPolicyNumber(event.target.value)} data-testid="claim-policy" />, errors.policyNumber)}
          <div className="sm:col-span-2">
            {field(
              'claim-circumstances',
              t('fields.circumstances'),
              <Textarea id="claim-circumstances" rows={4} value={circumstances} maxLength={4000} onChange={(event) => setCircumstances(event.target.value)} />,
              errors.circumstances
            )}
          </div>
        </div>
        {apiError ? <ErrorMessage message={apiError} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" className="min-h-11" disabled={pending} onClick={() => void submit()} data-testid="claim-create">
            {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('actions.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
