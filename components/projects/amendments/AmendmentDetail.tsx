'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { ArrowLeftIcon, DownloadIcon, FilePenLineIcon, FileTextIcon, Loader2Icon, RotateCcwIcon, Trash2Icon, XCircleIcon } from 'lucide-react';
import { toast } from 'sonner';

import { AmendmentInvoiceAction } from '@/components/garage/AmendmentInvoiceAction';
import { AmendmentLineEditor } from '@/components/projects/amendments/AmendmentLineEditor';
import { AmendmentQuantities } from '@/components/projects/amendments/AmendmentQuantities';
import { AmendmentSendDialog } from '@/components/projects/amendments/AmendmentSendDialog';
import { AmendmentStatusBadge, formatDateTime, formatDay, MediaThumbs, SignedCents, useAmendmentUiText } from '@/components/projects/amendments/amendment-shared';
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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { amendmentAction, deleteAmendment, patchAmendment, useAmendment, type AmendmentView, type ContractPreview } from '@/hooks/useProjectAmendments';
import { useProjectProgress } from '@/hooks/useProjectProgress';
import { amendmentActionButtons, amendmentLinesFromReport, storedLineQuantities, suggestedReportTotal } from '@/lib/construction/ui-amendments';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { formatEuros } from '@/lib/tenders/pricing';
import { updateAmendmentSchema } from '@/validators/amendment.schema';

export type AmendmentRights = { canEdit: boolean; canManage: boolean; canDelete: boolean; canViewFinancials: boolean; canViewProgress: boolean; canViewMedia: boolean };

/**
 * M07/F2: one amendment (app/(crm)/projects/[id]/amendments/[amendmentId]). Field report info + photos + suggested
 * lines; while reported / draft: title / description / validity editing and the line editor (prices need
 * projectFinancials:view; totals, line totals and the contract impact before → after come from the server's PATCH /
 * GET answers); afterwards read-only lines with the server's amounts and the sent contract snapshots. Action bar from
 * the API's allowedActions ∩ the user's rights: send (dialog), cancel, reopen, delete; PDF / signed PDF; the
 * customer's decision (signer + date, or the refusal reason).
 */
export function AmendmentDetail({ projectId, amendmentId, rights }: { projectId: string; amendmentId: string; rights: AmendmentRights }) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  const router = useRouter();
  const { item, contractPreview, isLoading, error, mutate } = useAmendment(projectId, amendmentId);
  const { data: progress } = useProjectProgress(rights.canViewProgress ? projectId : null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [busy, setBusy] = useState<string | null>(null);
  const [linesVersion, setLinesVersion] = useState(0);
  const backHref = `/projects/${projectId}?tab=amendments`;

  if (error && !item) {
    return (
      <div className="space-y-3">
        <BackLink href={backHref} label={t('back')} />
        <ErrorMessage message={error.status === 404 ? translate(locale, 'amendments.notFound') : t('loadFailed')} />
        {error.status !== 404 ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void mutate()} data-testid="amendment-retry">
            {t('retry')}
          </Button>
        ) : null}
      </div>
    );
  }
  if (isLoading || !item) {
    return (
      <div className="space-y-3" role="status" aria-label={t('loading')}>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const buttons = amendmentActionButtons(item.allowedActions, rights);
  const editableLines = buttons.edit && rights.canViewFinancials;

  function applyServer(next: AmendmentView, preview: ContractPreview | undefined) {
    void mutate({ success: true, item: next, ...(preview !== undefined ? { contractPreview: preview } : {}) }, { revalidate: false });
  }

  // Client spec 21 Dec 2026 §3.4: « Transformer en avenant » — the report's lines (with their prices and photos) become
  // the amendment's lines; the server moves it reported → draft, then the usual « Envoyer pour signature ».
  const canConvertReport = item.status === 'reported' && editableLines && item.lines.length === 0 && amendmentLinesFromReport(item.suggestedLines).length > 0;
  async function convertReport() {
    setBusy('convert');
    const result = await patchAmendment(projectId, amendmentId, { lines: amendmentLinesFromReport(item!.suggestedLines) });
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return;
    }
    applyServer(result.data.item, result.data.contractPreview);
    // Browser re-test 22 Dec 2026: the line editor keeps its own state; it starts again from the converted lines.
    setLinesVersion((value) => value + 1);
    toast.success(t('reportConverted'));
  }

  async function runAction(action: 'cancel' | 'reopen') {
    setBusy(action);
    const result = await amendmentAction(projectId, amendmentId, action);
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(action === 'cancel' ? t('cancelled') : t('reopened'));
    void mutate();
  }

  async function remove() {
    setBusy('delete');
    const result = await deleteAmendment(projectId, amendmentId);
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    router.push(backHref);
  }

  const before = item.status === 'reported' || item.status === 'draft' ? (contractPreview?.before ?? null) : item.contractTotalsBefore;
  const after = item.status === 'reported' || item.status === 'draft' ? (contractPreview?.after ?? null) : item.contractTotalsAfter;

  return (
    <div className="space-y-5" data-testid="amendment-detail" data-status={item.status}>
      <BackLink href={backHref} label={t('back')} />
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <AmendmentStatusBadge status={item.status} locale={locale} testId="amendment-status" />
          <span className="text-sm text-muted-foreground" data-testid="amendment-number">
            {item.number ?? t('noNumber')}
          </span>
        </div>
        <h1 className="text-xl font-semibold break-words">{item.title}</h1>
        <DecisionInfo item={item} locale={locale} />
      </header>

      <section aria-label={t('actionsLabel')} className="flex flex-wrap gap-2" data-testid="amendment-actions">
        {buttons.send ? <AmendmentSendDialog projectId={projectId} amendment={item} disabled={saveState === 'saving' || saveState === 'error' || item.lines.length === 0} onSent={() => void mutate()} /> : null}
        {item.pdfUrl ? (
          <Button asChild variant="outline" className="min-h-11">
            <a href={item.pdfUrl} target="_blank" rel="noopener noreferrer" data-testid="amendment-pdf">
              <FileTextIcon className="size-4" aria-hidden />
              {t('openPdf')}
            </a>
          </Button>
        ) : null}
        {item.status === 'accepted' && item.signedPdfUrl ? (
          <Button asChild variant="outline" className="min-h-11">
            <a href={item.signedPdfUrl} target="_blank" rel="noopener noreferrer" data-testid="amendment-signed-pdf">
              <DownloadIcon className="size-4" aria-hidden />
              {t('downloadSigned')}
            </a>
          </Button>
        ) : null}
        <AmendmentInvoiceAction projectId={projectId} item={item} onInvoiced={() => void mutate()} />
        {buttons.reopen ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null} onClick={() => void runAction('reopen')} data-testid="amendment-reopen">
            {busy === 'reopen' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <RotateCcwIcon className="size-4" aria-hidden />}
            {t('reopen')}
          </Button>
        ) : null}
        {buttons.cancel ? (
          <Confirm
            trigger={
              <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null} data-testid="amendment-cancel">
                <XCircleIcon className="size-4" aria-hidden />
                {t('cancelAmendment')}
              </Button>
            }
            title={t('cancelTitle')}
            body={t('cancelBody')}
            confirm={t('cancelConfirm')}
            keep={t('keep')}
            onConfirm={() => void runAction('cancel')}
            testId="amendment-cancel-confirm"
          />
        ) : null}
        {buttons.remove ? (
          <Confirm
            trigger={
              <Button type="button" variant="outline" className="min-h-11 text-destructive" disabled={busy !== null} data-testid="amendment-delete">
                <Trash2Icon className="size-4" aria-hidden />
                {t('deleteAmendment')}
              </Button>
            }
            title={t('deleteTitle')}
            body={t('deleteBody')}
            confirm={t('deleteConfirm')}
            keep={t('cancel')}
            onConfirm={() => void remove()}
            testId="amendment-delete-confirm"
          />
        ) : null}
      </section>

      {buttons.edit ? <DetailsForm key={`details-${item._id}`} projectId={projectId} item={item} onSaved={applyServer} /> : <ReadOnlyDetails item={item} locale={locale} />}

      {item.origin === 'field_report' || item.reportMediaIds.length > 0 || item.suggestedLines.length > 0 ? (
        <section className="space-y-2 rounded-lg border p-3" aria-labelledby="amendment-report-title" data-testid="amendment-report-info">
          <h2 id="amendment-report-title" className="text-base font-semibold">
            {t('reportedInfo')}
          </h2>
          {item.reportedBy ? <p className="text-sm text-muted-foreground">{t('reportedBy', { name: item.reportedBy.name })}</p> : null}
          {rights.canViewMedia && item.reportMediaIds.length > 0 ? (
            <MediaThumbs projectId={projectId} ids={item.reportMediaIds} alt={(index) => t('photoAlt', { index })} testId="amendment-report-photos" />
          ) : item.reportMediaIds.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noPhotos')}</p>
          ) : null}
          {item.suggestedLines.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-medium">{t('suggestedByField')}</h3>
              <ul className="list-disc space-y-0.5 pl-5 text-sm">
                {item.suggestedLines.map((line, index) => (
                  <li key={index}>
                    {line.description}
                    {line.quantity !== null ? ` · ${formatQuantityWithUnit(locale, line.quantity, line.unit)}` : ''}
                    {rights.canViewFinancials && typeof line.unitPriceExclTax === 'number' ? ` · ${t('suggestedPrice', { price: formatEuros(line.unitPriceExclTax) })}` : ''}
                  </li>
                ))}
              </ul>
              {/* Client report 24 Dec 2026 P3-08. */}
              {rights.canViewFinancials && suggestedReportTotal(item.suggestedLines) !== null ? (
                <p className="text-sm font-semibold" data-testid="amendment-report-estimate">
                  {t('reportEstimate')} {formatEuros(suggestedReportTotal(item.suggestedLines) as number)} {t('exclTax')}
                </p>
              ) : null}
            </div>
          ) : null}
          {canConvertReport ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="button" className="min-h-11" disabled={busy !== null} onClick={() => void convertReport()} data-testid="amendment-convert-report">
                {busy === 'convert' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <FilePenLineIcon className="size-4" aria-hidden />}
                {t('convertReport')}
              </Button>
              <p className="text-xs text-muted-foreground">{t('convertReportHint')}</p>
            </div>
          ) : null}
        </section>
      ) : null}

      {editableLines ? (
        <AmendmentLineEditor key={`lines-${item._id}-${linesVersion}`} projectId={projectId} amendment={item} workItems={progress?.items ?? []} onServer={applyServer} onStateChange={setSaveState} />
      ) : (
        <ReadOnlyLines item={item} locale={locale} />
      )}
      {!rights.canViewFinancials ? <p className="text-sm text-muted-foreground">{t('financialsHidden')}</p> : null}

      {item.totals ? (
        <section className="space-y-2 rounded-lg border p-3" aria-labelledby="amendment-totals-title" data-testid="amendment-totals">
          <h2 id="amendment-totals-title" className="text-base font-semibold">
            {t('totals')}
          </h2>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <Amount label={t('exclTax')} cents={item.totals.netExclTax} locale={locale} testId="amendment-total-excl" />
            <Amount label={t('vat')} cents={item.totals.vat} locale={locale} testId="amendment-total-vat" />
            <Amount label={t('inclTax')} cents={item.totals.netInclTax} locale={locale} testId="amendment-total-incl" />
          </dl>
        </section>
      ) : null}

      {rights.canViewFinancials ? (
        <section className="space-y-2 rounded-lg border p-3" aria-labelledby="amendment-impact-title" data-testid="amendment-contract-impact">
          <h2 id="amendment-impact-title" className="text-base font-semibold">
            {t('contractImpact')}
          </h2>
          {before && after && before.exclTax !== null && after.exclTax !== null ? (
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="rounded-md border p-2" data-testid="amendment-contract-before">
                <dt className="text-muted-foreground">{t('contractBefore')}</dt>
                <dd className="font-medium">
                  <SignedCents cents={before.exclTax} locale={locale} /> {t('exclTax')}
                </dd>
                {before.inclTax !== null ? (
                  <dd className="text-muted-foreground">
                    <SignedCents cents={before.inclTax} locale={locale} /> {t('inclTax')}
                  </dd>
                ) : null}
              </div>
              <div className="rounded-md border p-2" data-testid="amendment-contract-after">
                <dt className="text-muted-foreground">{t('contractAfter')}</dt>
                <dd className="font-semibold">
                  <SignedCents cents={after.exclTax} locale={locale} /> {t('exclTax')}
                </dd>
                {after.inclTax !== null ? (
                  <dd className="text-muted-foreground">
                    <SignedCents cents={after.inclTax} locale={locale} /> {t('inclTax')}
                  </dd>
                ) : null}
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">{t('impactUnavailable')}</p>
          )}
        </section>
      ) : null}
    </div>
  );
}

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium hover:underline" data-testid="amendment-back">
      <ArrowLeftIcon className="size-4" aria-hidden />
      {label}
    </Link>
  );
}

function Amount({ label, cents, locale, testId }: { label: string; cents: number; locale: TranslationLocale; testId: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium" data-testid={testId}>
        <SignedCents cents={cents} locale={locale} />
      </dd>
    </div>
  );
}

function DecisionInfo({ item, locale }: { item: AmendmentView; locale: TranslationLocale }) {
  const t = useAmendmentUiText(locale);
  return (
    <div className="space-y-1 text-sm" data-testid="amendment-decision">
      {item.validUntil ? (
        <p className="text-muted-foreground" data-testid="amendment-valid-until">
          {t('validUntil')}: {formatDay(locale, item.validUntil)}
        </p>
      ) : null}
      {item.sentAt ? <p className="text-muted-foreground">{t('sentInfo', { date: formatDateTime(locale, item.sentAt), to: item.sentTo.join(', ') })}</p> : null}
      {item.status === 'accepted' ? <p className="font-medium text-emerald-900">{t('acceptedInfo', { name: item.signing.signerName ?? '', date: formatDateTime(locale, item.signing.signedAt) })}</p> : null}
      {item.status === 'refused' ? (
        <div className="rounded-md border border-red-300 bg-red-50 p-2 text-red-900" data-testid="amendment-refusal">
          <p className="font-medium">{t('refusedInfo', { date: formatDateTime(locale, item.signing.signedAt) })}</p>
          {item.signing.refusalReason ? <p data-testid="amendment-refusal-reason">{t('refusalReason', { reason: item.signing.refusalReason })}</p> : null}
        </div>
      ) : null}
      {item.status === 'expired' ? <p className="text-orange-900">{t('expiredInfo')}</p> : null}
    </div>
  );
}

function ReadOnlyDetails({ item, locale }: { item: AmendmentView; locale: TranslationLocale }) {
  if (!item.description) return null;
  return (
    <section className="rounded-lg border p-3" aria-label={translate(locale, 'amendments.ui.details')}>
      <p className="text-sm break-words whitespace-pre-line">{item.description}</p>
    </section>
  );
}

function ReadOnlyLines({ item, locale }: { item: AmendmentView; locale: TranslationLocale }) {
  const t = useAmendmentUiText(locale);
  const actionLabel = { add: t('actionAdd'), remove: t('actionRemove'), modify_quantity: t('actionModify') } as const;
  return (
    <section className="space-y-2" aria-labelledby="amendment-lines-title" data-testid="amendment-lines">
      <h2 id="amendment-lines-title" className="text-base font-semibold">
        {t('lines')}
      </h2>
      {item.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noLines')}</p>
      ) : (
        <ol className="space-y-2">
          {item.lines.map((line) => {
            const quantities = storedLineQuantities(line);
            return (
            <li key={line._id} className="rounded-lg border p-3 text-sm" data-testid={`amendment-readonly-line-${line._id}`}>
              <p className="text-xs font-medium text-muted-foreground">{actionLabel[line.action]}</p>
              <p className="font-medium break-words">{[line.number, line.description].filter(Boolean).join(' ')}</p>
              {quantities ? <AmendmentQuantities quantities={quantities} unit={line.unit} locale={locale} className="my-2" testId={`amendment-readonly-quantities-${line._id}`} /> : null}
              <p className="flex flex-wrap justify-between gap-2">
                <span className={quantities ? 'text-muted-foreground' : 'tabular-nums'}>
                  {quantities ? t('lineTotal') : null}
                  {quantities ? null : line.quantityDelta > 0 && line.action !== 'add' ? '+' : ''}
                  {quantities ? null : formatQuantityWithUnit(locale, line.quantityDelta, line.unit)}
                </span>
                {line.totalExclTax !== undefined ? <SignedCents cents={line.totalExclTax} locale={locale} className="font-medium" /> : null}
              </p>
            </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function DetailsForm({ projectId, item, onSaved }: { projectId: string; item: AmendmentView; onSaved: (item: AmendmentView, preview: ContractPreview | undefined) => void }) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? '');
  const [validUntil, setValidUntil] = useState(item.validUntil ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = title !== item.title || description !== (item.description ?? '') || validUntil !== (item.validUntil ?? '');
  // Client spec 21 Dec 2026 §1.1 (G1).
  useUnsavedChangesGuard({ isDirty: dirty, onSave: () => save() });

  async function save(): Promise<boolean> {
    const body = { title: title.trim(), description: description.trim() || null, validUntil: validUntil || null };
    const parsed = updateAmendmentSchema.safeParse(body);
    if (!parsed.success) {
      setError(apiMessageText(locale, parsed.error.issues[0]?.message));
      return false;
    }
    setSaving(true);
    setError(null);
    const result = await patchAmendment(projectId, item._id, body);
    setSaving(false);
    if (!result.ok) {
      setError(Object.values(apiFieldErrors(locale, result.errors))[0] ?? apiMessageText(locale, result.message));
      return false;
    }
    toast.success(t('saved'));
    onSaved(result.data.item, result.data.contractPreview);
    return true;
  }

  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      noValidate
      aria-label={t('details')}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      data-testid="amendment-details-form"
    >
      <div className="space-y-1.5">
        <Label htmlFor="amendment-title">{t('title')}</Label>
        <Input id="amendment-title" className="min-h-11" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} data-testid="amendment-title" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="amendment-description">{t('description')}</Label>
        <Textarea id="amendment-description" rows={3} maxLength={5000} value={description} onChange={(event) => setDescription(event.target.value)} data-testid="amendment-description" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="amendment-valid-until-input">{t('validUntil')}</Label>
        <Input id="amendment-valid-until-input" className="min-h-11 sm:w-56" type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} data-testid="amendment-valid-until-input" />
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="outline" className="min-h-11" disabled={!dirty || saving} data-testid="amendment-details-save">
        {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
        {saving ? t('saving') : translate(locale, 'progress.ui.save')}
      </Button>
    </form>
  );
}

function Confirm({ trigger, title, body, confirm, keep, onConfirm, testId }: { trigger: React.ReactNode; title: string; body: string; confirm: string; keep: string; onConfirm: () => void; testId: string }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent data-testid={`${testId}-dialog`}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{keep}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={onConfirm} data-testid={testId}>
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
