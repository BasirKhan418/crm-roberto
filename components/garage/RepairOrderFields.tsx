'use client';

import { useEffect, useMemo, useState } from 'react';

import { AlertTriangleIcon, CheckCircle2Icon, Loader2Icon } from 'lucide-react';

import { appendDictation, DictationButton } from '@/components/garage/DictationButton';
import { useLocale } from '@/components/providers/locale-provider';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { RepairOrderItem } from '@/hooks/useProjects';
import { useWorkshopAvailability, useWorkshopResources, type BusyItem } from '@/hooks/useWorkshop';
import { REPAIR_PRIORITIES } from '@/lib/garage/constants';
import { availabilityConflicts, fromLocalInput, toLocalInput } from '@/lib/garage/repair-order';
import { translate } from '@/lib/i18n/messages';

/** Form state of the repair-order block (datetime-local strings in the browser's time zone). */
export { availabilityConflicts, fromLocalInput, toLocalInput };

export type RepairOrderFormValue = {
  priority: string;
  diagnosis: string;
  arrivalAt: string;
  expectedCompletionAt: string;
  pickupAt: string;
  resourceId: string;
};

export function repairOrderFormValue(item: RepairOrderItem | null | undefined): RepairOrderFormValue {
  return {
    priority: item?.priority ?? 'normal',
    diagnosis: item?.diagnosis ?? '',
    arrivalAt: toLocalInput(item?.arrivalAt),
    expectedCompletionAt: toLocalInput(item?.expectedCompletionAt),
    pickupAt: toLocalInput(item?.pickupAt),
    resourceId: item?.resourceId ?? '',
  };
}

export function repairOrderPayload(value: RepairOrderFormValue) {
  return {
    priority: value.priority,
    diagnosis: value.diagnosis.trim() || null,
    arrivalAt: fromLocalInput(value.arrivalAt),
    expectedCompletionAt: fromLocalInput(value.expectedCompletionAt),
    pickupAt: fromLocalInput(value.pickupAt),
    resourceId: value.resourceId || null,
  };
}

/**
 * Garage repair-order block of the project form (automotive requirements §5, §7): priority, arrival, expected
 * completion, collection, bay / lift and diagnosis. Warns when the bay or a mechanic is already booked.
 */
export function RepairOrderFields({
  value,
  onChange,
  teamUserIds,
  projectId,
  errors,
}: {
  value: RepairOrderFormValue;
  onChange: (next: RepairOrderFormValue) => void;
  teamUserIds: readonly string[];
  projectId?: string | null;
  errors?: Record<string, string>;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.repairOrder.${key}`);
  const { resources } = useWorkshopResources(true, true);
  const set = (patch: Partial<RepairOrderFormValue>) => onChange({ ...value, ...patch });
  const activeResources = (resources ?? []).filter((resource) => !resource.archivedAt || resource._id === value.resourceId);

  return (
    <fieldset className="space-y-3 rounded-xl border p-3" data-testid="repair-order-fields">
      <legend className="px-1 text-sm font-semibold">{t('section')}</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ro-priority">{t('priority')}</Label>
          <select id="ro-priority" className={nativeSelectClass} value={value.priority} onChange={(event) => set({ priority: event.target.value })} data-testid="ro-priority">
            {REPAIR_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {t(`priorities.${priority}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ro-resource">{t('resource')}</Label>
          <select id="ro-resource" className={nativeSelectClass} value={value.resourceId} onChange={(event) => set({ resourceId: event.target.value })} data-testid="ro-resource">
            <option value="">{t('noResource')}</option>
            {activeResources.map((resource) => (
              <option key={resource._id} value={resource._id}>
                {resource.name}
              </option>
            ))}
          </select>
          {resources && resources.length === 0 ? <p className="text-xs text-muted-foreground">{t('noResourcesYet')}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ro-arrival">{t('arrivalAt')}</Label>
          <Input id="ro-arrival" type="datetime-local" value={value.arrivalAt} onChange={(event) => set({ arrivalAt: event.target.value })} data-testid="ro-arrival" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ro-expected">{t('expectedCompletionAt')}</Label>
          <Input
            id="ro-expected"
            type="datetime-local"
            value={value.expectedCompletionAt}
            min={value.arrivalAt || undefined}
            onChange={(event) => set({ expectedCompletionAt: event.target.value })}
            aria-invalid={Boolean(errors?.expectedCompletionAt)}
            data-testid="ro-expected"
          />
          {errors?.expectedCompletionAt ? <p className="text-xs text-destructive">{errors.expectedCompletionAt}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ro-pickup">{t('pickupAt')}</Label>
          <Input id="ro-pickup" type="datetime-local" value={value.pickupAt} onChange={(event) => set({ pickupAt: event.target.value })} data-testid="ro-pickup" />
        </div>
      </div>
      <AvailabilityNotice
        from={value.arrivalAt}
        to={value.expectedCompletionAt || value.pickupAt}
        resourceId={value.resourceId}
        userIds={teamUserIds}
        exceptProjectId={projectId ?? undefined}
        resourceName={activeResources.find((resource) => resource._id === value.resourceId)?.name ?? ''}
      />
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="ro-diagnosis">{t('diagnosis')}</Label>
          {projectId ? <DictationButton projectId={projectId} onText={(text) => set({ diagnosis: appendDictation(value.diagnosis, text).slice(0, 5000) })} /> : null}
        </div>
        <Textarea id="ro-diagnosis" rows={3} maxLength={5000} value={value.diagnosis} placeholder={t('diagnosisPlaceholder')} onChange={(event) => set({ diagnosis: event.target.value })} data-testid="ro-diagnosis" />
      </div>
    </fieldset>
  );
}

/** Debounced availability check of a bay and mechanics over [from, to]; shows overlaps as a warning only. */
export function AvailabilityNotice({
  from,
  to,
  resourceId,
  userIds,
  exceptProjectId,
  exceptEventId,
  resourceName,
}: {
  from: string;
  to: string;
  resourceId?: string | null;
  userIds: readonly string[];
  exceptProjectId?: string;
  exceptEventId?: string;
  resourceName: string;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string>) => translate(locale, `garage.availability.${key}`, vars);
  const wanted = Boolean(resourceId) || userIds.length > 0;
  const fromIso = fromLocalInput(from);
  const toIso = fromLocalInput(to) ?? (fromIso ? new Date(new Date(fromIso).getTime() + 60 * 60 * 1000).toISOString() : null);
  const rangeKey = wanted && fromIso && toIso && toIso >= fromIso ? `${fromIso}|${toIso}` : null;
  const [debounced, setDebounced] = useState<string | null>(rangeKey);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(rangeKey), 400);
    return () => window.clearTimeout(timer);
  }, [rangeKey]);
  const range = useMemo(() => {
    if (!debounced) return null;
    const [start, end] = debounced.split('|');
    return { from: start, to: end, ...(exceptProjectId ? { exceptProjectId } : {}), ...(exceptEventId ? { exceptEventId } : {}) };
  }, [debounced, exceptEventId, exceptProjectId]);
  const { availability, isLoading } = useWorkshopAvailability(range);
  if (!range) return null;
  if (isLoading && !availability) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> {t('checking')}
      </p>
    );
  }
  const conflicts = availabilityConflicts(availability, { resourceId, userIds });
  const describe = (items: BusyItem[]) =>
    items
      .slice(0, 3)
      .map((item) => (item.kind === 'absence' ? t('absent') : item.label))
      .join(', ');
  if (conflicts.resource.length === 0 && conflicts.users.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400" data-testid="availability-free">
        <CheckCircle2Icon className="size-3.5" aria-hidden /> {t('free')}
      </p>
    );
  }
  return (
    <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" role="status" data-testid="availability-conflicts">
      {conflicts.resource.length > 0 ? (
        <p className="flex gap-1.5">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t('resourceBusy', { name: resourceName, items: describe(conflicts.resource) })}
        </p>
      ) : null}
      {conflicts.users.map((user) => (
        <p key={user.userId} className="flex gap-1.5">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t('userBusy', { name: user.name, items: describe(user.items) })}
        </p>
      ))}
      <p className="text-amber-800/80 dark:text-amber-200/80">{t('warningOnly')}</p>
    </div>
  );
}
