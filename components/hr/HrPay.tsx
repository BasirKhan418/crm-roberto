'use client';

import { useRef, useState, type ReactNode } from 'react';

import { CameraIcon, PencilIcon, PlusIcon } from 'lucide-react';

import { fileMimeType, putWithProgress } from '@/components/documents/DocumentUploadPanel';
import { DeleteButton } from '@/components/hr/DeleteButton';
import { HrFormPanel, type FormValues, type HrField } from '@/components/hr/HrFormPanel';
import { dueTone, Empty, Facts, Figure, formatDay, formatDays, formatEuros, hrCount, hrText, Pill, Section, type Locale, type Tone } from '@/components/hr/shared';
import { parseCostRateInput } from '@/components/settings/UserCostRateCell';
import { Button } from '@/components/ui/button';
import { sendBusinessRequest, type BusinessRequestResult } from '@/hooks/business-query';
import { useClaimCategories } from '@/hooks/useHr';
import { businessToday } from '@/lib/calendar/view';
import { EXPENSE_VAT_RATES } from '@/lib/expenses/constants';
import { ADEM_MEASURES, currentSalary, dueState, MARITAL_STATUSES, PAY_KINDS, PAY_PERIODS, PERMIT_LEAD_DAYS, TAX_CLASSES } from '@/lib/hr/constants';
import type { ClaimView, EmployeeAdmin, LeaveBalance, PayView } from '@/lib/hr/types';

const ActionButton = ({ label, icon, onClick, testId }: { label: string; icon: ReactNode; onClick: () => void; testId: string }) => (
  <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onClick} data-testid={testId}>
    {icon}
    {label}
  </Button>
);
const plus = <PlusIcon className="size-4" aria-hidden />;
const pencil = <PencilIcon className="size-4" aria-hidden />;
/** Cents → what one types (« 3250.50 »). */
const amountText = (cents: number | undefined) => (cents === undefined ? '' : (cents / 100).toFixed(2));

export function LeaveSection({ leave, locale, onEdit, action }: { leave: LeaveBalance; locale: Locale; onEdit?: () => void; action?: ReactNode }) {
  const t = hrText(locale);
  const days = (value: number) => hrCount(locale, 'leave.count', value);
  return (
    <Section
      title={t('leave.title', { year: leave.year })}
      hint={`${t('leave.hint')}${leave.isDefault && onEdit ? ` ${t('leave.isDefault')}` : ''}`}
      action={
        <div className="flex flex-wrap gap-2">
          {action}
          {onEdit ? <ActionButton label={t('leave.edit')} icon={pencil} onClick={onEdit} testId="hr-leave-edit" /> : null}
        </div>
      }
      testId="hr-leave"
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        <Figure label={t('leave.left')} value={days(leave.left)} tone={leave.left < 0 ? 'red' : undefined} testId="hr-leave-left" />
        <Figure label={t('leave.right')} value={leave.carryOver ? `${formatDays(locale, leave.days)} + ${days(leave.carryOver)}` : days(leave.days)} />
        <Figure label={t('leave.taken')} value={days(leave.taken)} />
        <Figure label={t('leave.pending')} value={days(leave.pending)} tone={leave.pending ? 'amber' : undefined} testId="hr-leave-pending" />
        <Figure label={t('leave.leftAfter')} value={days(leave.left - leave.pending)} tone={leave.left - leave.pending < 0 ? 'red' : undefined} testId="hr-leave-left-after" />
      </div>
    </Section>
  );
}

/** Cost of an hour on the projects: also for someone without a user account, whose hours come from the clock-ins. */
export function CostRateSection({ url, rate, canEdit, locale, onChanged }: { url: string; rate: number | null; canEdit: boolean; locale: Locale; onChanged: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const [editing, setEditing] = useState(false);
  return (
    <Section title={t('pay.costRate')} hint={t('pay.costRateHint')} action={canEdit ? <ActionButton label={t('actions.edit')} icon={pencil} onClick={() => setEditing(true)} testId="hr-cost-rate-edit" /> : null} testId="hr-cost-rate">
      {rate === null ? <Empty>{t('pay.costRateNone')}</Empty> : <p className="text-lg font-semibold tabular-nums">{`${formatEuros(locale, Math.round(rate * 100))} ${t('payPeriods.hour')}`}</p>}
      {editing ? (
        <HrFormPanel
          open
          onOpenChange={setEditing}
          title={t('pay.costRate')}
          description={t('pay.costRateHint')}
          fields={[{ name: 'hourlyCostRate', label: t('pay.costRateAmount'), type: 'number', wide: true }]}
          initial={{ hourlyCostRate: rate === null ? '' : String(rate) }}
          submit={(values) => {
            const typed = parseCostRateInput(String(values.hourlyCostRate));
            // Not a number: sent as typed, so the server refuses it instead of clearing the cost.
            return sendBusinessRequest(url, 'PUT', { hourlyCostRate: Number.isNaN(typed) ? String(values.hourlyCostRate) : typed });
          }}
          onSaved={onChanged}
          locale={locale}
          testId="hr-cost-rate-form"
        />
      ) : null}
    </Section>
  );
}

// ── salary, bonuses, benefits ────────────────────────────────────────────────

export function PaySection({ base, pay, can, self = false, locale, onChanged }: { base: string; pay: PayView[]; can: { create: boolean; edit: boolean; delete: boolean }; self?: boolean; locale: Locale; onChanged: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const [editing, setEditing] = useState<PayView | 'new' | null>(null);
  const row = editing === 'new' ? null : editing;
  const current = currentSalary(pay, businessToday());
  const priced = (item: PayView) => `${formatEuros(locale, item.amountCents)} ${t(`payPeriods.${item.period}`)}`;
  const fields: HrField[] = [
    { name: 'kind', label: t('pay.kind'), type: 'select', options: PAY_KINDS.map((value) => ({ value, label: t(`payKinds.${value}`) })) },
    { name: 'label', label: t('pay.label'), maxLength: 160, placeholder: t('pay.labelPlaceholder'), required: true, when: (values) => values.kind !== 'salary' },
    { name: 'amount', label: t('pay.amount'), type: 'number', required: true },
    { name: 'period', label: t('pay.period'), type: 'select', options: PAY_PERIODS.map((value) => ({ value, label: t(`payPeriods.${value}`) })) },
    { name: 'startsOn', label: t('pay.startsOn'), type: 'date', required: true },
    { name: 'endsOn', label: t('pay.endsOn'), type: 'date', when: (values) => values.kind !== 'salary' && values.period !== 'once' },
    { name: 'notes', label: t('pay.notes'), type: 'textarea', maxLength: 1000 },
  ];
  return (
    <Section title={t('pay.title')} hint={self ? undefined : t('pay.hint')} action={can.create ? <ActionButton label={t('pay.new')} icon={plus} onClick={() => setEditing('new')} testId="hr-pay-add" /> : null} testId="hr-pay">
      <div className="rounded-xl border px-3 py-2" data-testid="hr-pay-current">
        <p className="text-xs text-muted-foreground">{t('pay.current')}</p>
        <p className="text-lg font-semibold">{current ? priced(current) : t('pay.none')}</p>
        {current ? <p className="text-xs text-muted-foreground">{t('pay.since', { date: formatDay(locale, current.startsOn, 'long') })}</p> : null}
      </div>
      {pay.length === 0 ? null : (
        <ul className="divide-y rounded-xl border">
          {pay.map((item) => (
            <li key={item._id} className="flex items-start gap-1 px-3 py-2 text-sm" data-testid={`hr-pay-${item._id}`}>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{priced(item)}</span>
                  <Pill tone={item._id === current?._id ? 'green' : 'neutral'}>{item._id === current?._id ? t('pay.now') : t(`payKinds.${item.kind}`)}</Pill>
                </div>
                <p className="text-xs text-muted-foreground">{[item.label, item.endsOn ? t('pay.range', { from: formatDay(locale, item.startsOn), to: formatDay(locale, item.endsOn) }) : formatDay(locale, item.startsOn), item.notes].filter(Boolean).join(' · ')}</p>
              </div>
              {can.edit ? (
                <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={`${t('actions.edit')} ${priced(item)}`} onClick={() => setEditing(item)}>
                  {pencil}
                </Button>
              ) : null}
              {can.delete ? <DeleteButton url={`${base}/pay/${item._id}`} label={`${t('actions.delete')} ${priced(item)}`} locale={locale} onDeleted={onChanged} /> : null}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <HrFormPanel
          open
          onOpenChange={(next) => (next ? undefined : setEditing(null))}
          title={row ? t('pay.title') : t('pay.new')}
          description={t('pay.hint')}
          fields={fields}
          initial={{ kind: row?.kind ?? 'salary', label: row?.label ?? '', amount: amountText(row?.amountCents), period: row?.period ?? 'month', startsOn: row?.startsOn ?? '', endsOn: row?.endsOn ?? '', notes: row?.notes ?? '' }}
          derive={(name, value, values) => (name === 'kind' && value === 'bonus' && !row ? { period: 'once' } : name === 'kind' && value === 'salary' && values.period === 'once' ? { period: 'month' } : ({} as FormValues))}
          submit={(values) => {
            const body = { label: null, endsOn: null, ...values };
            return row ? sendBusinessRequest(`${base}/pay/${row._id}`, 'PUT', body) : sendBusinessRequest(`${base}/pay`, 'POST', body);
          }}
          onSaved={onChanged}
          locale={locale}
          testId="hr-pay-form"
        />
      ) : null}
    </Section>
  );
}

// ── tax, ADEM, work permit ───────────────────────────────────────────────────

export function AdminSection({ base, admin, canEdit, locale, onChanged }: { base: string; admin: EmployeeAdmin; canEdit: boolean; locale: Locale; onChanged: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const [editing, setEditing] = useState(false);
  const permit = dueState(admin.permitExpiresOn, PERMIT_LEAD_DAYS, businessToday());
  const choices = (group: string, values: readonly string[]) => [{ value: '', label: t('admin.notSet') }, ...values.map((value) => ({ value, label: t(`${group}.${value}`) }))];
  const items = [
    { label: t('admin.taxClass'), value: admin.taxClass ? t(`taxClasses.${admin.taxClass}`) : null },
    { label: t('admin.taxCardNumber'), value: admin.taxCardNumber },
    { label: t('admin.taxRate'), value: admin.taxRate === null ? null : formatDays(locale, admin.taxRate) },
    { label: t('admin.maritalStatus'), value: admin.maritalStatus ? t(`maritalStatuses.${admin.maritalStatus}`) : null },
    { label: t('admin.dependentChildren'), value: admin.dependentChildren === null ? null : String(admin.dependentChildren) },
    { label: t('admin.iban'), value: admin.iban ? <span className="break-all">{admin.iban.replace(/(.{4})/g, '$1 ').trim()}</span> : null },
    { label: t('admin.ademRegistered'), value: admin.ademRegistered ? t('actions.yes') : null },
    { label: t('admin.ademMeasure'), value: admin.ademMeasure ? t(`ademMeasures.${admin.ademMeasure}`) : null },
    { label: t('admin.ademReference'), value: admin.ademReference },
    { label: t('admin.ademUntil'), value: admin.ademUntil ? formatDay(locale, admin.ademUntil, 'long') : null },
    { label: t('admin.permitType'), value: admin.permitType },
    { label: t('admin.permitNumber'), value: admin.permitNumber },
    { label: t('admin.permitExpiresOn'), value: admin.permitExpiresOn ? <Pill tone={dueTone(permit)}>{formatDay(locale, admin.permitExpiresOn)}</Pill> : null },
  ];
  return (
    <Section title={t('admin.title')} action={canEdit ? <ActionButton label={t('actions.edit')} icon={pencil} onClick={() => setEditing(true)} testId="hr-admin-edit" /> : null} testId="hr-admin">
      <Facts items={items} empty={t('admin.empty')} />
      {editing ? (
        <HrFormPanel
          open
          onOpenChange={setEditing}
          title={t('admin.title')}
          fields={[
            { name: 'taxClass', label: t('admin.taxClass'), type: 'select', options: choices('taxClasses', TAX_CLASSES), group: t('admin.tax') },
            { name: 'taxRate', label: t('admin.taxRate'), type: 'number' },
            { name: 'taxCardNumber', label: t('admin.taxCardNumber'), maxLength: 60 },
            { name: 'maritalStatus', label: t('admin.maritalStatus'), type: 'select', options: choices('maritalStatuses', MARITAL_STATUSES) },
            { name: 'dependentChildren', label: t('admin.dependentChildren'), type: 'number' },
            { name: 'iban', label: t('admin.iban'), maxLength: 42 },
            { name: 'ademRegistered', label: t('admin.ademRegistered'), type: 'checkbox', group: t('admin.adem') },
            { name: 'ademMeasure', label: t('admin.ademMeasure'), type: 'select', options: choices('ademMeasures', ADEM_MEASURES), wide: true },
            { name: 'ademReference', label: t('admin.ademReference'), maxLength: 80 },
            { name: 'ademUntil', label: t('admin.ademUntil'), type: 'date' },
            { name: 'permitType', label: t('admin.permitType'), maxLength: 120, group: t('admin.permit') },
            { name: 'permitNumber', label: t('admin.permitNumber'), maxLength: 80 },
            { name: 'permitExpiresOn', label: t('admin.permitExpiresOn'), type: 'date' },
          ]}
          initial={{ taxClass: admin.taxClass ?? '', taxRate: admin.taxRate === null ? '' : String(admin.taxRate), taxCardNumber: admin.taxCardNumber ?? '', maritalStatus: admin.maritalStatus ?? '', dependentChildren: admin.dependentChildren === null ? '' : String(admin.dependentChildren), iban: admin.iban ?? '', ademRegistered: admin.ademRegistered, ademMeasure: admin.ademMeasure ?? '', ademReference: admin.ademReference ?? '', ademUntil: admin.ademUntil ?? '', permitType: admin.permitType ?? '', permitNumber: admin.permitNumber ?? '', permitExpiresOn: admin.permitExpiresOn ?? '' }}
          submit={(values) => sendBusinessRequest(`${base}/admin`, 'PUT', { ...values, taxRate: String(values.taxRate).replace(',', '.') })}
          onSaved={onChanged}
          locale={locale}
          testId="hr-admin-form"
        />
      ) : null}
    </Section>
  );
}

// ── expense claims ───────────────────────────────────────────────────────────

const CLAIM_TONES: Record<string, Tone> = { submitted: 'amber', approved: 'blue', reimbursed: 'green', closed: 'neutral' };

/** `onNew`: the employee's own page. For HR, `links` opens the expense where it is checked and paid. */
export function ClaimsSection({ claims, locale, onNew, links = false }: { claims: ClaimView[]; locale: Locale; onNew?: () => void; links?: boolean }) {
  const t = hrText(locale);
  return (
    <Section title={onNew ? t('claims.own') : t('claims.title')} hint={links ? t('claims.hint') : undefined} action={onNew ? <ActionButton label={t('claims.new')} icon={plus} onClick={onNew} testId="hr-claim-add" /> : null} testId="hr-claims">
      {claims.length === 0 ? (
        <Empty>{t('claims.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {claims.map((claim) => {
            const content = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium break-words">{claim.description}</span>
                  <span className="block text-xs text-muted-foreground">{[claim.date ? formatDay(locale, claim.date) : null, claim.category?.[locale]].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="font-semibold whitespace-nowrap tabular-nums">{formatEuros(locale, claim.amountCents)}</span>
                <Pill tone={CLAIM_TONES[claim.status]}>{t(`claimStatuses.${claim.status}`)}</Pill>
              </>
            );
            const rowClass = 'flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm';
            return <li key={claim._id}>{links ? <a href={`/expenses/${claim._id}`} className={`${rowClass} hover:bg-muted/40`}>{content}</a> : <div className={rowClass}>{content}</div>}</li>;
          })}
        </ul>
      )}
    </Section>
  );
}

export function ClaimForm({ locale, onOpenChange, onSaved }: { locale: Locale; onOpenChange: (open: boolean) => void; onSaved: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const categories = useClaimCategories();
  const inputRef = useRef<HTMLInputElement>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const refused = (message: string): BusinessRequestResult<unknown> => ({ ok: false, status: 400, message });

  async function submit(values: FormValues): Promise<BusinessRequestResult<unknown>> {
    if (!receipt) return refused('hr.validation.receipt');
    const mimeType = fileMimeType(receipt);
    const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/hr/me/expenses/upload-url', 'POST', { fileName: receipt.name, mimeType, size: receipt.size });
    if (!signed.ok) return signed;
    if (!(await putWithProgress(signed.data.item.uploadUrl, receipt, mimeType, () => undefined))) return refused('hr.documents.uploadFailed');
    return sendBusinessRequest('/api/hr/me/expenses', 'POST', { ...values, receipt: { storageKey: signed.data.item.storageKey, fileName: receipt.name, mimeType } });
  }
  return (
    <HrFormPanel
      open
      onOpenChange={onOpenChange}
      title={t('claims.new')}
      fields={[
        { name: 'date', label: t('claims.date'), type: 'date', required: true },
        { name: 'amount', label: t('claims.amount'), type: 'number', required: true },
        { name: 'vatRate', label: t('claims.vatRate'), type: 'select', options: [...EXPENSE_VAT_RATES].reverse().map((rate) => ({ value: String(rate), label: `${rate} %` })) },
        { name: 'categoryId', label: t('claims.category'), type: 'select', required: true, options: [{ value: '', label: '—' }, ...categories.map((row) => ({ value: row._id, label: row[locale] }))] },
        { name: 'description', label: t('claims.description'), required: true, maxLength: 500, wide: true },
        { name: 'projectId', label: t('time.project'), type: 'project', placeholder: t('time.noProject'), wide: true },
      ]}
      initial={{ date: businessToday(), amount: '', vatRate: '17', categoryId: '', description: '', projectId: '' }}
      submit={submit}
      onSaved={onSaved}
      savedMessage={t('claims.sent')}
      submitLabel={t('claims.submit')}
      locale={locale}
      testId="hr-claim-form"
    >
      <div className="space-y-1.5">
        <p className="text-sm font-medium">{t('claims.receipt')} *</p>
        <input ref={inputRef} type="file" accept="image/*,application/pdf" className="sr-only" tabIndex={-1} aria-label={t('claims.receipt')} onChange={(event) => setReceipt(event.target.files?.[0] ?? null)} data-testid="hr-claim-receipt" />
        <Button type="button" variant="outline" className="min-h-11 w-full justify-start" onClick={() => inputRef.current?.click()}>
          <CameraIcon className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{receipt?.name ?? t('claims.choose')}</span>
        </Button>
      </div>
    </HrFormPanel>
  );
}
