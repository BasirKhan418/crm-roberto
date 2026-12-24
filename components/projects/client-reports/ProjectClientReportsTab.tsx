'use client';

import { useState } from 'react';

import { CalendarClockIcon, EyeIcon, FileTextIcon, Loader2Icon, PlusIcon, SaveIcon, SendIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { RecipientsField } from '@/components/send/RecipientsField';
import { SendHistoryPanel, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { Badge } from '@/components/ui/badge';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useClientReports, type ClientReportItem, type ClientReportSettings } from '@/hooks/useClientReports';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { businessToday } from '@/lib/calendar/view';
import { CLIENT_REPORT_FREQUENCIES, type ClientReportFrequency } from '@/lib/client-reports/constants';
import { dayText } from '@/lib/client-reports/helpers';
import { translate } from '@/lib/i18n/messages';
import { translatePlural } from '@/lib/i18n/plural';
import { hasModuleActionAccess } from '@/lib/module-access';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';
import { cn } from '@/lib/utils';

type T = (key: string, vars?: Record<string, string | number>) => string;

const percentText = (value: number, locale: 'en' | 'fr') => `${new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 }).format(value)} %`;
const parseNumber = (text: string): number | null => {
  const value = Number(text.trim().replace(/\s/g, '').replace(',', '.'));
  return text.trim() === '' || !Number.isFinite(value) ? null : value;
};

/**
 * Client spec 21 Dec 2026 §3.3 — « Comptes rendus » tab of a project: how often to report to the client (a reminder,
 * never an automatic send), « Générer un compte rendu maintenant » (a draft built from the site data), the draft's
 * preview → edit → send (shared send window, À + Cc), and the history (date, recipients, PDF).
 */
export function ProjectClientReportsTab({ projectId, projectName, locked }: { projectId: string; projectName: string; locked?: boolean }) {
  const { locale } = useLocale();
  const t: T = (key, vars) => translate(locale, `clientReports.ui.${key}`, vars);
  const { user } = useAuthMe();
  const access = (moduleKey: 'progress' | 'projects', action: 'create' | 'edit') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canWrite = access('progress', 'create') && !locked;
  const canSettings = access('projects', 'edit') && !locked;
  const { items, settings, error, isLoading, mutate } = useClientReports(projectId);
  const [generating, setGenerating] = useState(false);

  if (error && !items) return <ErrorMessage message={t('loadFailed')} />;
  if (isLoading || !items || !settings) {
    return (
      <div className="space-y-3" role="status" aria-label={t('loading')}>
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  const draft = items.find((item) => item.status === 'draft') ?? null;
  const sent = items.filter((item) => item.status === 'sent');

  async function generate() {
    setGenerating(true);
    const result = await sendBusinessRequest<{ created: boolean }>(`/api/projects/${projectId}/client-reports`, 'POST');
    setGenerating(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(result.data.created ? t('generated') : t('draftExists'));
    await mutate();
  }

  return (
    <div className="space-y-4" data-testid="client-reports-tab">
      <SettingsCard projectId={projectId} settings={settings} canEdit={canSettings} onSaved={() => void mutate()} t={t} locale={locale} />
      {canWrite && !draft ? (
        <Button type="button" className="min-h-11" onClick={() => void generate()} disabled={generating} data-testid="client-report-generate">
          {generating ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PlusIcon className="size-4" aria-hidden />}
          {t('generateNow')}
        </Button>
      ) : null}
      {draft ? <DraftEditor key={draft._id} projectId={projectId} projectName={projectName} report={draft} canWrite={canWrite} onChanged={() => mutate()} t={t} locale={locale} /> : null}
      <section className="space-y-2" aria-labelledby="client-reports-history">
        <h3 id="client-reports-history" className="text-base font-semibold">
          {t('history')}
        </h3>
        {sent.length === 0 ? (
          <EmptyState message={t('historyEmpty')} />
        ) : (
          <ol className="space-y-2" data-testid="client-reports-history">
            {sent.map((report) => (
              <li key={report._id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 text-sm" data-testid={`client-report-${report.number}`}>
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">
                    {t('reportTitle', { number: report.number })} · {percentText(report.globalPercent, locale)}
                  </p>
                  <p className="text-muted-foreground">{t('sentOn', { date: report.sentAt ? new Date(report.sentAt).toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '' })}</p>
                  {report.send ? (
                    <p className="break-all text-muted-foreground">
                      {report.send.recipients.map((recipient) => `${recipient.role === 'to' ? t('to') : t('cc')} ${recipient.email}`).join(' · ')}
                    </p>
                  ) : null}
                </div>
                <Button type="button" variant="outline" size="sm" className="min-h-10" asChild>
                  <a href={`/api/projects/${projectId}/client-reports/${report._id}/pdf`} target="_blank" rel="noopener noreferrer">
                    <FileTextIcon className="size-4" aria-hidden />
                    PDF
                  </a>
                </Button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function SettingsCard({ projectId, settings, canEdit, onSaved, t, locale }: { projectId: string; settings: ClientReportSettings; canEdit: boolean; onSaved: () => void; t: T; locale: 'en' | 'fr' }) {
  const [frequency, setFrequency] = useState<ClientReportFrequency>(settings.frequency);
  const [everyDays, setEveryDays] = useState(settings.everyDays ? String(settings.everyDays) : '');
  const [busy, setBusy] = useState(false);
  const changed = frequency !== settings.frequency || (frequency === 'custom' && String(settings.everyDays ?? '') !== everyDays.trim());

  async function save() {
    setBusy(true);
    const days = parseNumber(everyDays);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/client-reports/settings`, 'PUT', { frequency, everyDays: frequency === 'custom' ? days : null });
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return;
    }
    toast.success(t('settingsSaved'));
    onSaved();
  }

  return (
    <section className="rounded-lg border p-3" aria-labelledby="client-report-settings">
      <h3 id="client-report-settings" className="mb-2 inline-flex items-center gap-2 text-sm font-semibold">
        <CalendarClockIcon className="size-4 text-muted-foreground" aria-hidden />
        {t('frequencyTitle')}
      </h3>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="client-report-frequency">{t('frequency')}</Label>
          <select
            id="client-report-frequency"
            className="h-11 rounded-md border bg-background px-3 text-sm"
            value={frequency}
            disabled={!canEdit || busy}
            onChange={(event) => setFrequency(event.target.value as ClientReportFrequency)}
            data-testid="client-report-frequency"
          >
            {CLIENT_REPORT_FREQUENCIES.map((value) => (
              <option key={value} value={value}>
                {t(`frequencies.${value}`)}
              </option>
            ))}
          </select>
        </div>
        {frequency === 'custom' ? (
          <div className="space-y-1">
            <Label htmlFor="client-report-every-days">{t('everyDays')}</Label>
            <Input id="client-report-every-days" inputMode="numeric" className="h-11 w-24" value={everyDays} disabled={!canEdit || busy} onChange={(event) => setEveryDays(event.target.value)} />
          </div>
        ) : null}
        {canEdit && changed ? (
          <Button type="button" className="min-h-11" onClick={() => void save()} disabled={busy} data-testid="client-report-frequency-save">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SaveIcon className="size-4" aria-hidden />}
            {t('save')}
          </Button>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{settings.frequency === 'never' ? t('frequencyNeverHint') : settings.nextDue ? t(settings.nextDue <= businessToday() ? 'overdue' : 'nextDue', { date: dayText(settings.nextDue) }) : t('frequencyHint')}</p>
    </section>
  );
}

type DraftState = {
  message: string;
  globalPercent: string;
  sections: Array<{ label: string; percent: string }>;
  photoIds: string[];
  extraWorks: ClientReportItem['extraWorks'];
  weatherStopDays: string;
  reservations: string;
  plannedEnd: string;
  lateDays: string;
};

/** 0 is the grey hint of the field, never typed text (client report 24 Dec 2026 P1-12). */
const numberOrEmpty = (value: number) => (value === 0 ? '' : String(value).replace('.', ','));

function stateOf(report: ClientReportItem): DraftState {
  return {
    message: report.message ?? '',
    globalPercent: numberOrEmpty(report.globalPercent),
    sections: report.sections.map((section) => ({ label: section.label, percent: numberOrEmpty(section.percent) })),
    photoIds: report.photoIds,
    extraWorks: report.extraWorks,
    weatherStopDays: numberOrEmpty(report.weatherStopDays),
    reservations: report.reservations ?? '',
    plannedEnd: report.forecast.plannedEnd ?? '',
    lateDays: numberOrEmpty(report.forecast.lateDays),
  };
}

function DraftEditor({ projectId, projectName, report, canWrite, onChanged, t, locale }: { projectId: string; projectName: string; report: ClientReportItem; canWrite: boolean; onChanged: () => Promise<unknown>; t: T; locale: 'en' | 'fr' }) {
  const [state, setState] = useState<DraftState>(() => stateOf(report));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const snapshot = useDirtySnapshot(state, report._id);
  const set = (patch: Partial<DraftState>) => setState((current) => ({ ...current, ...patch }));
  const candidates = report.candidatePhotoIds ?? report.photoIds;
  const plural = (key: string, count: number) => translatePlural(locale, `clientReports.ui.${key}`, count);
  // P2-16: every amendment the report may list, ticked or not (what was taken out stays out until it is ticked again).
  const works = report.candidateExtraWorks ?? report.extraWorks;
  const isListed = (work: ClientReportItem['extraWorks'][number]) => state.extraWorks.some((item) => item.amendmentId === work.amendmentId && item.title === work.title);

  function body() {
    return {
      message: state.message,
      globalPercent: state.globalPercent.trim() === '' ? 0 : (parseNumber(state.globalPercent) ?? undefined),
      sections: state.sections.map((section) => ({ label: section.label, percent: parseNumber(section.percent) ?? 0 })),
      photoIds: state.photoIds,
      extraWorks: state.extraWorks.map((work) => ({ amendmentId: work.amendmentId, title: work.title, status: work.status })),
      weatherStopDays: parseNumber(state.weatherStopDays) ?? 0,
      reservations: state.reservations,
      forecast: { plannedEnd: state.plannedEnd || null, lateDays: Math.max(0, Math.round(parseNumber(state.lateDays) ?? 0)) },
    };
  }

  async function save(): Promise<boolean> {
    setSaving(true);
    setErrors({});
    const result = await sendBusinessRequest(`/api/projects/${projectId}/client-reports/${report._id}`, 'PATCH', body());
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return false;
    }
    snapshot.markClean(state);
    await onChanged();
    return true;
  }
  useUnsavedChangesGuard({ isDirty: canWrite && snapshot.dirty, onSave: save });

  async function preview() {
    if (snapshot.dirty && !(await save())) return;
    window.open(`/api/projects/${projectId}/client-reports/${report._id}/pdf`, '_blank', 'noopener');
  }

  async function remove() {
    setDeleting(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/client-reports/${report._id}`, 'DELETE');
    setDeleting(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    snapshot.markClean(state);
    toast.success(t('draftDeleted'));
    await onChanged();
  }

  async function openSend() {
    if (snapshot.dirty && !(await save())) return;
    setSendOpen(true);
  }

  const period = report.periodFrom ? t('period', { from: dayText(report.periodFrom), to: dayText(report.periodTo) }) : t('periodUntil', { to: dayText(report.periodTo) });
  const disabled = !canWrite || saving;

  return (
    <section className="space-y-4 rounded-lg border border-sky-200 bg-sky-50/40 p-3 dark:bg-sky-950/20" aria-labelledby="client-report-draft" data-testid="client-report-draft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="client-report-draft" className="text-base font-semibold">
          {t('reportTitle', { number: report.number })} <Badge variant="outline">{t('draft')}</Badge>
        </h3>
        <p className="text-sm text-muted-foreground">{period}</p>
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-semibold">{t('progress')}</h4>
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="client-report-global" className="min-w-40">
            {t('overall')}
          </Label>
          <Input id="client-report-global" inputMode="decimal" placeholder="0" className="h-10 w-24 text-right tabular-nums" value={state.globalPercent} disabled={disabled} onChange={(event) => set({ globalPercent: event.target.value })} data-testid="client-report-global" />
          <span className="text-sm text-muted-foreground">%</span>
        </div>
        <ul className="space-y-1.5">
          {state.sections.map((section, index) => (
            <li key={index} className="flex flex-wrap items-center gap-2">
              <span className="min-w-40 flex-1 text-sm">{section.label}</span>
              <div className="h-2 w-32 overflow-hidden rounded bg-muted" aria-hidden>
                <div className="h-2 bg-blue-600" style={{ width: `${Math.max(0, Math.min(100, parseNumber(section.percent) ?? 0))}%` }} />
              </div>
              <Input
                inputMode="decimal"
                placeholder="0"
                aria-label={t('sectionPercent', { label: section.label })}
                className="h-10 w-20 text-right tabular-nums"
                value={section.percent}
                disabled={disabled}
                onChange={(event) => set({ sections: state.sections.map((item, position) => (position === index ? { ...item, percent: event.target.value } : item)) })}
              />
              <span className="text-sm text-muted-foreground">%</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-semibold">{plural('photos', state.photoIds.length)}</h4>
        {candidates.length ? <p className="text-xs text-muted-foreground">{t('photosHint')}</p> : null}
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noPhotos')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" data-testid="client-report-photos">
            {candidates.map((id, index) => {
              const selected = state.photoIds.includes(id);
              return (
                <li key={id}>
                  <label className={cn('relative block cursor-pointer rounded-md border-2', selected ? 'border-blue-600' : 'border-transparent opacity-60')}>
                    <input
                      type="checkbox"
                      className="absolute top-1 left-1 size-4"
                      checked={selected}
                      disabled={disabled}
                      aria-label={t('photoAlt', { index: index + 1 })}
                      onChange={(event) => set({ photoIds: event.target.checked ? [...state.photoIds, id] : state.photoIds.filter((value) => value !== id) })}
                    />
                    {/* eslint-disable-next-line @next/next/no-img-element -- presigned private thumbnail (302), explicit size, lazy */}
                    <img src={`/api/projects/${projectId}/media/${id}/file?variant=thumb`} alt="" width={80} height={80} loading="lazy" className="size-20 rounded object-cover" />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-semibold">{t('extraWorks')}</h4>
        {works.length === 0 ? <p className="text-sm text-muted-foreground">{t('none')}</p> : <p className="text-xs text-muted-foreground">{t('extraWorksHint')}</p>}
        <ul className="space-y-1" data-testid="client-report-extra-works">
          {works.map((work, index) => (
            <li key={`${work.amendmentId ?? 'x'}-${index}`}>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 shrink-0"
                  checked={isListed(work)}
                  disabled={disabled}
                  onChange={(event) => set({ extraWorks: event.target.checked ? works.filter((item) => item === work || isListed(item)) : state.extraWorks.filter((item) => !(item.amendmentId === work.amendmentId && item.title === work.title)) })}
                />
                <span className={cn('min-w-0 flex-1', !isListed(work) && 'text-muted-foreground')}>
                  {work.title}
                  {work.status ? <span className="text-muted-foreground"> — {translate(locale, `amendments.status.${work.status}`)}</span> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="client-report-weather">{t('weatherDays')}</Label>
          <Input id="client-report-weather" inputMode="numeric" placeholder="0" className="h-10 w-24" value={state.weatherStopDays} disabled={disabled} onChange={(event) => set({ weatherStopDays: event.target.value })} />
          {errors.weatherStopDays ? <p className="text-xs text-rose-700">{errors.weatherStopDays}</p> : null}
        </div>
        <div className="space-y-1">
          <Label htmlFor="client-report-planned-end">{t('plannedEnd')}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="client-report-planned-end" type="date" className="h-10 w-44" value={state.plannedEnd} disabled={disabled} onChange={(event) => set({ plannedEnd: event.target.value })} />
            <Label htmlFor="client-report-late" className="text-sm font-normal text-muted-foreground">
              {t('lateDays')}
            </Label>
            <Input id="client-report-late" inputMode="numeric" placeholder="0" className="h-10 w-20" value={state.lateDays} disabled={disabled} onChange={(event) => set({ lateDays: event.target.value })} data-testid="client-report-late" />
          </div>
          <p className="text-xs text-muted-foreground">{(parseNumber(state.lateDays) ?? 0) > 0 ? plural('estimateLate', parseNumber(state.lateDays) ?? 0) : t('estimateOnTime')}</p>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="client-report-reservations">{t('reservations')}</Label>
        <Textarea id="client-report-reservations" rows={3} maxLength={4000} value={state.reservations} disabled={disabled} onChange={(event) => set({ reservations: event.target.value })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="client-report-message">{t('message')}</Label>
        <Textarea id="client-report-message" rows={4} maxLength={10000} value={state.message} disabled={disabled} placeholder={t('messagePlaceholder')} onChange={(event) => set({ message: event.target.value })} data-testid="client-report-message" />
      </div>

      <div className="flex flex-wrap gap-2">
        {canWrite ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void save()} disabled={saving || !snapshot.dirty} data-testid="client-report-save">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SaveIcon className="size-4" aria-hidden />}
            {t('save')}
          </Button>
        ) : null}
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void preview()} disabled={saving} data-testid="client-report-preview">
          <EyeIcon className="size-4" aria-hidden />
          {t('preview')}
        </Button>
        {canWrite ? (
          <>
            <Button type="button" className="min-h-11" onClick={() => void openSend()} disabled={saving} data-testid="client-report-send">
              <SendIcon className="size-4" aria-hidden />
              {t('send')}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11 text-rose-700" onClick={() => setConfirmDelete(true)} disabled={deleting || saving} data-testid="client-report-delete">
              {deleting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <Trash2Icon className="size-4" aria-hidden />}
              {t('deleteDraft')}
            </Button>
          </>
        ) : null}
      </div>
      {/* Browser re-test 22 Dec 2026: deleting a draft (and what was edited in it) asks first. */}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent data-testid="client-report-delete-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteDraftTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDraftBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('deleteDraftNo')}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => {
                setConfirmDelete(false);
                void remove();
              }}
              data-testid="client-report-delete-yes"
            >
              {t('deleteDraft')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {sendOpen ? <SendDialog open={sendOpen} onOpenChange={setSendOpen} projectId={projectId} projectName={projectName} report={report} onSent={onChanged} t={t} locale={locale} /> : null}
    </section>
  );
}

function SendDialog({ open, onOpenChange, projectId, projectName, report, onSent, t, locale }: { open: boolean; onOpenChange: (open: boolean) => void; projectId: string; projectName: string; report: ClientReportItem; onSent: () => Promise<unknown>; t: T; locale: 'en' | 'fr' }) {
  const { prefill } = useSendPrefill('client_report', projectId, open);
  const [recipients, setRecipients] = useState<SendRecipients>({ to: '', cc: [] });
  const [edited, setEdited] = useState(false);
  const [applied, setApplied] = useState<typeof prefill>(null);
  if (prefill && prefill !== applied) {
    setApplied(prefill);
    if (!edited) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const [subject, setSubject] = useState(() => t('subjectDefault', { number: report.number, project: projectName }));
  const [message, setMessage] = useState(() => t('emailDefault').replace(/\\n/g, '\n'));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function send() {
    const check = checkRecipients(recipients);
    if (!check.ok) {
      setErrors({ [check.field]: translate(locale, check.messageKey, { email: check.email ?? '' }) });
      return;
    }
    setBusy(true);
    setErrors({});
    const result = await sendBusinessRequest(`/api/projects/${projectId}/client-reports/${report._id}/send`, 'POST', { to: check.value.to, cc: check.value.cc, subject, message });
    setBusy(false);
    if (!result.ok) {
      setErrors({ ...apiFieldErrors(locale, result.errors), general: apiMessageText(locale, result.message) });
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('sent'));
    onOpenChange(false);
    await onSent();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl" data-testid="client-report-send-dialog">
        <DialogHeader>
          <DialogTitle>{t('sendTitle', { number: report.number })}</DialogTitle>
          <DialogDescription>{t('sendDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <RecipientsField
            value={recipients}
            onChange={(next) => {
              setEdited(true);
              setRecipients(next);
            }}
            suggestions={prefill?.suggestions ?? []}
            disabled={busy}
            testId="client-report-recipients"
          />
          {errors.to || errors.cc ? <p className="text-sm text-rose-700">{errors.to || errors.cc}</p> : null}
          <div className="space-y-1.5">
            <Label htmlFor="client-report-subject">{t('subject')}</Label>
            <Input id="client-report-subject" value={subject} maxLength={300} onChange={(event) => setSubject(event.target.value)} />
            {errors.subject ? <p className="text-xs text-rose-700">{errors.subject}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="client-report-email">{t('emailMessage')}</Label>
            <Textarea id="client-report-email" rows={6} value={message} maxLength={10000} onChange={(event) => setMessage(event.target.value)} />
            {errors.message ? <p className="text-xs text-rose-700">{errors.message}</p> : null}
          </div>
          <p className="text-xs text-muted-foreground">{t('pdfAttached')}</p>
          {errors.general && !errors.to && !errors.cc ? <p className="text-sm text-rose-700">{errors.general}</p> : null}
          <SendHistoryPanel docType="client_report" docId={projectId} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={() => void send()} disabled={busy} data-testid="client-report-send-confirm">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
            {t('sendConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
