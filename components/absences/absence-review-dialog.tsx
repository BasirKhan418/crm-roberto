'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';

import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { absencePeriod, type AbsenceAction } from '@/components/absences/absence-list';
import { absenceTypeLabel, formatPlanningDay } from '@/components/planning/planning-shared';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import type { AbsenceConflictItem, AbsenceItem } from '@/hooks/useAbsences';
import { translate } from '@/lib/i18n/messages';

/** Planning link of a conflict: the people view on the first overlapping day. */
export function conflictPlanningHref(conflict: Pick<AbsenceConflictItem, 'date'>): string {
  return `/planning?view=day&date=${encodeURIComponent(conflict.date)}&mode=people`;
}

/** The list shown after an approval (or a manager's approved sickness) that overlaps site assignments. */
export function ConflictList({ conflicts }: { conflicts: readonly AbsenceConflictItem[] }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `absences.ui.${key}`, vars);
  return (
    <div className="space-y-2 rounded-xl border border-amber-700 bg-amber-50 p-3 dark:bg-amber-950" role="status" data-testid="absence-conflicts">
      <p className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-100">
        <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
        {t('conflictsTitle', { count: conflicts.length })}
      </p>
      <ul className="space-y-1 text-sm">
        {conflicts.map((conflict) => (
          <li key={conflict.assignmentId} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {conflict.projectNumber} {conflict.projectName} · {formatPlanningDay(locale, conflict.date, { weekday: 'short', day: 'numeric', month: 'short' })}
            </span>
            <Link href={conflictPlanningHref(conflict)} className="text-sm font-medium underline underline-offset-2" data-testid={`absence-conflict-link-${conflict.assignmentId}`}>
              {t('openPlanning')}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * M05/F2: confirmation of a review (approve / reject) or a cancellation, with an optional note (required to cancel an
 * approved absence, M05-D10). An approval that overlaps assignments shows the conflicts before closing.
 */
export function AbsenceReviewDialog({
  absence,
  action,
  onOpenChange,
  onDone,
}: {
  absence: AbsenceItem;
  action: AbsenceAction;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `absences.ui.${key}`, vars);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflicts, setConflicts] = useState<AbsenceConflictItem[] | null>(null);
  // Opened from state (no DialogTrigger): Radix would send the focus to <body> on close. The opener (approve / reject /
  // cancel button) gets it back when it still exists, as in ResponsivePanel (M05/T6 keyboard test).
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const noteRequired = action === 'cancel' && absence.status === 'approved';
  const person = absence.user?.name ?? '';
  const summary = `${absenceTypeLabel(locale, absence.type)} · ${absencePeriod(locale, absence)}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (noteRequired && !note.trim()) {
      setError(translate(locale, 'absences.validation.noteRequired'));
      return;
    }
    setSaving(true);
    setError(null);
    const result = await sendBusinessRequest<{ conflicts?: AbsenceConflictItem[] }>(`/api/absences/${absence._id}/${action}`, 'POST', { note });
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setError(fields.note ?? apiMessageText(locale, result.message));
      return;
    }
    toast.success(t(`done.${action}`));
    onDone();
    const found = result.data.conflicts ?? [];
    if (action === 'approve' && found.length > 0) setConflicts(found);
    else onOpenChange(false);
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        data-testid="absence-review-dialog"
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
          <DialogTitle>{t(`confirm.${action}`, { name: person })}</DialogTitle>
          <DialogDescription>{summary}</DialogDescription>
        </DialogHeader>
        {conflicts ? (
          <div className="space-y-3">
            <ConflictList conflicts={conflicts} />
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)} data-testid="absence-conflicts-close">
                {t('close')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form className="space-y-3" onSubmit={submit} noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="absence-review-note">{noteRequired ? t('noteRequired') : t('noteOptional')}</Label>
              <Textarea
                id="absence-review-note"
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'absence-review-error' : undefined}
                data-testid="absence-review-note"
              />
            </div>
            {error ? (
              <p id="absence-review-error" className="text-sm text-red-700 dark:text-red-300" role="alert">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('back')}
              </Button>
              <Button type="submit" variant={action === 'approve' ? 'default' : 'destructive'} disabled={saving} data-testid="absence-review-confirm">
                {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {t(`actions.${action}`)}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
