'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { nativeSelectClass } from '@/components/contacts/ContactSelect';
import { parseDepths, tyreText } from '@/components/garage/tyres/tyre-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { swapTyres, tyreAction, useTyreSets, type TyreSetItem } from '@/hooks/useTyres';
import { TYRE_CONDITIONS, type TyreAction, type TyreCondition } from '@/lib/garage/tyres';

function errorOf(errors: Record<string, string>, key: string) {
  return Object.entries(errors).find(([field]) => field === key || field.startsWith(`${key}.`))?.[1];
}

/** Tread inputs (one per tyre of the set). */
function TreadInputs({ count, values, onChange, label }: { count: number; values: string[]; onChange: (values: string[]) => void; label: string }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {Array.from({ length: Math.min(Math.max(count, 1), 8) }, (_, index) => (
        <Input key={index} inputMode="decimal" value={values[index] ?? ''} aria-label={`${label} ${index + 1}`} onChange={(event) => onChange(Object.assign([...values], { [index]: event.target.value }))} />
      ))}
    </div>
  );
}

/**
 * Garage sector (§12): one action on a set. Store asks for the location and offers the next seasonal swap as a
 * reminder; inspect records the tread; mount / return / dispose take an optional mileage and comment.
 */
export function TyreActionDialog({ set, action, onOpenChange, onDone }: { set: TyreSetItem; action: TyreAction | null; onOpenChange: (open: boolean) => void; onDone: (item: TyreSetItem) => void }) {
  const { locale } = useLocale();
  const t = tyreText(locale);
  const [location, setLocation] = useState(set.location ?? '');
  // Garage report 18 Dec 2026 (RG19): the vehicle's last mileage is prefilled (as for maintenance).
  const [mileage, setMileage] = useState(set.vehicle?.mileageKm != null ? String(set.vehicle.mileageKm) : '');
  const [tread, setTread] = useState<string[]>([]);
  const [condition, setCondition] = useState<TyreCondition>(set.condition);
  const [note, setNote] = useState('');
  const [reminderDate, setReminderDate] = useState('');
  const [notifyCustomer, setNotifyCustomer] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit() {
    if (!action) return;
    setPending(true);
    const depths = parseDepths(tread);
    const result = await tyreAction(set._id, {
      action,
      ...(action === 'store' ? { location, reminderDate: reminderDate || null, notifyCustomer } : {}),
      ...(action === 'inspect' || action === 'store' ? { treadDepthsMm: depths.length ? depths : undefined, condition } : {}),
      mileageKm: mileage.trim() ? Number(mileage) : null,
      note: note || null,
    });
    setPending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return;
    }
    toast.success(t('actions.done'));
    if (result.data.sharedLocation.length) toast.info(t('sharedLocation', { numbers: result.data.sharedLocation.join(', ') }));
    onDone(result.data.item);
    onOpenChange(false);
  }

  return (
    <Dialog open={action !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="tyre-action">
        <DialogHeader>
          <DialogTitle>{action ? t(`actions.${action}`) : ''}</DialogTitle>
          <DialogDescription>
            {set.number}
            {set.vehicle ? ` · ${set.vehicle.plate}` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {action === 'store' ? (
            <div className="space-y-1.5">
              <Label htmlFor="tyre-action-location">{t('fields.location')}</Label>
              <Input id="tyre-action-location" value={location} maxLength={40} placeholder="A-03-2" onChange={(event) => setLocation(event.target.value.toUpperCase())} aria-invalid={Boolean(errorOf(errors, 'location'))} />
              <p className="text-xs text-muted-foreground">{errorOf(errors, 'location') ?? t('fields.locationHint')}</p>
            </div>
          ) : null}
          {action === 'inspect' || action === 'store' ? (
            <>
              <div className="space-y-1.5">
                <Label>{t('fields.tread')}</Label>
                <TreadInputs count={set.quantity} values={tread} onChange={setTread} label={t('fields.tread')} />
                <p className="text-xs text-muted-foreground">{errorOf(errors, 'treadDepthsMm') ?? t('fields.treadHint')}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tyre-action-condition">{t('fields.condition')}</Label>
                <select id="tyre-action-condition" className={nativeSelectClass} value={condition} onChange={(event) => setCondition(event.target.value as TyreCondition)}>
                  {TYRE_CONDITIONS.map((value) => (
                    <option key={value} value={value}>
                      {t(`conditions.${value}`)}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}
          {action !== 'inspect' ? (
            <div className="space-y-1.5">
              <Label htmlFor="tyre-action-mileage">{t('fields.mileage')}</Label>
              <Input id="tyre-action-mileage" type="number" inputMode="numeric" min={0} value={mileage} onChange={(event) => setMileage(event.target.value)} />
            </div>
          ) : null}
          {action === 'store' && set.vehicle ? (
            <div className="space-y-1.5">
              <Label htmlFor="tyre-action-reminder">{t('fields.reminderDate')}</Label>
              <Input id="tyre-action-reminder" type="date" value={reminderDate} onChange={(event) => setReminderDate(event.target.value)} />
              <p className="text-xs text-muted-foreground">{t('fields.reminderHint')}</p>
              {reminderDate ? (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={notifyCustomer} onCheckedChange={(value) => setNotifyCustomer(value === true)} />
                  {t('fields.notifyCustomer')}
                </label>
              ) : null}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="tyre-action-note">{t('fields.note')}</Label>
            <Textarea id="tyre-action-note" rows={2} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" disabled={pending} onClick={() => void submit()} data-testid="tyre-action-submit">
            {action ? t(`actions.${action}`) : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Garage sector (§12): seasonal swap on a vehicle (mount a stored set, store the mounted one). */
export function TyreSwapDialog({ vehicleId, open, onOpenChange, onDone, initialMountId = '' }: { vehicleId: string; open: boolean; onOpenChange: (open: boolean) => void; onDone: () => void; initialMountId?: string }) {
  const { locale } = useLocale();
  const t = tyreText(locale);
  const { sets } = useTyreSets({ vehicleId, status: 'active', limit: 50 }, open);
  const mounted = (sets ?? []).find((set) => set.status === 'mounted') ?? null;
  const candidates = (sets ?? []).filter((set) => set.status === 'stored');
  const [mountId, setMountId] = useState(initialMountId);
  const [location, setLocation] = useState('');
  // Garage report 18 Dec 2026 (RG19): the vehicle's last mileage is proposed until the user types one.
  const [typedMileage, setMileage] = useState<string | null>(null);
  const vehicleKm = (sets ?? []).find((item) => item.vehicle?.mileageKm != null)?.vehicle?.mileageKm ?? null;
  const mileage = typedMileage ?? (vehicleKm != null ? String(vehicleKm) : '');
  const [reminderDate, setReminderDate] = useState('');
  const [notifyCustomer, setNotifyCustomer] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const chosen = mountId || candidates[0]?._id || '';
  // The removed set usually takes the slot the mounted one leaves free.
  const slot = location || candidates.find((set) => set._id === chosen)?.location || '';

  async function submit() {
    if (!chosen) return;
    setPending(true);
    const result = await swapTyres({ vehicleId, mountId: chosen, location: slot, mileageKm: mileage.trim() ? Number(mileage) : null, reminderDate: reminderDate || null, notifyCustomer });
    setPending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return;
    }
    toast.success(t('swap.done'));
    if (result.data.sharedLocation.length) toast.info(t('sharedLocation', { numbers: result.data.sharedLocation.join(', ') }));
    onDone();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="tyre-swap">
        <DialogHeader>
          <DialogTitle>{t('swap.title')}</DialogTitle>
          <DialogDescription>{t('swap.description')}</DialogDescription>
        </DialogHeader>
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('swap.none')}</p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="tyre-swap-mount">{t('swap.mount')}</Label>
              <select id="tyre-swap-mount" className={nativeSelectClass} value={chosen} onChange={(event) => setMountId(event.target.value)}>
                {candidates.map((set) => (
                  <option key={set._id} value={set._id}>
                    {set.number} · {t(`seasons.${set.season}`)} · {set.size ?? '—'} · {set.location ?? '—'}
                  </option>
                ))}
              </select>
            </div>
            {mounted ? (
              <div className="space-y-1.5">
                <Label htmlFor="tyre-swap-location">{t('swap.storeMounted', { number: mounted.number })}</Label>
                <Input id="tyre-swap-location" value={slot} maxLength={40} onChange={(event) => setLocation(event.target.value.toUpperCase())} aria-invalid={Boolean(errorOf(errors, 'location'))} />
                <p className="text-xs text-muted-foreground">{errorOf(errors, 'location') ?? t('fields.locationHint')}</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('swap.nothingMounted')}</p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="tyre-swap-mileage">{t('fields.mileage')}</Label>
              <Input id="tyre-swap-mileage" type="number" inputMode="numeric" min={0} value={mileage} onChange={(event) => setMileage(event.target.value)} />
            </div>
            {mounted ? (
              <div className="space-y-1.5">
                <Label htmlFor="tyre-swap-reminder">{t('fields.reminderDate')}</Label>
                <Input id="tyre-swap-reminder" type="date" value={reminderDate} onChange={(event) => setReminderDate(event.target.value)} />
                <p className="text-xs text-muted-foreground">{t('fields.reminderHint')}</p>
                {reminderDate ? (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={notifyCustomer} onCheckedChange={(value) => setNotifyCustomer(value === true)} />
                    {t('fields.notifyCustomer')}
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" disabled={pending || !chosen || (Boolean(mounted) && !slot)} onClick={() => void submit()} data-testid="tyre-swap-submit">
            {t('swap.title')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
