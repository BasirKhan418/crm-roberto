'use client';

/**
 * M04/F4: project "Work items" tab. Ordered list with indented sections, unit, contract quantity, status and work
 * instructions (editable with projects:edit). Money columns are rendered ONLY when the API sent the keys
 * (projectFinancials:view, M04/B6); without them no price, amount or "€" appears.
 * Test report C4: on a project created by hand, work items and sections can be added here (POST
 * /api/projects/[id]/work-items), so the Progress and Billing tabs have a contract to work from.
 */
import { useMemo, useState } from 'react';

import { normalizedPriceText } from '@/lib/materials/ui-format';
import { ClipboardListIcon, PencilIcon, PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { UnitInput } from '@/components/ui/unit-input';
import { Label } from '@/components/ui/label';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { useWorkItems } from '@/hooks/useWorkItems';
import { parseEurosToCents, parsePositiveQuantityText, parseVatRateText } from '@/lib/construction/billing-ui';
import { unitText } from '@/lib/units/display';
import { translate } from '@/lib/i18n/messages';
import type { WorkItemView } from '@/lib/projects/serialize-work-item';
import { formatLineQuantity } from '@/lib/quote-calculations';
import { WORK_ITEM_INSTRUCTIONS_MAX, WORK_ITEM_STATUSES, type WorkItemStatus } from '@/lib/work-items/constants';

/**
 * `canAdd` (test report C4): the project was created by hand (no source quote), is still open and the user may edit
 * it, so work items can be added here. `canSetPrices`: projectFinancials:view + projects:manage, as for PATCH.
 */
type Props = { projectId: string; canEdit: boolean; canAdd?: boolean; canSetPrices?: boolean };

type AddDraft = { kind: 'item' | 'section'; description: string; unit: string; quantity: string; unitPrice: string; vatRate: string };
const EMPTY_ADD_DRAFT: AddDraft = { kind: 'item', description: '', unit: '', quantity: '1', unitPrice: '', vatRate: '17' };

export function WorkItemsTab({ projectId, canEdit, canAdd = false, canSetPrices = false }: Props) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `workItems.ui.${key}`, vars);
  const { items, isLoading, error, mutate } = useWorkItems(projectId);
  const isMobile = useIsMobile();
  const [editing, setEditing] = useState<WorkItemView | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState<AddDraft>(EMPTY_ADD_DRAFT);
  const [addErrors, setAddErrors] = useState<Partial<Record<'description' | 'quantity' | 'unitPrice' | 'vatRate', string>>>({});
  const priceLocale = locale === 'fr' ? 'fr-FR' : 'en-GB';

  // Money is shown only if the API sent it (never "0 €" for a stripped payload).
  const showMoney = useMemo(() => (items ?? []).some((item) => item.contractAmountExcludingTax !== undefined), [items]);
  const contractTotal = useMemo(
    () => (showMoney ? (items ?? []).reduce((sum, item) => sum + (item.kind === 'item' ? item.contractAmountExcludingTax ?? 0 : 0), 0) : 0),
    [items, showMoney]
  );

  async function patch(item: WorkItemView, body: { status?: WorkItemStatus; instructions?: string | null }) {
    setSaving(true);
    const result = await sendBusinessRequest(`/api/work-items/${item._id}`, 'PATCH', body);
    setSaving(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    toast.success(t('saved'));
    await mutate();
    return true;
  }

  async function submitAdd() {
    const errors: typeof addErrors = {};
    const isItem = addDraft.kind === 'item';
    if (addDraft.description.trim() === '') errors.description = translate(locale, 'workItems.validation.descriptionRequired');
    const quantity = isItem ? parsePositiveQuantityText(addDraft.quantity) : null;
    if (isItem && (quantity === null || quantity === undefined)) errors.quantity = t('quantityInvalid');
    const unitPrice = isItem && canSetPrices ? parseEurosToCents(addDraft.unitPrice) : null;
    if (isItem && canSetPrices && (unitPrice === undefined || (unitPrice !== null && unitPrice < 0))) errors.unitPrice = t('priceInvalid');
    const vatRate = isItem && canSetPrices ? parseVatRateText(addDraft.vatRate) : null;
    if (isItem && canSetPrices && vatRate === undefined) errors.vatRate = translate(locale, 'workItems.validation.vatInvalid');
    setAddErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const body: Record<string, unknown> = { kind: addDraft.kind, description: addDraft.description.trim() };
    if (isItem) {
      body.unit = addDraft.unit.trim() === '' ? null : addDraft.unit.trim();
      body.contractQuantity = quantity;
      if (canSetPrices) {
        body.unitPriceExcludingTax = unitPrice ?? 0;
        body.vatRate = vatRate ?? 0;
      }
    }
    setSaving(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/work-items`, 'POST', body);
    setSaving(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('added'));
    setAddDraft(EMPTY_ADD_DRAFT);
    setAddErrors({});
    setAdding(false);
    await mutate();
  }

  const addButton = canAdd ? (
    <Button type="button" className="min-h-11" onClick={() => setAdding(true)} data-testid="work-items-add">
      <PlusIcon className="size-4" aria-hidden />
      {t('add')}
    </Button>
  ) : null;

  const fieldError = (key: keyof typeof addErrors) =>
    addErrors[key] ? (
      <p className="text-xs text-destructive" role="alert" data-testid={`work-item-add-error-${key}`}>
        {addErrors[key]}
      </p>
    ) : null;

  const addPanel = canAdd ? (
    <ResponsivePanel
      open={adding}
      onOpenChange={(open) => setAdding(open)}
      title={t('addTitle')}
      description={t('addHint')}
      testId="work-item-add-panel"
    >
      <form
        className="space-y-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submitAdd();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="work-item-add-kind">{t('kind')}</Label>
          <select
            id="work-item-add-kind"
            data-testid="work-item-add-kind"
            className="h-11 w-full rounded-md border bg-background px-2 text-sm"
            value={addDraft.kind}
            onChange={(event) => setAddDraft((draft) => ({ ...draft, kind: event.target.value as AddDraft['kind'] }))}
          >
            <option value="item">{t('kinds.item')}</option>
            <option value="section">{t('kinds.section')}</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="work-item-add-description">{t('description')}</Label>
          <Input
            id="work-item-add-description"
            data-testid="work-item-add-description"
            className="min-h-11"
            maxLength={4000}
            value={addDraft.description}
            aria-invalid={addErrors.description ? true : undefined}
            onChange={(event) => setAddDraft((draft) => ({ ...draft, description: event.target.value }))}
          />
          {fieldError('description')}
        </div>
        {addDraft.kind === 'item' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="work-item-add-quantity">{t('quantityLabel')}</Label>
                <Input
                  id="work-item-add-quantity"
                  data-testid="work-item-add-quantity"
                  className="min-h-11"
                  inputMode="decimal"
                  value={addDraft.quantity}
                  aria-invalid={addErrors.quantity ? true : undefined}
                  onChange={(event) => setAddDraft((draft) => ({ ...draft, quantity: event.target.value }))}
                />
                {fieldError('quantity')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="work-item-add-unit">{t('unit')}</Label>
                <UnitInput
                  id="work-item-add-unit"
                  testId="work-item-add-unit"
                  className="min-h-11"
                  locale={locale}
                  maxLength={20}
                  placeholder={t('unitPlaceholder')}
                  value={addDraft.unit}
                  onChange={(unit) => setAddDraft((draft) => ({ ...draft, unit }))}
                />
              </div>
            </div>
            {canSetPrices ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="work-item-add-price">{t('unitPriceLabel')}</Label>
                  <Input
                    id="work-item-add-price"
                    data-testid="work-item-add-price"
                    className="min-h-11"
                    inputMode="decimal"
                    value={addDraft.unitPrice}
                    aria-invalid={addErrors.unitPrice ? true : undefined}
                    onChange={(event) => setAddDraft((draft) => ({ ...draft, unitPrice: event.target.value }))}
                    onBlur={(event) => setAddDraft((draft) => ({ ...draft, unitPrice: normalizedPriceText(event.target.value, locale) }))}
                  />
                  {fieldError('unitPrice')}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="work-item-add-vat">{t('vatRate')}</Label>
                  <Input
                    id="work-item-add-vat"
                    data-testid="work-item-add-vat"
                    className="min-h-11"
                    inputMode="decimal"
                    value={addDraft.vatRate}
                    aria-invalid={addErrors.vatRate ? true : undefined}
                    onChange={(event) => setAddDraft((draft) => ({ ...draft, vatRate: event.target.value }))}
                  />
                  {fieldError('vatRate')}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setAdding(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" className="min-h-11" disabled={saving} data-testid="work-item-add-submit">
            {t('addSubmit')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  ) : null;

  if (isLoading && !items) {
    return (
      <div className="space-y-2" data-testid="work-items-loading">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (error) return <ErrorMessage message={t('loadFailed')} />;
  if (!items || items.length === 0) {
    if (!canAdd) return <EmptyState message={t('empty')} />;
    return (
      <section className="space-y-3" data-testid="work-items-tab">
        <EmptyState message={t('emptyManual')} />
        <div className="flex justify-center">{addButton}</div>
        {addPanel}
      </section>
    );
  }

  const statusControl = (item: WorkItemView) =>
    canEdit && item.kind === 'item' ? (
      <select
        aria-label={t('statusOf', { name: item.number ? `${item.number} ${item.description}` : item.description })}
        className="h-9 w-full rounded-md border bg-background px-2 text-sm sm:w-auto"
        value={item.status}
        disabled={saving}
        data-testid={`work-item-status-${item._id}`}
        onChange={(event) => void patch(item, { status: event.target.value as WorkItemStatus })}
      >
        {WORK_ITEM_STATUSES.map((status) => (
          <option key={status} value={status}>
            {t(`statuses.${status}`)}
          </option>
        ))}
      </select>
    ) : item.kind === 'item' ? (
      <Badge variant="outline">{t(`statuses.${item.status}`)}</Badge>
    ) : null;

  const instructionsControl = (item: WorkItemView) => (
    <div className="flex min-w-0 items-start gap-1">
      <p className={`min-w-0 flex-1 whitespace-pre-wrap text-sm ${item.instructions ? '' : 'text-muted-foreground'}`} data-testid={`work-item-instructions-${item._id}`}>
        {item.instructions || t('noInstructions')}
      </p>
      {canEdit ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9 shrink-0"
          aria-label={t('editInstructions', { name: item.number ? `${item.number} ${item.description}` : item.description })}
          data-testid={`work-item-edit-${item._id}`}
          onClick={() => {
            setDraft(item.instructions ?? '');
            setEditing(item);
          }}
        >
          <PencilIcon className="size-4" aria-hidden />
        </Button>
      ) : null}
    </div>
  );

  const indent = (item: WorkItemView) => ({ paddingLeft: `${Math.min(6, item.level) * 12}px` });

  return (
    <section className="space-y-3" data-testid="work-items-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 font-heading text-base font-semibold">
          <ClipboardListIcon className="size-4 text-muted-foreground" aria-hidden />
          {t('title')}
        </h2>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>{t('count', { count: items.filter((item) => item.kind === 'item').length })}</span>
          {showMoney ? (
            <span data-testid="work-items-total">
              {t('total')}: <PriceDisplay cents={contractTotal} locale={priceLocale} className="font-semibold text-foreground" />
            </span>
          ) : null}
          {addButton}
        </div>
      </div>

      {isMobile ? (
        <ul className="space-y-2" data-testid="work-items-cards">
          {items.map((item) =>
            item.kind === 'item' ? (
              <li key={item._id} className="space-y-2 rounded-xl border bg-card p-3" data-testid={`work-item-${item._id}`} data-kind={item.kind}>
                <p className="font-medium break-words">
                  {item.number ? <span className="mr-2 font-mono text-muted-foreground">{item.number}</span> : null}
                  {item.description}
                </p>
                <p className="text-sm text-muted-foreground">
                  {formatLineQuantity(item.contractQuantity, locale)} {unitText(item.unit) || '—'}
                  {showMoney && item.unitPriceExcludingTax !== undefined ? (
                    <>
                      {' × '}
                      <PriceDisplay cents={item.unitPriceExcludingTax} locale={priceLocale} />
                      {' = '}
                      <PriceDisplay cents={item.contractAmountExcludingTax ?? 0} locale={priceLocale} className="font-semibold text-foreground" />
                    </>
                  ) : null}
                </p>
                {statusControl(item)}
                {instructionsControl(item)}
              </li>
            ) : (
              <li key={item._id} className={`px-1 pt-2 ${item.kind === 'section' ? 'font-semibold' : 'text-sm italic text-muted-foreground'}`} style={indent(item)} data-testid={`work-item-${item._id}`} data-kind={item.kind}>
                {item.number ? <span className="mr-2 font-mono">{item.number}</span> : null}
                {item.description}
              </li>
            )
          )}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table data-testid="work-items-table">
            <TableHeader>
              <TableRow>
                <TableHead className="w-20">{t('number')}</TableHead>
                <TableHead>{t('description')}</TableHead>
                <TableHead>{t('unit')}</TableHead>
                <TableHead className="text-right">{t('quantity')}</TableHead>
                {showMoney ? <TableHead className="text-right">{t('unitPrice')}</TableHead> : null}
                {showMoney ? <TableHead className="text-right">{t('amount')}</TableHead> : null}
                <TableHead>{t('status')}</TableHead>
                <TableHead className="min-w-56">{t('instructions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) =>
                item.kind === 'item' ? (
                  <TableRow key={item._id} data-testid={`work-item-${item._id}`} data-kind={item.kind}>
                    <TableCell className="font-mono text-xs">{item.number ?? ''}</TableCell>
                    <TableCell className="max-w-md whitespace-normal break-words" style={indent(item)}>{item.description}</TableCell>
                    <TableCell>{unitText(item.unit) || '—'}</TableCell>
                    <TableCell className="text-right">{formatLineQuantity(item.contractQuantity, locale)}</TableCell>
                    {showMoney ? (
                      <TableCell className="text-right">{item.unitPriceExcludingTax !== undefined ? <PriceDisplay cents={item.unitPriceExcludingTax} locale={priceLocale} /> : null}</TableCell>
                    ) : null}
                    {showMoney ? (
                      <TableCell className="text-right font-semibold">{item.contractAmountExcludingTax !== undefined ? <PriceDisplay cents={item.contractAmountExcludingTax} locale={priceLocale} /> : null}</TableCell>
                    ) : null}
                    <TableCell>{statusControl(item)}</TableCell>
                    <TableCell className="whitespace-normal">{instructionsControl(item)}</TableCell>
                  </TableRow>
                ) : (
                  <TableRow key={item._id} data-testid={`work-item-${item._id}`} data-kind={item.kind} className={item.kind === 'section' ? 'bg-secondary/30' : ''}>
                    <TableCell className={`font-mono text-xs ${item.kind === 'section' ? 'font-semibold' : ''}`}>{item.number ?? ''}</TableCell>
                    <TableCell colSpan={showMoney ? 7 : 5} className={`whitespace-normal break-words ${item.kind === 'section' ? 'font-semibold' : 'italic text-muted-foreground'}`} style={indent(item)}>
                      {item.description}
                    </TableCell>
                  </TableRow>
                )
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <ResponsivePanel
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
        title={t('instructionsTitle')}
        description={editing ? `${editing.number ? `${editing.number} · ` : ''}${editing.description}` : undefined}
        testId="work-item-panel"
      >
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!editing) return;
            if (await patch(editing, { instructions: draft.trim() === '' ? null : draft })) setEditing(null);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="work-item-instructions-input">{t('instructions')}</Label>
            <textarea
              id="work-item-instructions-input"
              data-testid="work-item-instructions-input"
              className="min-h-32 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              maxLength={WORK_ITEM_INSTRUCTIONS_MAX}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t('instructionsHint')}</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={saving} data-testid="work-item-save">
              {t('save')}
            </Button>
          </div>
        </form>
      </ResponsivePanel>
      {addPanel}
    </section>
  );
}
