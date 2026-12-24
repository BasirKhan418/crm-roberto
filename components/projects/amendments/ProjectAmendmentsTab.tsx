'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ChevronRightIcon, Loader2Icon, MegaphoneIcon, PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { AmendmentStatusBadge, CentsOrHidden, formatDay, useAmendmentUiText } from '@/components/projects/amendments/amendment-shared';
import { AbandonFormDialog } from '@/components/navigation/AbandonFormDialog';
import { ReportExtraWorkPanel } from '@/components/projects/amendments/ReportExtraWorkPanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { createAmendment, useProjectAmendments } from '@/hooks/useProjectAmendments';
import { AMENDMENT_STATUSES } from '@/lib/construction/constants';
import { suggestedReportTotal } from '@/lib/construction/ui-amendments';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';
import { createAmendmentSchema } from '@/validators/amendment.schema';

/**
 * M07/F2: project "Amendments" tab: newest first, status filter, status badges (text + colour), number,
 * net amount excl. VAT (only when the API sends it: projectFinancials:view), date. "New amendment" (amendments:manage)
 * creates a draft and opens its page; "Report extra work" (amendments:create, technicians too) opens the field report.
 */
/** `locked`: a cancelled chantier (client report I4): amendments stay readable, no new one. */
export function ProjectAmendmentsTab({ projectId, locked = false }: { projectId: string; locked?: boolean }) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  const { user } = useAuthMe();
  const can = (action: 'create' | 'manage') => !locked && hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'amendments', action });
  const [status, setStatus] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const { items, isLoading, error, mutate } = useProjectAmendments(projectId, status || null);

  return (
    <div className="space-y-4" data-testid="project-amendments-tab" data-project-id={projectId}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <Label htmlFor="amendments-status-filter">{t('statusFilter')}</Label>
          <select
            id="amendments-status-filter"
            className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:w-56"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            data-testid="amendments-status-filter"
          >
            <option value="">{t('allStatuses')}</option>
            {AMENDMENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {translate(locale, `amendments.status.${value}`)}
              </option>
            ))}
          </select>
          {/* Client spec 21 Dec 2026 §3.4: the field reports waiting for a price, in one click. */}
          <Button type="button" variant={status === 'reported' ? 'default' : 'outline'} size="sm" className="min-h-11 sm:ml-2" aria-pressed={status === 'reported'} onClick={() => setStatus(status === 'reported' ? '' : 'reported')} data-testid="amendments-filter-to-price">
            {t('toPrice')}
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('create') ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setReportOpen(true)} data-testid="amendments-report-extra">
              <MegaphoneIcon className="size-4" aria-hidden />
              {t('reportExtraWork')}
            </Button>
          ) : null}
          {can('manage') ? <NewAmendmentDialog projectId={projectId} /> : null}
        </div>
      </div>

      {error && !items ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()} data-testid="amendments-retry">
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && !items ? (
        <div className="space-y-2" role="status" aria-label={t('loading')}>
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      ) : !items || items.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <ul className="space-y-2" aria-label={t('regionLabel')} data-testid="amendments-list">
          {items.map((item) => (
            <li key={item._id}>
              <Link
                href={`/projects/${projectId}/amendments/${item._id}`}
                className="flex items-center gap-3 rounded-lg border p-3 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                data-testid={`amendment-row-${item._id}`}
              >
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <AmendmentStatusBadge status={item.status} locale={locale} testId={`amendment-status-${item._id}`} />
                    <span className="text-sm text-muted-foreground">{item.number ?? t('noNumber')}</span>
                  </span>
                  <span className="block font-medium break-words">{item.title}</span>
                  <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>{t('createdOn', { date: formatDay(locale, item.createdAt) })}</span>
                    {item.status === 'reported' && item.lines.length === 0 ? (
                      (() => {
                        const estimate = suggestedReportTotal(item.suggestedLines);
                        return estimate !== null ? (
                          <span className="font-medium text-foreground" data-testid={`amendment-estimate-${item._id}`}>
                            {t('reportEstimate')} <CentsOrHidden cents={estimate} locale={locale} /> {t('exclTax')}
                          </span>
                        ) : null;
                      })()
                    ) : item.totals ? (
                      <span className="font-medium text-foreground" data-testid={`amendment-amount-${item._id}`}>
                        <CentsOrHidden cents={item.totals.netExclTax} locale={locale} /> {t('exclTax')}
                      </span>
                    ) : null}
                  </span>
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}

      {can('create') ? <ReportExtraWorkPanel open={reportOpen} onOpenChange={setReportOpen} projectId={projectId} onReported={() => void mutate()} /> : null}
    </div>
  );
}

function NewAmendmentDialog({ projectId }: { projectId: string }) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Client spec 21 Dec 2026 §1.2 (G2): « Annuler » asks before throwing away what was typed.
  const [abandonOpen, setAbandonOpen] = useState(false);
  const typed = Boolean(title.trim() || description.trim());

  function close() {
    setOpen(false);
    setTitle('');
    setDescription('');
    setError(null);
  }

  async function submit() {
    const body = { title: title.trim(), description: description.trim() || null, origin: 'manager' as const };
    const parsed = createAmendmentSchema.safeParse(body);
    if (!parsed.success) {
      setError(apiMessageText(locale, parsed.error.issues[0]?.message));
      return;
    }
    setSaving(true);
    const result = await createAmendment(projectId, body);
    setSaving(false);
    if (!result.ok) {
      setError(Object.values(apiFieldErrors(locale, result.errors))[0] ?? apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('created'));
    setOpen(false);
    router.push(`/projects/${projectId}/amendments/${result.data.item._id}`);
  }

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpen(true);
          return;
        }
        // X, Escape, click outside: the window's own guard asked already (components/ui/window-guard.tsx).
        close();
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11" data-testid="amendments-new">
          <PlusIcon className="size-4" aria-hidden />
          {t('newAmendment')}
        </Button>
      </DialogTrigger>
      <DialogContent data-testid="amendment-create-dialog">
        <DialogHeader>
          <DialogTitle>{t('createTitle')}</DialogTitle>
          <DialogDescription>{t('createDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="amendment-create-form"
          className="space-y-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="amendment-create-title">{t('title')}</Label>
            <Input id="amendment-create-title" className="min-h-11" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} data-testid="amendment-create-title" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="amendment-create-description">{t('description')}</Label>
            <Textarea id="amendment-create-description" rows={3} maxLength={5000} value={description} onChange={(event) => setDescription(event.target.value)} />
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => (typed ? setAbandonOpen(true) : close())} data-testid="amendment-create-cancel">
            {t('cancel')}
          </Button>
          <Button type="submit" form="amendment-create-form" className="min-h-11" disabled={saving} data-testid="amendment-create-submit">
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AbandonFormDialog open={abandonOpen} onOpenChange={setAbandonOpen} documentKind="amendment" onConfirm={close} />
    </>
  );
}
