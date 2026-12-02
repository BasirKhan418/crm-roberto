'use client';

import { useRef, useState, type FormEvent } from 'react';

import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { PlanningProjectRow } from '@/lib/planning/build-planning';
import { translate } from '@/lib/i18n/messages';

type Warning = { code: string; projectId?: string; projectNumber?: string; projectName?: string; startDate?: string; endDate?: string };

export type AssignDraft = { personId: string; personName: string; projectId: string | null; day: string };

/**
 * M05/F1: confirms a new assignment (site, role, dates, start / departure times, instructions) before
 * POST /api/projects/[id]/assignments. Overlap warnings (double_booked) are shown after saving, never block it.
 */
export function AssignDialog({
  draft,
  sites,
  onOpenChange,
  onSaved,
}: {
  draft: AssignDraft;
  sites: readonly PlanningProjectRow[];
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `planning.ui.${key}`, vars);
  const [projectId, setProjectId] = useState(draft.projectId ?? '');
  const [role, setRole] = useState<'worker' | 'supervisor'>('worker');
  const [startDate, setStartDate] = useState(draft.day);
  const [endDate, setEndDate] = useState(draft.day);
  const [startTime, setStartTime] = useState('07:30');
  const [departureTime, setDepartureTime] = useState('');
  const [instructions, setInstructions] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Warning[] | null>(null);
  const [saving, setSaving] = useState(false);
  // Opened from state (no DialogTrigger): Radix would send the focus to <body> on close. The opener ("Assign" button
  // or drag handle) gets it back, as in ResponsivePanel (M05/T6 keyboard test).
  const returnFocusRef = useRef<HTMLElement | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!projectId) {
      setErrors({ projectId: t('siteRequired') });
      return;
    }
    setSaving(true);
    setErrors({});
    setFormError(null);
    const result = await sendBusinessRequest<{ warnings?: Warning[] }>(`/api/projects/${projectId}/assignments`, 'POST', {
      userId: draft.personId,
      role,
      startDate,
      endDate,
      startTime: startTime || null,
      departureTime: departureTime || null,
      instructions,
    });
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      setFormError(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('assignSaved', { name: draft.personName }));
    onSaved();
    const found = result.data.warnings ?? [];
    if (found.length > 0) setWarnings(found);
    else onOpenChange(false);
  }

  const fieldError = (name: string) =>
    errors[name] ? (
      <p className="text-xs text-red-700 dark:text-red-300" id={`assign-${name}-error`}>
        {errors[name]}
      </p>
    ) : null;

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        data-testid="planning-assign-dialog"
        onOpenAutoFocus={() => {
          returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          returnFocusRef.current = null;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('assignTitle', { name: draft.personName })}</DialogTitle>
          <DialogDescription>{t('assignDescription')}</DialogDescription>
        </DialogHeader>
        {warnings ? (
          <div className="space-y-3" data-testid="planning-assign-warnings">
            <p className="text-sm font-medium text-amber-900 dark:text-amber-100">{t('doubleBooked')}</p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {warnings.map((warning, index) => (
                <li key={`${warning.projectId ?? ''}-${index}`}>{`${[warning.projectNumber, warning.projectName].filter(Boolean).join(' ')} · ${warning.startDate ?? ''} → ${warning.endDate ?? ''}`}</li>
              ))}
            </ul>
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)} data-testid="planning-assign-close">
                {t('close')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form className="space-y-3" onSubmit={submit} noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="assign-site">{t('siteField')}</Label>
              <select
                id="assign-site"
                className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
                aria-invalid={Boolean(errors.projectId)}
                aria-describedby={errors.projectId ? 'assign-projectId-error' : undefined}
                data-testid="planning-assign-site"
              >
                <option value="">{t('chooseSite')}</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {`${site.number} ${site.name}`}
                  </option>
                ))}
              </select>
              {fieldError('projectId')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="assign-role">{t('roleField')}</Label>
              <select id="assign-role" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={role} onChange={(event) => setRole(event.target.value as 'worker' | 'supervisor')}>
                <option value="worker">{t('roles.worker')}</option>
                <option value="supervisor">{t('roles.supervisor')}</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="assign-start">{t('startDate')}</Label>
                <Input id="assign-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} data-testid="planning-assign-start" />
                {fieldError('startDate')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="assign-end">{t('endDate')}</Label>
                <Input id="assign-end" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} data-testid="planning-assign-end" />
                {fieldError('endDate')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="assign-start-time">{t('startTime')}</Label>
                <Input id="assign-start-time" type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} />
                {fieldError('startTime')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="assign-departure-time">{t('departureTime')}</Label>
                <Input id="assign-departure-time" type="time" value={departureTime} onChange={(event) => setDepartureTime(event.target.value)} />
                {fieldError('departureTime')}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="assign-instructions">{t('instructions')}</Label>
              <Textarea id="assign-instructions" rows={3} maxLength={4000} value={instructions} onChange={(event) => setInstructions(event.target.value)} />
              {fieldError('instructions')}
            </div>
            {formError && Object.keys(errors).length === 0 ? (
              <p className="text-sm text-red-700 dark:text-red-300" role="alert">
                {formError}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={saving} data-testid="planning-assign-submit">
                {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {t('assignSubmit')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
