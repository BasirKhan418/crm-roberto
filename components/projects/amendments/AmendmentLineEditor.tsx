'use client';

import { useRef, useState } from 'react';

import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { CheckIcon, Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';

import { AmendmentQuantities } from '@/components/projects/amendments/AmendmentQuantities';
import { SignedCents, useAmendmentUiText } from '@/components/projects/amendments/amendment-shared';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UnitInput } from '@/components/ui/unit-input';
import { Label } from '@/components/ui/label';
import { apiMessageText } from '@/hooks/business-query';
import { patchAmendment, type AmendmentLineView, type AmendmentView, type ContractPreview } from '@/hooks/useProjectAmendments';
import type { AmendmentLineAction } from '@/lib/construction/constants';
import { editedLineQuantities, emptyLine, linesFromView, toLineBodies, type EditorLine } from '@/lib/construction/ui-amendments';
import type { ProgressSummaryRow } from '@/lib/construction/ui-progress';
import { translate } from '@/lib/i18n/messages';
import { formatQuantityWithUnit, normalizedPriceText } from '@/lib/materials/ui-format';
import { cn } from '@/lib/utils';
import { updateAmendmentSchema } from '@/validators/amendment.schema';

const SAVE_DELAY_MS = 700;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * M07/F2: line editor of a reported / draft amendment (projectFinancials:view): add a new item (description,
 * unit, quantity, unit price excl. VAT, VAT), remove a quantity from an active work item (a select showing each item's
 * contract and invoiced quantities) or change its quantity (±). Every valid change is saved with a debounced PATCH
 * (?include=contractPreview); the totals, the line totals and the contract impact shown come from the SERVER's answer
 * (`onServer`). Remove / modify lines are priced by the server at the item's own price (M07-D9).
 */
export function AmendmentLineEditor({
  projectId,
  amendment,
  workItems,
  onServer,
  onStateChange,
}: {
  projectId: string;
  amendment: AmendmentView;
  workItems: ProgressSummaryRow[];
  onServer: (item: AmendmentView, contractPreview: ContractPreview | undefined) => void;
  onStateChange: (state: SaveState) => void;
}) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  const [lines, setLines] = useState<EditorLine[]>(() => linesFromView(amendment.lines, locale));
  const [serverLines, setServerLines] = useState<AmendmentLineView[]>(amendment.lines);
  const [state, setState] = useState<SaveState>('idle');
  const [lineError, setLineError] = useState<{ index: number; field: string; message: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequence = useRef(0);

  const actionLabel: Record<AmendmentLineAction, string> = { add: t('actionAdd'), remove: t('actionRemove'), modify_quantity: t('actionModify') };
  const active = workItems.filter((item) => item.kind === 'item' && item.status !== 'removed');
  const itemLabel = (item: ProgressSummaryRow) =>
    t('workItemOption', {
      number: item.number ?? '',
      description: item.description,
      contract: formatQuantityWithUnit(locale, item.contractQuantity, item.unit),
      invoiced: formatQuantityWithUnit(locale, item.invoicedQuantity, item.unit),
    });

  function report(next: SaveState) {
    setState(next);
    onStateChange(next);
  }

  async function save(next: EditorLine[], run: number): Promise<boolean> {
    const bodies = toLineBodies(next);
    if (!bodies.ok) return false;
    const body = { lines: bodies.lines };
    const parsed = updateAmendmentSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setLineError({ index: Number(issue?.path[1] ?? 0), field: String(issue?.path[2] ?? ''), message: apiMessageText(locale, issue?.message) });
      report('error');
      return false;
    }
    const result = await patchAmendment(projectId, amendment._id, body);
    if (run !== sequence.current) return true; // a newer edit is on its way
    if (!result.ok) {
      const first = result.errors?.[0];
      const field = first?.field ?? '';
      const match = /^lines\.(\d+)\.(\w+)/.exec(field);
      setLineError({ index: match ? Number(match[1]) : -1, field: match ? match[2] : '', message: apiMessageText(locale, first?.message ?? result.message) });
      report('error');
      return false;
    }
    setLineError(null);
    setServerLines(result.data.item.lines);
    onServer(result.data.item, result.data.contractPreview);
    report('saved');
    return true;
  }

  // Client spec 21 Dec 2026 §1.1 (G1): lines are autosaved; leaving before the save went through asks first,
  // and « Enregistrer et quitter » saves at once.
  useUnsavedChangesGuard({
    isDirty: state === 'saving' || state === 'error',
    onSave: () => {
      if (timer.current) clearTimeout(timer.current);
      sequence.current += 1;
      return save(lines, sequence.current);
    },
  });

  function update(next: EditorLine[]) {
    setLines(next);
    if (timer.current) clearTimeout(timer.current);
    sequence.current += 1;
    const run = sequence.current;
    const bodies = toLineBodies(next);
    if (!bodies.ok) {
      setLineError({ index: bodies.index, field: bodies.field, message: translate(locale, bodies.messageKey) });
      report('error');
      return;
    }
    setLineError(null);
    report('saving');
    timer.current = setTimeout(() => void save(next, run), SAVE_DELAY_MS);
  }

  const patch = (index: number, values: Partial<EditorLine>) => update(lines.map((line, position) => (position === index ? { ...line, ...values } : line)));
  const inSync = state === 'saved' || state === 'idle';

  return (
    <section className="space-y-3" aria-labelledby="amendment-lines-title" data-testid="amendment-line-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="amendment-lines-title" className="text-base font-semibold">
          {t('lines')}
        </h2>
        <SaveIndicator state={state} />
      </div>
      {lines.length === 0 ? <p className="text-sm text-muted-foreground">{t('noLines')}</p> : null}
      <ol className="space-y-3">
        {lines.map((line, index) => {
          const id = `amendment-line-${index}`;
          const errorFor = (field: string) => (lineError && lineError.index === index && lineError.field === field ? lineError.message : null);
          const generalError = lineError && lineError.index === index && !['workItemId', 'description', 'quantityDelta', 'unitPriceExclTax', 'vatRate'].includes(lineError.field) ? lineError.message : null;
          const serverLine = inSync ? serverLines[index] : undefined;
          const selected = active.find((item) => item._id === line.workItemId) ?? workItems.find((item) => item._id === line.workItemId);
          const quantities = editedLineQuantities(lines, index, selected);
          return (
            <li key={line.key} className="space-y-3 rounded-lg border p-3" data-testid={`amendment-line-${index}`}>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  {/* Client report 16 Dec 2026: the line is titled by its real type (« Ligne 1 · Nouveau poste »). */}
                  <h3 className="text-sm font-semibold" data-testid={`${id}-title`}>
                    {t('lineNumber', { index: index + 1 })} · {actionLabel[line.action]}
                  </h3>
                  <Label htmlFor={`${id}-action`} className="text-xs text-muted-foreground">
                    {t('lineAction')}
                  </Label>
                  <select
                    id={`${id}-action`}
                    className="h-11 w-full rounded-md border bg-background px-2 text-sm"
                    value={line.action}
                    onChange={(event) => patch(index, { ...emptyLine(event.target.value as AmendmentLineAction), key: line.key })}
                    data-testid={`${id}-action`}
                  >
                    <option value="add">{t('actionAdd')}</option>
                    <option value="remove">{t('actionRemove')}</option>
                    <option value="modify_quantity">{t('actionModify')}</option>
                  </select>
                </div>
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => update(lines.filter((_, position) => position !== index))} aria-label={t('removeLine', { index: index + 1 })} data-testid={`${id}-remove`}>
                  <Trash2Icon className="size-4" aria-hidden />
                  <span className="sr-only">{t('removeLine', { index: index + 1 })}</span>
                </Button>
              </div>

              {line.action === 'add' ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field id={`${id}-description`} label={t('lineDescription')} error={errorFor('description')} className="sm:col-span-2">
                    <Input id={`${id}-description`} className="min-h-11" maxLength={4000} value={line.description} onChange={(event) => patch(index, { description: event.target.value })} aria-invalid={Boolean(errorFor('description'))} data-testid={`${id}-description`} />
                  </Field>
                  <Field id={`${id}-unit`} label={t('unit')} error={null}>
                    <UnitInput id={`${id}-unit`} className="min-h-11" locale={locale} maxLength={20} value={line.unit} onChange={(unit) => patch(index, { unit })} testId={`${id}-unit`} />
                  </Field>
                  <Field id={`${id}-quantity`} label={t('quantityAdd')} error={errorFor('quantityDelta')}>
                    <Input id={`${id}-quantity`} className="min-h-11" inputMode="decimal" autoComplete="off" value={line.quantityText} onChange={(event) => patch(index, { quantityText: event.target.value })} aria-invalid={Boolean(errorFor('quantityDelta'))} data-testid={`${id}-quantity`} />
                  </Field>
                  <Field id={`${id}-price`} label={t('unitPrice')} error={errorFor('unitPriceExclTax')}>
                    <Input id={`${id}-price`} className="min-h-11" inputMode="decimal" autoComplete="off" value={line.priceText} onChange={(event) => patch(index, { priceText: event.target.value })} onBlur={(event) => patch(index, { priceText: normalizedPriceText(event.target.value, locale) })} aria-invalid={Boolean(errorFor('unitPriceExclTax'))} data-testid={`${id}-price`} />
                  </Field>
                  <Field id={`${id}-vat`} label={t('vatRate')} error={errorFor('vatRate')}>
                    <Input id={`${id}-vat`} className="min-h-11" inputMode="decimal" autoComplete="off" value={line.vatText} onChange={(event) => patch(index, { vatText: event.target.value })} aria-invalid={Boolean(errorFor('vatRate'))} data-testid={`${id}-vat`} />
                  </Field>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                  <Field id={`${id}-workitem`} label={t('workItem')} error={errorFor('workItemId')}>
                    <select
                      id={`${id}-workitem`}
                      className="h-11 w-full rounded-md border bg-background px-2 text-sm"
                      value={line.workItemId}
                      onChange={(event) => patch(index, { workItemId: event.target.value })}
                      aria-invalid={Boolean(errorFor('workItemId'))}
                      data-testid={`${id}-workitem`}
                    >
                      <option value="">{t('chooseWorkItem')}</option>
                      {active.map((item) => (
                        <option key={item._id} value={item._id}>
                          {itemLabel(item)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field id={`${id}-quantity`} label={line.action === 'remove' ? t('quantityRemove') : t('quantityModify')} error={errorFor('quantityDelta')}>
                    <Input id={`${id}-quantity`} className="min-h-11" inputMode="decimal" autoComplete="off" value={line.quantityText} onChange={(event) => patch(index, { quantityText: event.target.value })} aria-invalid={Boolean(errorFor('quantityDelta'))} data-testid={`${id}-quantity`} />
                  </Field>
                  {selected ? <p className="text-xs text-muted-foreground sm:col-span-2">{itemLabel(selected)} · {t('itemPriced')}</p> : null}
                  {quantities ? <AmendmentQuantities quantities={quantities} unit={selected?.unit ?? null} locale={locale} className="rounded-md bg-muted/50 p-3 sm:col-span-2" testId={`${id}-quantities`} /> : null}
                </div>
              )}

              {generalError ? (
                <p className="text-sm text-destructive" role="alert">
                  {generalError}
                </p>
              ) : null}
              {serverLine?.totalExclTax !== undefined ? (
                <p className="flex justify-between text-sm" data-testid={`${id}-total`}>
                  <span className="text-muted-foreground">{t('lineTotal')}</span>
                  <SignedCents cents={serverLine.totalExclTax} locale={locale} className="font-medium" />
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
      {lineError && (lineError.index < 0 || lineError.index >= lines.length) ? (
        <p className="text-sm text-destructive" role="alert" data-testid="amendment-lines-error">
          {lineError.message}
        </p>
      ) : null}
      <Button type="button" variant="outline" className="min-h-11" onClick={() => update([...lines, emptyLine('add')])} data-testid="amendment-line-add">
        <PlusIcon className="size-4" aria-hidden />
        {t('addLine')}
      </Button>
    </section>
  );
}

function Field({ id, label, error, className, children }: { id: string; label: string; error: string | null; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  if (state === 'idle') return null;
  return (
    <span role="status" className={cn('flex items-center gap-1 text-sm', state === 'error' ? 'text-destructive' : 'text-muted-foreground')} data-testid="amendment-save-state" data-state={state}>
      {state === 'saving' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
      {state === 'saved' ? <CheckIcon className="size-4" aria-hidden /> : null}
      {state === 'saving' ? t('saving') : state === 'saved' ? t('saved') : t('notSaved')}
    </span>
  );
}
