'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useNavigationGuard } from '@/components/navigation/NavigationGuardProvider';

import { ArrowLeftIcon, Loader2Icon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ContactSelect, nativeSelectClass } from '@/components/contacts/ContactSelect';
import { ClaimStatusBadge, claimText, dayInput, formatDateTime } from '@/components/garage/claims/claim-ui';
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { addClaimNote, decideClaim, deleteClaim, moveClaim, updateClaim, useClaim, type ClaimInput, type ClaimItem } from '@/hooks/useClaims';
import { formatCents } from '@/lib/construction/billing-ui';
import { CLAIM_DECISION_STATUSES, CLAIM_STATUSES, CLAIM_TYPES, CLAIM_VAT_TREATMENTS, claimAllocation, type ClaimDecision, type ClaimStatus, type ClaimType, type ClaimVatTreatment } from '@/lib/garage/claims';
import { formatInvoiceDisplayNumber, type TranslationLocale } from '@/lib/i18n/messages';
import { formatCentsInput, parseEuroInputToCents } from '@/lib/tenders/review-editor';

export type ClaimRights = { canEdit: boolean; canDelete: boolean };
export type ClaimExtraTab = { value: string; label: string; content: React.ReactNode };

const MOVABLE = CLAIM_STATUSES.filter((status) => !(CLAIM_DECISION_STATUSES as readonly string[]).includes(status));

/**
 * Garage sector (§9): one claim. Header (number, status, vehicle, customer, repair order), status change (decision
 * statuses go through "Record the decision"), the insurer decision with the computed insurer / customer shares
 * (money only with projectFinancials:view: the API leaves `decision` out otherwise), editable details, and the
 * chronological history with internal notes. Documents and billing come as extra tabs.
 */
export function ClaimDetail({ id, rights, extraTabs = () => [] }: { id: string; rights: ClaimRights; extraTabs?: (claim: ClaimItem, refresh: () => void) => ClaimExtraTab[] }) {
  const navigationGuard = useNavigationGuard();
  const { locale } = useLocale();
  const t = claimText(locale);
  const router = useRouter();
  const { claim, isLoading, error, mutate } = useClaim(id);
  const [tab, setTab] = useState('overview');

  if (error && !claim) {
    return (
      <div className="space-y-3">
        <BackLink label={t('back')} />
        <ErrorMessage message={error.status === 404 ? t('errors.notFound') : t('loadFailed')} />
      </div>
    );
  }
  if (isLoading || !claim) return <Skeleton className="h-96 w-full rounded-2xl" />;

  const refresh = () => void mutate();
  const apply = (item: ClaimItem) => void mutate({ success: true, item }, { revalidate: false });
  const moneyVisible = 'decision' in claim;
  const extra = extraTabs(claim, refresh);

  async function remove() {
    const result = await deleteClaim(id);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('actions.deleted'));
    router.push('/claims');
  }

  return (
    <div className="space-y-5" data-testid="claim-detail" data-status={claim.status}>
      <BackLink label={t('back')} />
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{claim.number}</h1>
          <ClaimStatusBadge status={claim.status} locale={locale} />
          <span className="text-sm text-muted-foreground">{t(`types.${claim.type}`)}</span>
        </div>
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {claim.vehicle ? (
            <Link href={`/vehicles/${claim.vehicle._id}`} className="font-mono font-medium hover:underline">
              {claim.vehicle.plate}
              {claim.vehicle.label ? <span className="font-sans text-muted-foreground"> · {claim.vehicle.label}</span> : null}
            </Link>
          ) : null}
          {claim.client ? (
            <Link href={`/clients/${claim.client._id}`} className="hover:underline">
              {claim.client.name}
            </Link>
          ) : null}
          {claim.project ? (
            <Link href={`/projects/${claim.project._id}`} className="hover:underline">
              {claim.project.number} · {claim.project.name}
            </Link>
          ) : null}
        </p>
      </header>

      <section className="flex flex-wrap items-start gap-2" aria-label={t('status.change')}>
        {rights.canEdit ? <StatusControl claim={claim} onDone={apply} /> : null}
        {rights.canEdit && moneyVisible ? <DecisionDialog claim={claim} onDone={apply} /> : null}
        {/* Garage QA report 18 Dec 2026 (G6): an invoiced claim is never deleted, whatever its status. */}
        {rights.canDelete && !['invoiced', 'settled'].includes(claim.status) && (claim.invoiceNumbers ?? []).length === 0 ? (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="outline" className="min-h-11 text-destructive" data-testid="claim-delete">
                <Trash2Icon className="size-4" aria-hidden />
                {t('actions.delete')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('actions.delete')}</AlertDialogTitle>
                <AlertDialogDescription>{t('actions.deleteConfirm')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="min-h-11">{t('actions.cancel')}</AlertDialogCancel>
                <AlertDialogAction className="min-h-11" onClick={() => void remove()} data-testid="claim-delete-confirm">
                  {t('actions.delete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
      </section>

      <DecisionSummary claim={claim} locale={locale} />

      <Tabs value={tab} onValueChange={(next) => navigationGuard.requestLeave(() => setTab(next as typeof tab))}>
        <div className="overflow-x-auto">
          <TabsList className="h-auto! w-max">
            {[{ value: 'overview', label: t('tabs.overview') }, ...extra.map(({ value, label }) => ({ value, label })), { value: 'history', label: t('tabs.history') }].map((item) => (
              <TabsTrigger key={item.value} value={item.value} className="min-h-9 px-3" data-testid={`claim-tab-${item.value}`}>
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="overview" className="pt-3">
          <DetailsForm key={claim.updatedAt ?? claim._id} claim={claim} canEdit={rights.canEdit} moneyVisible={moneyVisible} onSaved={apply} />
        </TabsContent>
        {extra.map((item) => (
          <TabsContent key={item.value} value={item.value} className="pt-3">
            {item.content}
          </TabsContent>
        ))}
        <TabsContent value="history" className="pt-3">
          <History claim={claim} canEdit={rights.canEdit} onSaved={apply} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BackLink({ label }: { label: string }) {
  return (
    <Link href="/claims" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-4" aria-hidden />
      {label}
    </Link>
  );
}

function StatusControl({ claim, onDone }: { claim: ClaimItem; onDone: (item: ClaimItem) => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ClaimStatus>(claim.status);
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    const result = await moveClaim(claim._id, { status, note: note.trim() || null });
    setPending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('status.moved'));
    setOpen(false);
    setNote('');
    onDone(result.data.item);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11" data-testid="claim-status-open">
          {t('status.change')}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('status.change')}</DialogTitle>
          <DialogDescription>{t('status.decisionHint')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <select className={nativeSelectClass} value={status} onChange={(event) => setStatus(event.target.value as ClaimStatus)} aria-label={t('columns.status')} data-testid="claim-status-select">
            {MOVABLE.map((value) => (
              <option key={value} value={value}>
                {t(`statuses.${value}`)}
              </option>
            ))}
          </select>
          <div className="space-y-1.5">
            <Label htmlFor="claim-status-note">{t('status.note')}</Label>
            <Textarea id="claim-status-note" rows={3} maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" className="min-h-11" disabled={pending || status === claim.status} onClick={() => void submit()} data-testid="claim-status-save">
            {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DecisionDialog({ claim, onDone }: { claim: ClaimItem; onDone: (item: ClaimItem) => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ClaimDecision>(claim.decision?.kind ?? 'approved');
  const [repair, setRepair] = useState(formatCentsInput(claim.repairAmount ?? null, locale));
  // Garage report 18 Dec 2026 (G11): an "Approved" decision starts with the repair amount as the approved amount,
  // and follows the repair amount until the user types an approved amount of their own.
  const prefillApproved = !claim.decision;
  const [approved, setApprovedState] = useState(
    formatCentsInput(claim.decision?.approvedAmount ?? (prefillApproved && (claim.decision?.kind ?? 'approved') === 'approved' ? (claim.repairAmount ?? null) : null), locale)
  );
  const [approvedTouched, setApprovedTouched] = useState(Boolean(claim.decision?.approvedAmount != null));
  const setApproved = (value: string) => {
    setApprovedTouched(true);
    setApprovedState(value);
  };
  const changeRepair = (value: string) => {
    setRepair(value);
    if (!approvedTouched && kind === 'approved') setApprovedState(value);
  };
  const changeKind = (value: ClaimDecision) => {
    setKind(value);
    if (value === 'approved' && !approvedTouched && !approved.trim()) setApprovedState(repair);
  };
  const [deductible, setDeductible] = useState(formatCentsInput(claim.decision?.deductibleAmount ?? null, locale));
  const [reason, setReason] = useState(claim.decision?.reason ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const locked = ['invoiced', 'settled', 'closed'].includes(claim.status);

  // Garage browser re-test 19 Dec 2026 (G11): the dialog stays mounted with the page, so each opening starts again
  // from the claim as it is now (a repair amount saved in the details form after the page loaded is used).
  const openWith = (next: boolean) => {
    if (next) {
      const repairText = formatCentsInput(claim.repairAmount ?? null, locale);
      const startKind = claim.decision?.kind ?? 'approved';
      setKind(startKind);
      setRepair(repairText);
      setApprovedState(formatCentsInput(claim.decision?.approvedAmount ?? (!claim.decision && startKind === 'approved' ? (claim.repairAmount ?? null) : null), locale));
      setApprovedTouched(claim.decision?.approvedAmount != null);
      setDeductible(formatCentsInput(claim.decision?.deductibleAmount ?? null, locale));
      setReason(claim.decision?.reason ?? '');
      setErrors({});
    }
    setOpen(next);
  };

  const cents = (text: string) => parseEuroInputToCents(text);
  const preview = claimAllocation({ decision: kind, repairAmount: cents(repair) ?? null, approvedAmount: cents(approved) ?? null, deductibleAmount: cents(deductible) ?? null });

  async function submit() {
    const parsed = { repairAmount: cents(repair), approvedAmount: cents(approved), deductibleAmount: cents(deductible) };
    const invalid = Object.fromEntries(Object.entries(parsed).filter(([, value]) => value === undefined).map(([key]) => [key, t('validation.approvedAmountRequired')]));
    if (Object.keys(invalid).length > 0) {
      setErrors(invalid);
      return;
    }
    setPending(true);
    const result = await decideClaim(claim._id, {
      kind,
      repairAmount: parsed.repairAmount ?? null,
      ...(kind === 'refused' ? {} : { approvedAmount: parsed.approvedAmount ?? null, deductibleAmount: parsed.deductibleAmount ?? null }),
      reason: reason.trim() || null,
    });
    setPending(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('decision.recorded'));
    setOpen(false);
    onDone(result.data.item);
  }

  const money = (id: string, label: string, value: string, onChange: (value: string) => void, field: string, disabled = false) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="decimal" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      {errors[field] ? <p className="text-xs text-destructive">{errors[field]}</p> : null}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={openWith}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="min-h-11" disabled={locked} data-testid="claim-decision-open">
          {t('decision.record')}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('decision.title')}</DialogTitle>
          <DialogDescription>{t('vatHint')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="claim-decision-kind">{t('decision.kind')}</Label>
            <select id="claim-decision-kind" className={nativeSelectClass} value={kind} onChange={(event) => changeKind(event.target.value as ClaimDecision)} data-testid="claim-decision-kind">
              {CLAIM_DECISION_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {t(`decision.kinds.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {money('claim-decision-repair', t('fields.repairAmount'), repair, changeRepair, 'repairAmount')}
            {money('claim-decision-approved', t('decision.approvedAmount'), approved, setApproved, 'approvedAmount', kind === 'refused')}
            {money('claim-decision-deductible', t('decision.deductibleAmount'), deductible, setDeductible, 'deductibleAmount', kind === 'refused')}
          </div>
          {kind === 'approved' && !approvedTouched && approved.trim() ? (
            <p className="text-xs text-muted-foreground" data-testid="claim-decision-approved-prefilled">{t('decision.approvedPrefillHint')}</p>
          ) : null}
          {kind !== 'refused' && preview.insurerAmount === 0 && cents(repair) ? (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100" data-testid="claim-decision-zero-insurer">
              {t('decision.zeroInsurerWarning')}
            </p>
          ) : null}
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-3 text-sm" data-testid="claim-decision-preview">
            <dt className="text-muted-foreground">{t('decision.insurerAmount')}</dt>
            <dd className="text-right font-semibold tabular-nums">{formatCents(locale, preview.insurerAmount)}</dd>
            <dt className="text-muted-foreground">{t('decision.customerAmount')}</dt>
            <dd className="text-right font-semibold tabular-nums">{formatCents(locale, preview.customerAmount)}</dd>
          </dl>
          <div className="space-y-1.5">
            <Label htmlFor="claim-decision-reason">{t('decision.reason')}</Label>
            <Textarea id="claim-decision-reason" rows={3} maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} />
            {errors.reason ? <p className="text-xs text-destructive">{errors.reason}</p> : null}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" className="min-h-11" disabled={pending} onClick={() => void submit()} data-testid="claim-decision-save">
            {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('decision.record')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DecisionSummary({ claim, locale }: { claim: ClaimItem; locale: TranslationLocale }) {
  const t = claimText(locale);
  if (!('decision' in claim)) {
    return claim.decisionKind ? (
      <p className="rounded-lg border p-3 text-sm">
        <span className="font-medium">{t('decision.title')}:</span> {t(`decision.kinds.${claim.decisionKind}`)} — <span className="text-muted-foreground">{t('decision.hiddenMoney')}</span>
      </p>
    ) : null;
  }
  const decision = claim.decision;
  return (
    <section className="rounded-xl border p-3" aria-labelledby="claim-decision-title" data-testid="claim-decision">
      <h2 id="claim-decision-title" className="mb-2 text-sm font-semibold">
        {t('decision.title')}
      </h2>
      {decision ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-5">
          {[
            [t('decision.kind'), t(`decision.kinds.${decision.kind}`)],
            [t('fields.repairAmount'), claim.repairAmount != null ? formatCents(locale, claim.repairAmount) : '—'],
            [t('decision.approvedAmount'), decision.approvedAmount != null ? formatCents(locale, decision.approvedAmount) : '—'],
            [t('decision.insurerAmount'), formatCents(locale, decision.insurerAmount)],
            [t('decision.customerAmount'), formatCents(locale, decision.customerAmount)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums">{value}</dd>
            </div>
          ))}
          {decision.reason ? <p className="col-span-full text-muted-foreground">{decision.reason}</p> : null}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t('decision.none')}</p>
      )}
    </section>
  );
}

type FormState = {
  type: ClaimType;
  insurerId: string;
  policyNumber: string;
  claimReference: string;
  accidentDate: string;
  accidentPlace: string;
  circumstances: string;
  tpName: string;
  tpPlate: string;
  tpInsurer: string;
  tpPolicy: string;
  expertId: string;
  expertReference: string;
  expertiseAt: string;
  repairAmount: string;
  vatTreatment: ClaimVatTreatment;
};

function DetailsForm({ claim, canEdit, moneyVisible, onSaved }: { claim: ClaimItem; canEdit: boolean; moneyVisible: boolean; onSaved: (item: ClaimItem) => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const initial: FormState = {
    type: claim.type,
    insurerId: claim.insurer?._id ?? '',
    policyNumber: claim.policyNumber ?? '',
    claimReference: claim.claimReference ?? '',
    accidentDate: dayInput(claim.accidentDate),
    accidentPlace: claim.accidentPlace ?? '',
    circumstances: claim.circumstances ?? '',
    tpName: claim.thirdParty?.name ?? '',
    tpPlate: claim.thirdParty?.plate ?? '',
    tpInsurer: claim.thirdParty?.insurer ?? '',
    tpPolicy: claim.thirdParty?.policyNumber ?? '',
    expertId: claim.expert?._id ?? '',
    expertReference: claim.expertReference ?? '',
    expertiseAt: dayInput(claim.expertiseAt),
    repairAmount: formatCentsInput(claim.repairAmount ?? null, locale),
    vatTreatment: claim.vatTreatment,
  };
  const [form, setForm] = useState<FormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = (key: keyof FormState) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));

  async function save() {
    const repairAmount = parseEuroInputToCents(form.repairAmount);
    if (repairAmount === undefined) {
      setErrors({ repairAmount: t('validation.approvedAmountRequired') });
      return;
    }
    const body: ClaimInput = {
      type: form.type,
      insurerId: form.insurerId || null,
      policyNumber: form.policyNumber || null,
      claimReference: form.claimReference || null,
      accidentDate: form.accidentDate || null,
      accidentPlace: form.accidentPlace || null,
      circumstances: form.circumstances || null,
      thirdParty: form.tpName || form.tpPlate || form.tpInsurer || form.tpPolicy ? { name: form.tpName || null, plate: form.tpPlate || null, insurer: form.tpInsurer || null, policyNumber: form.tpPolicy || null } : null,
      expertId: form.expertId || null,
      expertReference: form.expertReference || null,
      expertiseAt: form.expertiseAt || null,
      vatTreatment: form.vatTreatment,
      ...(moneyVisible ? { repairAmount } : {}),
    };
    setPending(true);
    const result = await updateClaim(claim._id, body);
    setPending(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(apiMessageText(locale, result.message));
      return;
    }
    setErrors({});
    toast.success(t('actions.saved'));
    onSaved(result.data.item);
  }

  const text = (key: keyof FormState, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`claim-${key}`}>{label}</Label>
      <Input id={`claim-${key}`} value={form[key]} disabled={!canEdit} onChange={(event) => set(key)(event.target.value)} {...props} />
      {errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null}
    </div>
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      data-testid="claim-details"
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="claim-type-edit">{t('fields.type')}</Label>
          <select id="claim-type-edit" className={nativeSelectClass} value={form.type} disabled={!canEdit} onChange={(event) => set('type')(event.target.value)}>
            {CLAIM_TYPES.map((value) => (
              <option key={value} value={value}>
                {t(`types.${value}`)}
              </option>
            ))}
          </select>
        </div>
        {text('accidentDate', t('fields.accidentDate'), { type: 'date' })}
        {text('accidentPlace', t('fields.accidentPlace'), { maxLength: 200 })}
        <div className="space-y-1.5">
          <Label htmlFor="claim-insurerId">{t('fields.insurer')}</Label>
          <ContactSelect id="claim-insurerId" role="insurer" value={form.insurerId} onChange={set('insurerId')} current={claim.insurer} noneLabel={t('fields.none')} />
        </div>
        {text('policyNumber', t('fields.policyNumber'), { maxLength: 80 })}
        {text('claimReference', t('fields.claimReference'), { maxLength: 80 })}
        <div className="space-y-1.5">
          <Label htmlFor="claim-expertId">{t('fields.expert')}</Label>
          <ContactSelect id="claim-expertId" role="automotive_expert" value={form.expertId} onChange={set('expertId')} current={claim.expert} noneLabel={t('fields.none')} />
        </div>
        {text('expertReference', t('fields.expertReference'), { maxLength: 80 })}
        {text('expertiseAt', t('fields.expertiseAt'), { type: 'date' })}
        {moneyVisible ? text('repairAmount', t('fields.repairAmount'), { inputMode: 'decimal' }) : null}
        <div className="space-y-1.5">
          <Label htmlFor="claim-vat">{t('fields.vatTreatment')}</Label>
          <select id="claim-vat" className={nativeSelectClass} value={form.vatTreatment} disabled={!canEdit} onChange={(event) => set('vatTreatment')(event.target.value)}>
            {CLAIM_VAT_TREATMENTS.map((value) => (
              <option key={value} value={value}>
                {t(`vatTreatments.${value}`)}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{t('vatHint')}</p>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="claim-circumstances-edit">{t('fields.circumstances')}</Label>
        <Textarea id="claim-circumstances-edit" rows={4} maxLength={4000} value={form.circumstances} disabled={!canEdit} onChange={(event) => set('circumstances')(event.target.value)} />
      </div>
      <fieldset className="space-y-2 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">{t('fields.thirdParty')}</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {text('tpName', t('fields.thirdPartyName'), { maxLength: 120 })}
          {text('tpPlate', t('fields.thirdPartyPlate'), { maxLength: 20 })}
          {text('tpInsurer', t('fields.thirdPartyInsurer'), { maxLength: 120 })}
          {text('tpPolicy', t('fields.thirdPartyPolicy'), { maxLength: 80 })}
        </div>
      </fieldset>
      {canEdit ? (
        <Button type="submit" className="min-h-11" disabled={!dirty || pending} data-testid="claim-details-save">
          {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {t('actions.save')}
        </Button>
      ) : null}
    </form>
  );
}

function History({ claim, canEdit, onSaved }: { claim: ClaimItem; canEdit: boolean; onSaved: (item: ClaimItem) => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);

  async function add() {
    if (!note.trim()) return;
    setPending(true);
    const result = await addClaimNote(claim._id, note.trim());
    setPending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setNote('');
    toast.success(t('notes.added'));
    onSaved(result.data.item);
  }

  const docKind = (value: string | null) => (value ? t(`documents.kinds.${value}`) : '—');
  const label = (value: string | null) => (value ? (CLAIM_STATUSES as readonly string[]).includes(value) ? t(`statuses.${value}`) : value : '—');
  const FIELD_KEYS: Record<string, string> = { insurerId: 'insurer', expertId: 'expert', projectId: 'repairOrder', thirdParty: 'thirdParty' };
  const fieldLabel = (key: string) => {
    const name = FIELD_KEYS[key] ?? key;
    const text = t(`fields.${name}`);
    return text.endsWith(`fields.${name}`) ? key : text;
  };

  return (
    <div className="space-y-4" data-testid="claim-history">
      {canEdit ? (
        <div className="space-y-2">
          <Label htmlFor="claim-note">{t('notes.add')}</Label>
          <Textarea id="claim-note" rows={2} maxLength={4000} placeholder={t('notes.placeholder')} value={note} onChange={(event) => setNote(event.target.value)} />
          <Button type="button" variant="outline" className="min-h-11" disabled={pending || !note.trim()} onClick={() => void add()} data-testid="claim-note-add">
            {t('notes.add')}
          </Button>
        </div>
      ) : null}
      {claim.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('history.empty')}</p>
      ) : (
        <ol className="space-y-3 border-l pl-4">
          {claim.history.map((entry) => (
            <li key={entry._id} className="relative">
              <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-primary" aria-hidden />
              <p className="text-sm font-medium">
                {entry.kind === 'document' && entry.data?.kindChanged ? t(entry.from === entry.to ? 'history.kinds.documentKindConfirmed' : 'history.kinds.documentKind') : t(`history.kinds.${entry.kind}`)}
                {entry.kind === 'status' || entry.kind === 'decision' || (entry.kind === 'invoice' && entry.to) ? (
                  <span className="font-normal">
                    {' '}
                    {label(entry.from)} → {label(entry.to)}
                    {entry.data?.automatic ? ` ${t('history.automatic')}` : ''}
                  </span>
                ) : null}
                {/* Garage report 18 Dec 2026 (RG9): one line per payment, with its amount; the fields changed. */}
                {entry.kind === 'payment' && typeof entry.data?.amount === 'number' ? (
                  <span className="font-normal" data-testid="claim-history-payment">
                    {' '}
                    {entry.data.action === 'updated' && typeof entry.data.previousAmount === 'number'
                      ? t('history.paymentChanged', { from: formatCents(locale, entry.data.previousAmount as number), to: formatCents(locale, entry.data.amount as number) })
                      : t('history.paymentLine', { amount: formatCents(locale, entry.data.amount as number), action: t(`history.paymentActions.${String(entry.data.action ?? 'recorded')}`) })}
                  </span>
                ) : null}
                {entry.kind === 'updated' && Array.isArray(entry.data?.fields) && (entry.data.fields as string[]).length > 0 ? (
                  <span className="block text-xs font-normal text-muted-foreground" data-testid="claim-history-fields">
                    {t('history.changedFields', { fields: (entry.data.fields as string[]).map(fieldLabel).join(', ') })}
                  </span>
                ) : null}
                {entry.kind === 'document' && entry.data?.kindChanged ? (
                  <span className="font-normal">
                    {' '}
                    {entry.from === entry.to ? docKind(entry.to) : `${docKind(entry.from)} → ${docKind(entry.to)}`}
                  </span>
                ) : null}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatDateTime(entry.at, locale)}
                {entry.by ? ` · ${entry.by.name}` : ''}
              </p>
              {entry.note ? <p className="mt-1 text-sm whitespace-pre-wrap">{entry.kind === 'invoice' ? formatInvoiceDisplayNumber(locale, entry.note) : entry.note}</p> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
