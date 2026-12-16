'use client';

import { useState } from 'react';

import { ArchiveIcon, ArchiveRestoreIcon, InfoIcon, Loader2Icon, PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ClaimSettingsCard } from '@/components/garage/claims/ClaimSettingsCard';
import { useLocale } from '@/components/providers/locale-provider';
import { nativeSelectClass } from '@/components/vehicles/VehicleFormDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useWorkshopResources, type WorkshopResourceItem } from '@/hooks/useWorkshop';
import { WORKSHOP_RESOURCE_KINDS } from '@/lib/garage/constants';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';

/** Settings → Workshop (garages, automotive requirements §5): bays, lifts and workstations. */
export default function WorkshopSettingsPage() {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const [showArchived, setShowArchived] = useState(false);
  const { resources, mutate } = useWorkshopResources(Boolean(user), showArchived);
  const t = (key: string) => translate(locale, `garage.resources.${key}`);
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

      {canManage ? <NewResourceForm onCreated={() => mutate()} /> : null}

      <label className="flex w-fit items-center gap-2 text-sm">
        <Checkbox checked={showArchived} onCheckedChange={(value) => setShowArchived(value === true)} data-testid="workshop-show-archived" />
        {t('showArchived')}
      </label>

      {!resources ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : resources.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y rounded-2xl border" data-testid="workshop-resources">
          {resources.map((resource) => (
            <ResourceRow key={`${resource._id}:${resource.archivedAt ?? ''}`} resource={resource} canManage={canManage} onChanged={() => mutate()} />
          ))}
        </ul>
      )}

      {user ? <ClaimSettingsCard canManage={canManage} /> : null}
    </div>
  );
}

function NewResourceForm({ onCreated }: { onCreated: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.resources.${key}`);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<string>('lift');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    const result = await sendBusinessRequest('/api/workshop/resources', 'POST', { name, kind });
    setPending(false);
    if (!result.ok) {
      setError(apiFieldErrors(locale, result.errors).name ?? apiMessageText(locale, result.message));
      return;
    }
    setName('');
    setError(null);
    toast.success(t('saved'));
    await onCreated();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-2xl border bg-muted/30 p-4 sm:flex-row sm:items-end">
      <label className="flex-1 space-y-1 text-sm">
        <span className="font-medium">{t('name')}</span>
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={t('namePlaceholder')} maxLength={80} data-testid="workshop-new-name" aria-invalid={Boolean(error)} />
      </label>
      <label className="space-y-1 text-sm sm:w-48">
        <span className="font-medium">{t('kind')}</span>
        <select className={nativeSelectClass} value={kind} onChange={(event) => setKind(event.target.value)} data-testid="workshop-new-kind">
          {WORKSHOP_RESOURCE_KINDS.map((value) => (
            <option key={value} value={value}>
              {t(`kinds.${value}`)}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" disabled={pending || name.trim() === ''} data-testid="workshop-new-submit">
        {pending ? <Loader2Icon className="size-4 animate-spin" /> : <PlusIcon className="size-4" />}
        {t('add')}
      </Button>
      {error ? <p className="text-sm text-destructive sm:basis-full">{error}</p> : null}
    </form>
  );
}

function ResourceRow({ resource, canManage, onChanged }: { resource: WorkshopResourceItem; canManage: boolean; onChanged: () => Promise<unknown> }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.resources.${key}`);
  const [name, setName] = useState(resource.name);
  const [kind, setKind] = useState(resource.kind);
  const [notes, setNotes] = useState(resource.notes ?? '');
  const [pending, setPending] = useState(false);
  const archived = Boolean(resource.archivedAt);
  const dirty = name !== resource.name || kind !== resource.kind || notes !== (resource.notes ?? '');

  async function patch(body: Record<string, unknown>) {
    setPending(true);
    const result = await sendBusinessRequest(`/api/workshop/resources/${resource._id}`, 'PATCH', body);
    setPending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('saved'));
    await onChanged();
  }

  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center" data-testid={`workshop-resource-${resource._id}`}>
      <Input value={name} onChange={(event) => setName(event.target.value)} disabled={!canManage || archived} maxLength={80} className="sm:w-56" aria-label={t('name')} />
      <select className={`${nativeSelectClass} sm:w-44`} value={kind} onChange={(event) => setKind(event.target.value)} disabled={!canManage || archived} aria-label={t('kind')}>
        {WORKSHOP_RESOURCE_KINDS.map((value) => (
          <option key={value} value={value}>
            {t(`kinds.${value}`)}
          </option>
        ))}
      </select>
      <Input value={notes} onChange={(event) => setNotes(event.target.value)} disabled={!canManage || archived} maxLength={500} placeholder={t('notes')} className="flex-1" aria-label={t('notes')} />
      {archived ? <Badge variant="secondary">{t('archived')}</Badge> : null}
      {canManage ? (
        <div className="flex gap-2">
          {!archived && dirty ? (
            <Button size="sm" onClick={() => patch({ name, kind, notes })} disabled={pending || name.trim() === ''}>
              {t('save')}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => patch({ archived: !archived })} disabled={pending} data-testid={`workshop-archive-${resource._id}`}>
            {archived ? <ArchiveRestoreIcon className="size-4" /> : <ArchiveIcon className="size-4" />}
            {archived ? t('restore') : t('archive')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
