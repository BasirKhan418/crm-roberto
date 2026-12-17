'use client';

import { useState } from 'react';

import { toast } from 'sonner';

import { FilePlus2Icon, InfoIcon, ShieldCheckIcon, TriangleAlertIcon } from 'lucide-react';

import { BillingInvoicesList } from '@/components/projects/billing/BillingInvoicesList';
import { BillingKpis } from '@/components/projects/billing/BillingKpis';
import { CreditNoteDialog } from '@/components/projects/billing/CreditNoteDialog';
import { NewInvoiceWizard, type WizardPrefill } from '@/components/projects/billing/NewInvoiceWizard';
import { ScheduleEditor } from '@/components/projects/billing/ScheduleEditor';
import { useLocale } from '@/components/providers/locale-provider';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import KpiCards from '@/components/ui/KpiCards';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useProject } from '@/hooks/useProject';
import { releaseRetention, useClientBillingContact, useProjectBilling, type BillingInvoiceRow, type BillingSummary } from '@/hooks/useProjectBilling';
import { formatCents, formatPercent, wizardPrefillOfEntry, type UiLocale } from '@/lib/construction/billing-ui';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';

type DialogState = { kind: 'wizard'; prefill: WizardPrefill | null } | { kind: 'creditNote'; invoice: BillingInvoiceRow } | null;

/**
 * M07/F3: project Billing tab, mounted by app/(crm)/projects/[id]/page.tsx only with projectFinancials:view and
 * the construction feature (money is never rendered without it). KPI cards + stacked bar, invoices with their credit
 * notes, the "New invoice" wizard (invoices:create), credit notes (invoices:manage) and the invoicing schedule.
 * Every amount is the server's (summary / previews); issued invoices are immutable (no edit action here).
 */
export function ProjectBillingTab({ projectId, projectStatus = null }: { projectId: string; projectStatus?: string | null }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const { user } = useAuthMe();
  const access = (moduleKey: 'invoices', action: 'create' | 'manage') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  // Client report 17 Dec 2026 (I4): a cancelled project is no longer invoiced (credit notes stay possible); a closed
  // project only takes its final invoice (the server refuses the other kinds) and its schedule is frozen.
  const canIssue = access('invoices', 'create') && projectStatus !== 'cancelled';
  const scheduleEditable = canIssue && projectStatus !== 'completed';
  const canCreditNote = access('invoices', 'manage');
  const { summary, isLoading, error, mutate } = useProjectBilling(projectId);
  const { project } = useProject(projectId);
  // Client report I8 / I11: the invoice goes to the « Facturer à » client when one is set, else the maître d'ouvrage.
  const billedClientId = project?.billToClientId || project?.clientId || null;
  const { email: defaultRecipient, hasAddress: billedClientHasAddress } = useClientBillingContact(canIssue ? billedClientId : null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const close = () => setDialog(null);
  const refresh = () => void mutate();

  return (
    <section className="space-y-4" data-testid="project-billing-tab" data-project-id={projectId} aria-labelledby="billing-tab-title">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="billing-tab-title" className="text-lg font-semibold">
          {translate(locale, 'billing.tabLabel')}
        </h2>
        {canIssue && summary ? (
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setDialog({ kind: 'wizard', prefill: null })} data-testid="billing-new-invoice">
            <FilePlus2Icon className="size-4" aria-hidden />
            {t('newInvoice')}
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={refresh} data-testid="billing-retry">
            {t('retry')}
          </Button>
        </div>
      ) : isLoading || !summary ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          <KpiCards cards={[]} locale={locale} loading cols={4} skeletonCount={8} />
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <BillingKpis summary={summary} locale={locale} />

          {summary.R < 0 ? (
            // M10/F2 (M07-D23): a removal amendment after an advance leaves R < 0; point to the remedy (display only).
            <p
              role="note"
              className="flex min-w-0 items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm break-words text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-50"
              data-testid="billing-over-invoiced-hint"
            >
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0">{translate(locale, 'releasePolish.billing.overInvoicedHint')}</span>
            </p>
          ) : null}

          <RetentionCard projectId={projectId} summary={summary} locale={locale} canRelease={canCreditNote} onReleased={refresh} />

          <section className="space-y-2" aria-labelledby="billing-invoices-title">
            <h3 id="billing-invoices-title" className="text-base font-semibold">
              {t('invoices.title')}
            </h3>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="billing-immutable-notice">
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {t('immutableNotice')}
            </p>
            <BillingInvoicesList
              invoices={summary.invoices}
              creditNotes={summary.creditNotes}
              locale={locale}
              isMobile={isMobile}
              canCreditNote={canCreditNote}
              onCreditNote={(invoice) => setDialog({ kind: 'creditNote', invoice })}
            />
          </section>

          <ScheduleEditor
            key={`${summary.schedule.updatedAt ?? 'none'}:${summary.schedule.entries.map((entry) => `${entry._id}:${entry.status}`).join(',')}`}
            projectId={projectId}
            schedule={summary.schedule}
            invoiceNumbers={Object.fromEntries(summary.invoices.map((invoice) => [invoice.id, invoice.number]))}
            locale={locale}
            isMobile={isMobile}
            canEdit={scheduleEditable}
            onSaved={refresh}
            onReview={(entry) => setDialog({ kind: 'wizard', prefill: { ...wizardPrefillOfEntry(entry, locale), scheduleEntryId: entry._id } })}
          />
        </>
      )}

      {dialog?.kind === 'wizard' ? <NewInvoiceWizard projectId={projectId} locale={locale} defaultRecipient={defaultRecipient} clientHasAddress={billedClientHasAddress} billedClientId={billedClientId} prefill={dialog.prefill} scheduleEntries={summary?.schedule.entries ?? []} onOpenChange={(open) => (open ? undefined : close())} onIssued={refresh} /> : null}
      {dialog?.kind === 'creditNote' ? (
        <CreditNoteDialog invoiceId={dialog.invoice.id} invoiceNumber={dialog.invoice.number} locale={locale} onOpenChange={(open) => (open ? undefined : close())} onIssued={refresh} />
      ) : null}
    </section>
  );
}

/**
 * Test report C6: the project's retenue de garantie. Shows what is withheld on the issued invoices and lets a
 * manager (invoices:manage) release it at the end of the guarantee period, after which it is due again.
 */
function RetentionCard({
  projectId,
  summary,
  locale,
  canRelease,
  onReleased,
}: {
  projectId: string;
  summary: BillingSummary;
  locale: UiLocale;
  canRelease: boolean;
  onReleased: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.retention.${key}`, vars);
  const [releasing, setReleasing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const retention = summary.retention;
  if (!retention || (retention.percent <= 0 && retention.total <= 0)) return null;

  // Client report 16 Dec 2026: the CRM's confirmation dialog, not the browser's confirm().
  const release = async () => {
    setReleasing(true);
    const result = await releaseRetention(projectId);
    setReleasing(false);
    setConfirmOpen(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('released', { amount: formatCents(locale, result.data.item.amount) }));
    onReleased();
  };

  return (
    <section className="space-y-2 rounded-xl border p-3 text-sm" aria-labelledby="billing-retention-title" data-testid="billing-retention">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <h3 id="billing-retention-title" className="flex items-center gap-1.5 text-base font-semibold">
            <ShieldCheckIcon className="size-4 shrink-0" aria-hidden />
            {t('title', { percent: formatPercent(locale, retention.percent) })}
          </h3>
          <p className="text-xs text-muted-foreground">
            {retention.releaseDate ? t('releaseDate', { date: new Date(`${retention.releaseDate}T00:00:00`).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB') }) : t('noReleaseDate')}
          </p>
        </div>
        {canRelease && retention.withheld > 0 ? (
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setConfirmOpen(true)} disabled={releasing} data-testid="billing-retention-release">
            {t('release')}
          </Button>
        ) : null}
      </div>
      <AlertDialog open={confirmOpen} onOpenChange={(open) => (releasing ? undefined : setConfirmOpen(open))}>
        <AlertDialogContent data-testid="billing-retention-release-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('release')}</AlertDialogTitle>
            <AlertDialogDescription>{t('confirm', { amount: formatCents(locale, retention.withheld) })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={releasing}>{t('cancel')}</AlertDialogCancel>
            <Button type="button" onClick={() => void release()} disabled={releasing} data-testid="billing-retention-release-confirm">
              {t('release')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        <div className="flex justify-between gap-3 sm:block">
          <dt className="text-muted-foreground">{t('withheld')}</dt>
          <dd className="tabular-nums font-medium" data-testid="billing-retention-withheld">
            {formatCents(locale, retention.withheld)}
          </dd>
        </div>
        <div className="flex justify-between gap-3 sm:block">
          <dt className="text-muted-foreground">{t('releasedTotal')}</dt>
          <dd className="tabular-nums font-medium" data-testid="billing-retention-released">
            {formatCents(locale, retention.released)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
