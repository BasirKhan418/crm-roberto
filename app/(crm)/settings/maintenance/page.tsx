'use client';

import { useState } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { InfoIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useMaintenancePresets, type MaintenancePresetItem } from '@/hooks/useVehicles';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';
import { VEHICLE_REMINDER_KIND_ORDER } from '@/lib/vehicles/format';

type Row = { intervalMonths: string; intervalKm: string; leadDays: string; notifyCustomer: boolean };
const emptyRow: Row = { intervalMonths: '', intervalKm: '', leadDays: '', notifyCustomer: false };
const str = (value: number | null) => (value == null ? '' : String(value));

function rowsFrom(presets: ReadonlyArray<MaintenancePresetItem>): Record<string, Row> {
  return Object.fromEntries(
    VEHICLE_REMINDER_KIND_ORDER.map((kind) => {
      const preset = presets.find((item) => item.kind === kind);
      return [kind, preset ? { intervalMonths: str(preset.intervalMonths), intervalKm: str(preset.intervalKm), leadDays: str(preset.leadDays), notifyCustomer: preset.notifyCustomer } : emptyRow];
    })
  );
}

/** Settings → Maintenance (garages, automotive requirements §13): the garage's own interval per reminder type. */
export default function MaintenanceSettingsPage() {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const { presets, mutate } = useMaintenancePresets(Boolean(user));
  const t = (key: string) => translate(locale, `garage.presets.${key}`);
  const canManage = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'manage' });

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t('description')}</p>
        {user && !canManage ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <InfoIcon className="size-4" aria-hidden /> {t('readOnly')}
          </p>
        ) : null}
      </div>
      {presets ? <PresetsForm key={JSON.stringify(presets)} presets={presets} canManage={canManage} onSaved={() => mutate()} /> : <Skeleton className="h-96 w-full rounded-2xl" />}
    </div>
  );
}

function PresetsForm({ presets, canManage, onSaved }: { presets: MaintenancePresetItem[]; canManage: boolean; onSaved: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.presets.${key}`);
  const [rows, setRows] = useState<Record<string, Row>>(() => rowsFrom(presets));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const set = (kind: string, patch: Partial<Row>) => setRows((current) => ({ ...current, [kind]: { ...current[kind], ...patch } }));
  const numberOrNull = (value: string) => (value.trim() === '' ? null : Number(value));

  // Client spec 21 Dec 2026 §1.1 (G1).
  const rowsSnapshot = useDirtySnapshot(rows, 'loaded');
  useUnsavedChangesGuard({ isDirty: canManage && rowsSnapshot.dirty, onSave: () => save() });

  async function save(event?: React.FormEvent): Promise<boolean> {
    event?.preventDefault();
    const body = {
      presets: VEHICLE_REMINDER_KIND_ORDER.map((kind) => ({ kind, ...rows[kind] }))
        .filter((row) => row.intervalMonths.trim() !== '' || row.intervalKm.trim() !== '')
        .map((row) => ({ kind: row.kind, intervalMonths: numberOrNull(row.intervalMonths), intervalKm: numberOrNull(row.intervalKm), leadDays: numberOrNull(row.leadDays), notifyCustomer: row.notifyCustomer })),
    };
    setPending(true);
    const result = await sendBusinessRequest('/api/vehicles/maintenance-presets', 'PUT', body);
    setPending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    setErrors({});
    rowsSnapshot.markClean();
    toast.success(t('saved'));
    await onSaved();
    return true;
  }

  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-3 py-2 font-medium">{t('kind')}</th>
              <th className="px-3 py-2 font-medium">{t('months')}</th>
              <th className="px-3 py-2 font-medium">{t('km')}</th>
              <th className="px-3 py-2 font-medium">{t('leadDays')}</th>
              <th className="px-3 py-2 font-medium">{t('notifyCustomer')}</th>
            </tr>
          </thead>
          <tbody>
            {VEHICLE_REMINDER_KIND_ORDER.map((kind, index) => {
              const row = rows[kind];
              const label = translate(locale, `vehicles.reminders.kinds.${kind}`);
              const error = Object.entries(errors).find(([path]) => path.startsWith(`presets.`))?.[1];
              return (
                <tr key={kind} className="border-b last:border-b-0" data-testid={`preset-${kind}`}>
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {label}
                    {index === 0 && error ? <span className="block text-xs font-normal text-destructive">{error}</span> : null}
                  </th>
                  <td className="px-3 py-2">
                    <Input aria-label={`${label} · ${t('months')}`} type="number" inputMode="numeric" min={1} max={120} value={row.intervalMonths} disabled={!canManage} onChange={(event) => set(kind, { intervalMonths: event.target.value })} className="h-9 w-24" data-testid={`preset-${kind}-months`} />
                  </td>
                  <td className="px-3 py-2">
                    <Input aria-label={`${label} · ${t('km')}`} type="number" inputMode="numeric" min={100} step={1000} value={row.intervalKm} disabled={!canManage} onChange={(event) => set(kind, { intervalKm: event.target.value })} className="h-9 w-28" data-testid={`preset-${kind}-km`} />
                  </td>
                  <td className="px-3 py-2">
                    <Input aria-label={`${label} · ${t('leadDays')}`} type="number" inputMode="numeric" min={0} max={90} value={row.leadDays} disabled={!canManage} onChange={(event) => set(kind, { leadDays: event.target.value })} className="h-9 w-20" placeholder="14" />
                  </td>
                  <td className="px-3 py-2">
                    <Checkbox aria-label={`${label} · ${t('notifyCustomer')}`} checked={row.notifyCustomer} disabled={!canManage} onCheckedChange={(value) => set(kind, { notifyCustomer: value === true })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {presets.length === 0 ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : null}
      {canManage ? (
        <Button type="submit" disabled={pending} data-testid="presets-save">
          {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {t('save')}
        </Button>
      ) : null}
    </form>
  );
}
