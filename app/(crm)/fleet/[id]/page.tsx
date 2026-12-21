'use client';

import { Suspense, use, useEffect, useMemo, useRef, useState } from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';

import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftIcon, CalendarPlusIcon, CalendarRangeIcon, CheckIcon, DownloadIcon, ForkliftIcon, Loader2Icon, PencilIcon, PlusIcon, Trash2Icon, UploadCloudIcon } from 'lucide-react';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { fileMimeType, putWithProgress } from '@/components/documents/DocumentUploadPanel';
import { FleetAssignmentLine, FleetAssignmentSection } from '@/components/fleet/FleetAssignmentSection';
import { FleetForm } from '@/components/fleet/FleetForm';
import { FleetStatusBadge } from '@/components/fleet/FleetStatusBadge';
import { BookingDialog } from '@/components/planning/planner/BookingDialog';
import { useLocale } from '@/components/providers/locale-provider';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useFleetItem, type FleetItem } from '@/hooks/useCompanyFleet';
import { fetchJson } from '@/hooks/useCustomFields';
import { usePlanningBoard } from '@/hooks/usePlanningBoard';
import { usePlanningSettings } from '@/hooks/usePlanningSettings';
import { addDays, businessToday, dayDate } from '@/lib/calendar/view';
import { formatFileSize } from '@/lib/documents/format';
import { deadlineState, FLEET_DEADLINE_KINDS, isVehicleKind, FLEET_DEADLINES_MAX, FLEET_LEAD_DAYS_DEFAULT, nextDueDate, type FleetDeadline } from '@/lib/fleet/constants';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type DeadlineDraft = Omit<FleetDeadline, '_id' | 'notifiedAt'> & { _id: string | null; notifiedAt: string | null; key: string };

const dateTime = (locale: 'en' | 'fr', iso: string) =>
  new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Luxembourg' }).format(new Date(iso));
const formatDay = (locale: 'en' | 'fr', day: string) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(dayDate(day));

function FleetDetailContent({ id }: { id: string }) {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `fleet.${key}`, vars);
  const allowed = canAccessCrmPath('/fleet', user?.role, user?.modulePermissions, user?.featureFlags);
  const access = (moduleKey: 'planning' | 'settings', action: 'create' | 'manage') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canManage = access('planning', 'manage') || access('settings', 'manage');
  const canBook = access('planning', 'create');
  const { data, error, mutate } = useFleetItem(allowed ? id : null);
  const { settings } = usePlanningSettings(allowed);
  const { data: peopleData } = useSWR<{ items: Array<{ _id: string; name: string }> }>(canManage && allowed ? '/api/settings/planning/people' : null, fetchJson, { revalidateOnFocus: false });
  const [editing, setEditing] = useState(false);
  const [booking, setBooking] = useState(false);
  const today = businessToday();
  const { board, mutate: mutateBoard } = usePlanningBoard(booking ? { from: today, to: addDays(today, 13) } : null);

  useEffect(() => {
    if (!loading && !allowed) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [allowed, loading, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const item = data?.item ?? null;
  const title = item?.name ?? t('title');

  async function patch(body: Record<string, unknown>, message: string) {
    const result = await sendBusinessRequest(`/api/workshop/resources/${id}`, 'PATCH', body);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    toast.success(message);
    await mutate();
    return true;
  }

  if (loading || (allowed && !data && !error)) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!allowed) return null;

  return (
    <CrmShell title={title}>
      <div className="space-y-5">
        <Link href="/fleet" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground sm:min-h-8">
          <ArrowLeftIcon className="size-4" aria-hidden />
          {t('detail.back')}
        </Link>
        {error || !item ? (
          <ErrorMessage message={!error || error.status === 404 ? t('detail.notFound') : error.message} />
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-4">
              <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted">
                {item.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL behind the API
                  <img src={item.photoUrl} alt="" className="size-full object-cover" />
                ) : (
                  <ForkliftIcon className="size-8 text-muted-foreground" aria-hidden />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-heading text-2xl font-bold tracking-tight" data-testid="fleet-detail-name">
                    {item.name}
                  </h1>
                  <FleetStatusBadge status={item.status === 'available' && item.inUse ? 'in_use' : item.status} locale={locale} />
                  {item.archivedAt ? <span className="text-sm text-muted-foreground">({t('form.archived')})</span> : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {[translate(locale, `garage.resources.kinds.${item.kind}`), item.reference, [item.brand, item.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
                </p>
                <dl className="flex flex-wrap gap-x-6 gap-y-1 pt-1 text-sm">
                  {/* Client spec 21 Dec 2026 §3.6: vehicle record — plate, model, MOT (CT) and insurance dates. */}
                  {isVehicleKind(item.kind) ? (
                    <>
                      <div>
                        <dt className="text-xs text-muted-foreground">{translate(locale, 'fleetAssignment.vehicle.plate')}</dt>
                        <dd data-testid="fleet-detail-plate">{item.reference || '—'}</dd>
                      </div>
                      {(['inspection', 'insurance'] as const).map((kind) => {
                        const deadline = item.deadlines.find((row) => row.kind === kind);
                        const state = deadline ? deadlineState(deadline, today) : null;
                        return (
                          <div key={kind}>
                            <dt className="text-xs text-muted-foreground">{translate(locale, `fleetAssignment.vehicle.${kind}`)}</dt>
                            <dd className={state === 'overdue' ? 'font-medium text-rose-700' : state === 'due' ? 'font-medium text-amber-700' : undefined} data-testid={`fleet-detail-${kind}`}>
                              {deadline ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC' }).format(new Date(`${deadline.dueDate.slice(0, 10)}T00:00:00Z`)) : '—'}
                            </dd>
                          </div>
                        );
                      })}
                    </>
                  ) : null}
                  <div>
                    <dt className="text-xs text-muted-foreground">{translate(locale, 'fleetAssignment.title')}</dt>
                    <dd>
                      <FleetAssignmentLine assignment={item.assignment} locale={locale} />
                    </dd>
                  </div>
                  {item.location ? (
                    <div>
                      <dt className="text-xs text-muted-foreground">{t('form.location')}</dt>
                      <dd>{item.location}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('form.assigned')}</dt>
                    <dd>{item.assignedUserIds.map((userId) => item.assignedNames[userId]).filter(Boolean).join(', ') || '—'}</dd>
                  </div>
                  {item.departmentKey ? (
                    <div>
                      <dt className="text-xs text-muted-foreground">{t('form.department')}</dt>
                      <dd>{settings?.planning.departments.find((row) => row.key === item.departmentKey)?.label ?? item.departmentKey}</dd>
                    </div>
                  ) : null}
                </dl>
                {item.notes ? <p className="max-w-3xl pt-1 text-sm whitespace-pre-line">{item.notes}</p> : null}
                {!canManage ? <p className="pt-1 text-xs text-muted-foreground">{t('form.readOnly')}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {canBook && !item.archivedAt ? (
                  <Button className="min-h-11 sm:min-h-9" onClick={() => setBooking(true)} data-testid="fleet-book">
                    <CalendarPlusIcon className="size-4" aria-hidden />
                    {t('detail.book')}
                  </Button>
                ) : null}
                <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                  <Link href={`/planning?group=resource&view=week`}>
                    <CalendarRangeIcon className="size-4" aria-hidden />
                    {t('detail.openPlanning')}
                  </Link>
                </Button>
                {canManage ? (
                  <>
                    <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setEditing(true)} disabled={Boolean(item.archivedAt)} data-testid="fleet-edit">
                      <PencilIcon className="size-4" aria-hidden />
                      {t('form.edit')}
                    </Button>
                    <Button
                      variant="outline"
                      className="min-h-11 sm:min-h-9"
                      onClick={() => void patch({ archived: !item.archivedAt }, item.archivedAt ? t('form.restored') : t('form.archived'))}
                      data-testid="fleet-archive"
                    >
                      {item.archivedAt ? <ArchiveRestoreIcon className="size-4" aria-hidden /> : <ArchiveIcon className="size-4" aria-hidden />}
                      {item.archivedAt ? t('form.restore') : t('form.archive')}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-2 rounded-2xl border p-4" data-testid="fleet-upcoming">
                <h2 className="font-semibold">{t('detail.upcoming')}</h2>
                <p className="text-sm">
                  <span className="text-muted-foreground">{t('detail.now')}: </span>
                  {item.inUse ? `${item.inUse.label} (${dateTime(locale, item.inUse.start)} → ${dateTime(locale, item.inUse.end)})` : t('detail.free')}
                </p>
                {data!.upcoming.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('detail.noUpcoming')}</p>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {data!.upcoming.map((row, index) => (
                      <li key={`${row.start}-${index}`} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2 text-sm">
                        <span className="min-w-0 truncate">
                          <span className="text-xs text-muted-foreground">{t(`detail.sources.${row.source}`)} · </span>
                          {row.label}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {dateTime(locale, row.start)} → {dateTime(locale, row.end)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <DeadlinesSection key={JSON.stringify(item.deadlines)} item={item} canManage={canManage && !item.archivedAt} locale={locale} onSaved={() => mutate()} />
            </div>

            {/* Client spec 21 Dec 2026 §3.6: assignment to an employee (phone shown) or to a site, with its history. */}
            <FleetAssignmentSection
              resourceId={item._id}
              current={item.assignment}
              people={(peopleData?.items ?? []).map((row) => ({ id: row._id, name: row.name }))}
              canManage={canManage && !item.archivedAt}
              locale={locale}
              onChanged={() => void mutate()}
            />

            <DocumentsSection id={id} documents={data!.documents} canManage={canManage && !item.archivedAt} locale={locale} onChanged={() => mutate()} />
          </>
        )}
      </div>
      {editing && item ? (
        <FleetForm
          open
          onOpenChange={setEditing}
          item={item}
          people={(peopleData?.items ?? []).map((row) => ({ id: row._id, name: row.name }))}
          departments={settings?.planning.departments ?? []}
          locale={locale}
          onSaved={() => mutate()}
        />
      ) : null}
      {booking && board && item ? (
        <BookingDialog
          open
          onOpenChange={(next) => (!next ? setBooking(false) : undefined)}
          board={board}
          draft={{ day: today, resourceId: item._id }}
          edit={null}
          dayStart={settings?.planning.dayStart ?? '07:30'}
          dayEnd={settings?.planning.dayEnd ?? '16:00'}
          locale={locale}
          onSaved={async () => {
            await Promise.all([mutate(), mutateBoard()]);
          }}
        />
      ) : null}
    </CrmShell>
  );
}

function DeadlinesSection({ item, canManage, locale, onSaved }: { item: FleetItem; canManage: boolean; locale: 'en' | 'fr'; onSaved: () => Promise<unknown> }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `fleet.${key}`, vars);
  const today = businessToday();
  const initial = useMemo<DeadlineDraft[]>(() => item.deadlines.map((row) => ({ ...row, key: row._id })), [item.deadlines]);
  const [rows, setRows] = useState<DeadlineDraft[]>(initial);
  const [saving, setSaving] = useState(false);
  const comparable = (list: DeadlineDraft[]) => JSON.stringify(list.map((row) => [row._id, row.kind, row.label, row.dueDate, row.leadDays, row.intervalMonths, row.notes]));
  const dirty = comparable(rows) !== comparable(initial);

  async function save(next: DeadlineDraft[]) {
    setSaving(true);
    const result = await sendBusinessRequest(`/api/workshop/resources/${item._id}`, 'PATCH', {
      deadlines: next.map((row) => ({ _id: row._id, kind: row.kind, label: row.label, dueDate: row.dueDate, leadDays: row.leadDays, intervalMonths: row.intervalMonths, notes: row.notes })),
    });
    setSaving(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('form.saved'));
    await onSaved();
  }

  const patch = (key: string, change: Partial<DeadlineDraft>) => setRows(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  return (
    <section className="space-y-3 rounded-2xl border p-4" data-testid="fleet-deadlines">
      <div>
        <h2 className="font-semibold">{t('detail.deadlines')}</h2>
        <p className="text-xs text-muted-foreground">{t('detail.deadlinesHint')}</p>
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('detail.noDeadlines')}</p> : null}
      <ul className="space-y-2">
        {rows.map((row) => {
          const state = row.dueDate ? deadlineState(row, today) : 'ok';
          return (
            <li
              key={row.key}
              className={cn('space-y-2 rounded-xl border p-2', state === 'overdue' && 'border-red-300 dark:border-red-900', state === 'due' && 'border-amber-300 dark:border-amber-900')}
              data-testid={`fleet-deadline-${row.key}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={t('form.kind')}
                  className="h-11 rounded-md border bg-background px-2 text-sm sm:h-9"
                  value={row.kind}
                  disabled={!canManage || saving}
                  onChange={(event) => patch(row.key, { kind: event.target.value as DeadlineDraft['kind'] })}
                >
                  {FLEET_DEADLINE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`deadlineKinds.${kind}`)}
                    </option>
                  ))}
                </select>
                <Input
                  aria-label={t('detail.dueDate')}
                  type="date"
                  className="h-11 w-40 sm:h-9"
                  value={row.dueDate}
                  disabled={!canManage || saving}
                  onChange={(event) => patch(row.key, { dueDate: event.target.value })}
                  data-testid={`fleet-deadline-date-${row.key}`}
                />
                <span className={cn('text-xs', state === 'overdue' ? 'font-semibold text-red-700 dark:text-red-400' : state === 'due' ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                  {t(`deadlineStates.${state}`)}
                  {row.notifiedAt ? ` · ${t('detail.reminded')}` : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="space-y-1 text-xs text-muted-foreground">
                  {t('detail.label')}
                  <Input className="h-11 w-48 sm:h-9" maxLength={80} value={row.label ?? ''} disabled={!canManage || saving} onChange={(event) => patch(row.key, { label: event.target.value || null })} />
                </label>
                <label className="space-y-1 text-xs text-muted-foreground">
                  {t('detail.leadDays')}
                  <Input type="number" min={0} max={365} className="h-11 w-24 sm:h-9" value={row.leadDays} disabled={!canManage || saving} onChange={(event) => patch(row.key, { leadDays: Math.max(0, Math.min(365, Number(event.target.value) || 0)) })} />
                </label>
                <label className="space-y-1 text-xs text-muted-foreground" title={t('detail.intervalHint')}>
                  {t('detail.interval')}
                  <Input type="number" min={0} max={120} className="h-11 w-24 sm:h-9" value={row.intervalMonths} disabled={!canManage || saving} onChange={(event) => patch(row.key, { intervalMonths: Math.max(0, Math.min(120, Number(event.target.value) || 0)) })} />
                </label>
                {canManage ? (
                  <div className="ml-auto flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-11 sm:min-h-8"
                      disabled={saving || dirty || !row._id}
                      onClick={() => {
                        // Done: a repeating deadline moves to its next date, a one-off is removed.
                        const next = row.intervalMonths > 0 ? rows.map((other) => (other.key === row.key ? { ...other, dueDate: nextDueDate(other.dueDate, other.intervalMonths), notifiedAt: null } : other)) : rows.filter((other) => other.key !== row.key);
                        setRows(next);
                        void save(next);
                      }}
                      title={row.intervalMonths > 0 ? t('detail.doneNext', { date: formatDay(locale, nextDueDate(row.dueDate, row.intervalMonths)) }) : undefined}
                      data-testid={`fleet-deadline-done-${row.key}`}
                    >
                      <CheckIcon className="size-4" aria-hidden />
                      {t('detail.markDone')}
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={t('detail.remove')} disabled={saving} onClick={() => setRows(rows.filter((other) => other.key !== row.key))}>
                      <Trash2Icon className="size-4" aria-hidden />
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 sm:min-h-9"
            disabled={saving || rows.length >= FLEET_DEADLINES_MAX}
            onClick={() => setRows([...rows, { _id: null, key: `new-${Date.now()}`, kind: 'maintenance', label: null, dueDate: addDays(today, 30), leadDays: FLEET_LEAD_DAYS_DEFAULT, intervalMonths: 12, notes: null, notifiedAt: null }])}
            data-testid="fleet-add-deadline"
          >
            <PlusIcon className="size-4" aria-hidden />
            {t('detail.addDeadline')}
          </Button>
          {dirty ? (
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={saving || rows.some((row) => !row.dueDate)} onClick={() => void save(rows)} data-testid="fleet-save-deadlines">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('form.save')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function DocumentsSection({
  id,
  documents,
  canManage,
  locale,
  onChanged,
}: {
  id: string;
  documents: Array<{ _id: string; name: string; fileName: string; mimeType: string; size: number; downloadUrl: string; isImage: boolean; addedAt: string }>;
  canManage: boolean;
  locale: 'en' | 'fr';
  onChanged: () => Promise<unknown>;
}) {
  const t = (key: string) => translate(locale, `fleet.detail.${key}`);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      const mimeType = fileMimeType(file);
      setProgress(0);
      const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>(`/api/fleet/${id}/documents/upload-url`, 'POST', { fileName: file.name, mimeType, size: file.size });
      if (!signed.ok) {
        setProgress(null);
        toast.error(apiMessageText(locale, signed.message));
        return;
      }
      if (!(await putWithProgress(signed.data.item.uploadUrl, file, mimeType, setProgress))) {
        setProgress(null);
        toast.error(translate(locale, 'documents.ui.uploadFailed'));
        return;
      }
      const saved = await sendBusinessRequest(`/api/fleet/${id}/documents`, 'POST', { storageKey: signed.data.item.storageKey, fileName: file.name, mimeType, name: file.name });
      if (!saved.ok) {
        setProgress(null);
        toast.error(apiMessageText(locale, saved.message));
        return;
      }
    }
    setProgress(null);
    toast.success(t('uploaded'));
    if (inputRef.current) inputRef.current.value = '';
    await onChanged();
  }

  async function remove(documentId: string) {
    const result = await sendBusinessRequest(`/api/fleet/${id}/documents/${documentId}`, 'DELETE');
    setRemoving(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    await onChanged();
  }

  const photos = documents.filter((doc) => doc.isImage);
  const files = documents.filter((doc) => !doc.isImage);

  return (
    <section className="space-y-3 rounded-2xl border p-4" data-testid="fleet-documents">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">{t('documents')}</h2>
          <p className="text-xs text-muted-foreground">{t('documentsHint')}</p>
        </div>
        {canManage ? (
          <>
            <input ref={inputRef} type="file" multiple className="sr-only" aria-label={t('upload')} onChange={(event) => void upload(event.target.files)} data-testid="fleet-upload-input" />
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={progress !== null} onClick={() => inputRef.current?.click()} data-testid="fleet-upload">
              {progress !== null ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <UploadCloudIcon className="size-4" aria-hidden />}
              {progress !== null ? `${t('uploading')} ${progress}%` : t('upload')}
            </Button>
          </>
        ) : null}
      </div>
      {documents.length === 0 ? <p className="text-sm text-muted-foreground">{t('noDocuments')}</p> : null}
      {photos.length ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
          {photos.map((doc) => (
            <li key={doc._id} className="group relative aspect-square overflow-hidden rounded-lg border bg-muted">
              <a href={doc.downloadUrl} className="block size-full" aria-label={`${t('download')} ${doc.name}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL behind the API */}
                <img src={`${doc.downloadUrl}?inline=1`} alt={doc.name} className="size-full object-cover" loading="lazy" />
              </a>
              {canManage ? (
                <Button type="button" size="icon" variant="secondary" className="absolute top-1 right-1 size-8 opacity-90" aria-label={t('deleteDocument')} onClick={() => setRemoving(doc._id)}>
                  <Trash2Icon className="size-3.5" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {files.length ? (
        <ul className="divide-y rounded-xl border">
          {files.map((doc) => (
            <li key={doc._id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{doc.name}</span>
              <span className="text-xs text-muted-foreground">{formatFileSize(locale, doc.size)}</span>
              <Button asChild size="icon" variant="ghost" className="size-11 sm:size-8">
                <a href={doc.downloadUrl} aria-label={`${t('download')} ${doc.name}`}>
                  <DownloadIcon className="size-4" aria-hidden />
                </a>
              </Button>
              {canManage ? (
                <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={t('deleteDocument')} onClick={() => setRemoving(doc._id)}>
                  <Trash2Icon className="size-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <AlertDialog open={Boolean(removing)} onOpenChange={(next) => (!next ? setRemoving(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteDocumentTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDocumentDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate(locale, 'fleet.form.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && void remove(removing)}>{t('deleteDocument')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export default function FleetDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={null}>
      <FleetDetailContent id={id} />
    </Suspense>
  );
}
