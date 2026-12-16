'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { nativeSelectClass } from '@/components/contacts/ContactSelect';
import { parseDepths, tyreText } from '@/components/garage/tyres/tyre-ui';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { createTyreSet, updateTyreSet, type TyreSetInput, type TyreSetItem } from '@/hooks/useTyres';
import { useVehicles } from '@/hooks/useVehicles';
import { formatCentsInput, parseEuroInputToCents } from '@/lib/tenders/review-editor';
import { TYRE_CONDITIONS, TYRE_QUANTITY_MAX, TYRE_SEASONS, type TyreCondition, type TyreSeason } from '@/lib/garage/tyres';

export type TyreFormDefaults = { clientId?: string | null; vehicleId?: string | null };

/**
 * Garage sector (§12): create or edit a tyre set. Customer → one of their vehicles; season, brand, size, condition,
 * tread depth per tyre; on creation, where the set is (stored at a location, or mounted on the vehicle). Status
 * changes afterwards go through the set's actions.
 */
export function TyreFormDialog({ open, onOpenChange, set, defaults, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; set?: TyreSetItem | null; defaults?: TyreFormDefaults; onSaved: (item: TyreSetItem) => void }) {
  const { locale } = useLocale();
  const t = tyreText(locale);
  const editing = Boolean(set);
  const [clientId, setClientId] = useState(set?.client?._id ?? defaults?.clientId ?? '');
  const [vehicleId, setVehicleId] = useState(set?.vehicle?._id ?? defaults?.vehicleId ?? '');
  const [season, setSeason] = useState<TyreSeason>(set?.season ?? 'winter');
  const [brand, setBrand] = useState(set?.brand ?? '');
  const [model, setModel] = useState(set?.model ?? '');
  const [size, setSize] = useState(set?.size ?? '');
  const [loadSpeedIndex, setLoadSpeedIndex] = useState(set?.loadSpeedIndex ?? '');
  const [quantity, setQuantity] = useState(String(set?.quantity ?? 4));
  const [withRims, setWithRims] = useState(set?.withRims ?? false);
  const [condition, setCondition] = useState<TyreCondition>(set?.condition ?? 'good');
  const [tread, setTread] = useState<string[]>(() => {
    const values = (set?.treadDepthsMm ?? []).map(String);
    return Array.from({ length: Math.max(4, values.length) }, (_, index) => values[index] ?? '');
  });
  const [dot, setDot] = useState(set?.dot ?? '');
  const [status, setStatus] = useState<'stored' | 'mounted'>('stored');
  const [location, setLocation] = useState(set?.location ?? '');
  const [fee, setFee] = useState(formatCentsInput(set?.storageFeeCents ?? null, locale === 'en' ? 'en' : 'fr'));
  const [notes, setNotes] = useState(set?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { vehicles } = useVehicles({ contactId: clientId || null, enabled: Boolean(clientId) });

  async function submit() {
    const depths = parseDepths(tread);
    const body: TyreSetInput = {
      vehicleId: vehicleId || null,
      season,
      brand: brand || null,
      model: model || null,
      size: size || null,
      loadSpeedIndex: loadSpeedIndex || null,
      quantity: Number(quantity) || 4,
      withRims,
      condition,
      treadDepthsMm: depths,
      dot: dot || null,
      storageFeeCents: fee.trim() ? parseEuroInputToCents(fee) : null,
      notes: notes || null,
    };
    if (!editing) {
      body.clientId = clientId;
      body.status = status;
      body.location = status === 'stored' ? location || null : null;
    } else if (set?.status === 'stored') {
      body.location = location || null;
    }
    if (!editing && !clientId) {
      setErrors({ clientId: t('errors.customerNotFound') });
      return;
    }
    setPending(true);
    setApiError(null);
    const result = editing && set ? await updateTyreSet(set._id, body) : await createTyreSet(body);
    setPending(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setApiError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(editing ? t('actions.saved') : t('actions.created', { number: result.data.item.number }));
    if (result.data.sharedLocation.length) toast.info(t('sharedLocation', { numbers: result.data.sharedLocation.join(', ') }));
    onSaved(result.data.item);
    onOpenChange(false);
  }

  const errorFor = (key: string) => Object.entries(errors).find(([field]) => field === key || field.startsWith(`${key}.`))?.[1];
  const field = (id: string, label: string, control: React.ReactNode, key?: string, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {control}
      {key && errorFor(key) ? (
        <p className="text-xs text-destructive" role="alert">
          {errorFor(key)}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
  const storedLocation = editing ? set?.status === 'stored' : status === 'stored';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="tyre-form">
        <DialogHeader>
          <DialogTitle>{editing ? `${t('actions.edit')} · ${set?.number}` : t('new')}</DialogTitle>
          <DialogDescription>{t('subtitle')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!editing ? (
            <div className="sm:col-span-2">
              {field(
                'tyre-client-input',
                t('fields.customer'),
                <ClientPicker
                  inputId="tyre-client-input"
                  value={clientId}
                  onChange={(value) => {
                    setClientId(value);
                    setVehicleId('');
                  }}
                  onClientSelected={() => undefined}
                  inline
                  compact
                />,
                'clientId'
              )}
            </div>
          ) : null}
          {field(
            'tyre-vehicle',
            t('fields.vehicle'),
            <select id="tyre-vehicle" className={nativeSelectClass} value={vehicleId} onChange={(event) => setVehicleId(event.target.value)} disabled={!clientId} data-testid="tyre-vehicle">
              <option value="">{t('fields.noVehicle')}</option>
              {set?.vehicle && !(vehicles ?? []).some((vehicle) => vehicle._id === set.vehicle?._id) ? <option value={set.vehicle._id}>{set.vehicle.plate}</option> : null}
              {(vehicles ?? []).map((vehicle) => (
                <option key={vehicle._id} value={vehicle._id}>
                  {vehicle.plate}
                  {vehicle.make || vehicle.model ? ` · ${[vehicle.make, vehicle.model].filter(Boolean).join(' ')}` : ''}
                </option>
              ))}
            </select>,
            'vehicleId'
          )}
          {field(
            'tyre-season',
            t('fields.season'),
            <select id="tyre-season" className={nativeSelectClass} value={season} onChange={(event) => setSeason(event.target.value as TyreSeason)}>
              {TYRE_SEASONS.map((value) => (
                <option key={value} value={value}>
                  {t(`seasons.${value}`)}
                </option>
              ))}
            </select>,
            'season'
          )}
          {field('tyre-brand', t('fields.brand'), <Input id="tyre-brand" value={brand} maxLength={60} onChange={(event) => setBrand(event.target.value)} />, 'brand')}
          {field('tyre-model', t('fields.model'), <Input id="tyre-model" value={model} maxLength={80} onChange={(event) => setModel(event.target.value)} />, 'model')}
          {field('tyre-size', t('fields.size'), <Input id="tyre-size" value={size} maxLength={30} placeholder="205/55 R16" onChange={(event) => setSize(event.target.value)} />, 'size', t('fields.sizeHint'))}
          {field('tyre-index', t('fields.loadSpeedIndex'), <Input id="tyre-index" value={loadSpeedIndex} maxLength={12} placeholder="91V" onChange={(event) => setLoadSpeedIndex(event.target.value)} />, 'loadSpeedIndex')}
          {field(
            'tyre-quantity',
            t('fields.quantity'),
            <Input id="tyre-quantity" type="number" inputMode="numeric" min={1} max={TYRE_QUANTITY_MAX} value={quantity} onChange={(event) => setQuantity(event.target.value)} />,
            'quantity'
          )}
          {field(
            'tyre-condition',
            t('fields.condition'),
            <select id="tyre-condition" className={nativeSelectClass} value={condition} onChange={(event) => setCondition(event.target.value as TyreCondition)}>
              {TYRE_CONDITIONS.map((value) => (
                <option key={value} value={value}>
                  {t(`conditions.${value}`)}
                </option>
              ))}
            </select>,
            'condition'
          )}
          <div className="space-y-1.5 sm:col-span-2">
            <Label>{t('fields.tread')}</Label>
            <div className="grid grid-cols-4 gap-2">
              {tread.map((value, index) => (
                <Input
                  key={index}
                  inputMode="decimal"
                  value={value}
                  aria-label={`${t('fields.tread')} ${index + 1}`}
                  onChange={(event) => setTread((current) => current.map((item, position) => (position === index ? event.target.value : item)))}
                />
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{errorFor('treadDepthsMm') ?? t('fields.treadHint')}</p>
          </div>
          {field('tyre-dot', t('fields.dot'), <Input id="tyre-dot" value={dot} maxLength={20} placeholder="2423" onChange={(event) => setDot(event.target.value)} />, 'dot')}
          <label className="flex min-h-10 items-center gap-2 self-end text-sm">
            <Checkbox checked={withRims} onCheckedChange={(value) => setWithRims(value === true)} />
            {t('fields.withRims')}
          </label>
          {!editing ? (
            <fieldset className="space-y-2 sm:col-span-2">
              <legend className="text-sm font-medium">{t('fields.initialStatus')}</legend>
              <div className="flex flex-wrap gap-4">
                {(['stored', 'mounted'] as const).map((value) => (
                  <label key={value} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="tyre-status" value={value} checked={status === value} onChange={() => setStatus(value)} className="size-4" />
                    {t(`statuses.${value}`)}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {storedLocation
            ? field('tyre-location', t('fields.location'), <Input id="tyre-location" value={location} maxLength={40} placeholder="A-03-2" onChange={(event) => setLocation(event.target.value.toUpperCase())} />, 'location', t('fields.locationHint'))
            : null}
          {field('tyre-fee', t('fields.storageFee'), <Input id="tyre-fee" inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} />, 'storageFeeCents')}
          <div className="sm:col-span-2">{field('tyre-notes', t('fields.notes'), <Textarea id="tyre-notes" rows={2} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />, 'notes')}</div>
        </div>
        {apiError ? <ErrorMessage message={apiError} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" disabled={pending} onClick={() => void submit()} data-testid="tyre-submit">
            {editing ? t('actions.save') : t('actions.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
