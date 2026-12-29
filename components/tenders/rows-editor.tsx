'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangleIcon, ArrowDownIcon, ArrowUpIcon, CheckCircle2Icon, ChevronDownIcon, ChevronRightIcon, EyeIcon, EyeOffIcon, GripVerticalIcon, LocateIcon, MergeIcon, MoreHorizontalIcon, RotateCcwIcon, ScissorsIcon, Trash2Icon } from 'lucide-react';

import { DELETED_ROW_CLASS, lineDeletionText, LotDeletionButton, type LineDeletion } from '@/components/tenders/LineDeletion';
import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { Button } from '@/components/ui/button';
import { selectOnReach } from '@/components/ui/numeric-select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { HorizontalScrollArea } from '@/components/ui/horizontal-scroll-area';
import { Label } from '@/components/ui/label';
import { UNIT_DATALIST_ID } from '@/components/ui/unit-datalist';
import { translate } from '@/lib/i18n/messages';
import { formatCents } from '@/lib/construction/billing-ui';
import { lineMentionText } from '@/lib/quote-calculations';
import type { TenderRowKind } from '@/lib/tenders/constants';
import { groupNotes, paragraphCount, type NoteEntry, type NoteGroup } from '@/lib/tenders/note-groups';
import {
  autoNumbers,
  canMergeWithNext,
  formatCentsInput,
  formatDecimalInput,
  mergeWithNext,
  moveRow,
  moveRowTo,
  parseEuroInputToCents,
  parseQuantityInput,
  parseVatInput,
  removeRow,
  rowMention,
  isDeletedRow,
  rowTotalCents,
  setRowKind,
  splitPoint,
  splitRow,
  updateRow,
  type EditorRow,
} from '@/lib/tenders/review-editor';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';

/**
 * Row heights of the virtualised list (table layout / stacked cards below 640 px). v3 I15: one line of text per
 * row; a row with alerts (or hidden by the extraction) gets a second line for them.
 */
export const REVIEW_ROW_HEIGHT = 44;
export const REVIEW_ROW_NOTE_HEIGHT = 66;
/** Client report 28 Dec 2026: the line that stands for the paragraphs of an introduction. */
export const REVIEW_GROUP_HEIGHT = 40;

/**
 * Height of one row in the table layout: one line, plus one when it shows alerts, a hidden reason or (client report
 * 17 Dec 2026 R8) the « Option · hors total » badge of an article.
 */
export function reviewRowHeight(row: Pick<EditorRow, 'issues' | 'hidden'> & Partial<Pick<EditorRow, 'kind' | 'option'>>, missingQuantity: boolean): number {
  const option = row.kind === 'item' && Boolean(row.option) && !row.hidden;
  return row.issues.length > 0 || row.hidden || missingQuantity || option ? REVIEW_ROW_NOTE_HEIGHT : REVIEW_ROW_HEIGHT;
}

/** Height of one card on a phone: a title or a text has no figures under it, and only a line with a remark needs its room. */
export function reviewCardHeight(row: Pick<EditorRow, 'issues' | 'hidden'> & Partial<Pick<EditorRow, 'kind' | 'option'>>, missingQuantity: boolean): number {
  const remark = reviewRowHeight(row, missingQuantity) === REVIEW_ROW_NOTE_HEIGHT;
  return (row.kind === 'item' ? 172 : 112) + (remark ? 30 : 0);
}

const GRID_COLUMNS = 'grid-cols-[24px_32px_60px_minmax(0,1fr)_104px_72px_92px_56px_96px_36px]';
const OVERSCAN = 8;
const EDITABLE_KINDS: TenderRowKind[] = ['item', 'section', 'note'];

/**
 * Number input typed the French or English way. While the user types, the draft text is kept (so "12," stays as
 * typed); every valid value is committed at once. An undo while focused shows the restored value.
 */
function NumberCell({
  value,
  locale,
  format,
  parse,
  onCommit,
  ...props
}: {
  value: number | null;
  locale: Locale;
  format: (value: number | null, locale: Locale) => string;
  parse: (text: string) => number | null | undefined;
  onCommit: (value: number | null) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState<{ text: string; base: number | null } | null>(null);
  const text = draft && draft.base === value ? draft.text : format(value, locale);
  const invalid = draft !== null && draft.base === value && parse(draft.text) === undefined;
  return (
    <input
      {...props}
      inputMode="decimal"
      {...selectOnReach(props)}
      autoComplete="off"
      value={text}
      aria-invalid={invalid || props['aria-invalid'] === true}
      onChange={(event) => {
        const next = event.target.value;
        const parsed = parse(next);
        if (parsed !== undefined && parsed !== value) {
          setDraft({ text: next, base: parsed });
          onCommit(parsed);
        } else {
          setDraft({ text: next, base: value });
        }
      }}
      onBlur={(event) => {
        setDraft(null);
        props.onBlur?.(event);
      }}
    />
  );
}

const inputClass =
  'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60 aria-invalid:border-destructive';

type RowProps = {
  row: EditorRow;
  index: number;
  top: number;
  height: number;
  compact: boolean;
  editable: boolean;
  draggable: boolean;
  locale: Locale;
  selected: boolean;
  invalid: boolean;
  missingQuantity: boolean;
  /** v3 I15: "1.1" shown when the row has no number of its own. */
  autoNumber: string | null;
  canMerge: boolean;
  isFirst: boolean;
  isLast: boolean;
  onEdit: (rowId: string, patch: Partial<EditorRow>, group: string) => void;
  onAction: (rowId: string, action: RowAction) => void;
  onSelect: (rowId: string) => void;
  onCaret: (rowId: string, caret: number) => void;
  /** Ticked for « Supprimer les lignes » / « Rétablir ». */
  checked: boolean;
  onToggle: (rowId: string, on: boolean) => void;
  /** Set on the titles of lots only (the memo keeps the other rows still). */
  deletion: LineDeletion | null;
  /** VAT of the offer, applied to the articles without a rate of their own. */
  defaultVat: string;
};

export type RowAction =
  | { type: 'kind'; kind: TenderRowKind }
  | { type: 'split' | 'merge' | 'up' | 'down' | 'hide' | 'restore' | 'remove' | 'reset' | 'locate' | 'verify' | 'unverify' | 'option' | 'unoption' };

const ReviewRow = memo(function ReviewRow(props: RowProps) {
  const { row, index, compact, editable, locale } = props;
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenders.review.ui.${key}`, vars);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.rowId, disabled: !props.draggable });
  const n = index + 1;
  const item = row.kind === 'item';
  const deleted = isDeletedRow(row);
  const disabled = !editable || row.hidden;
  const indent = Math.min(row.level, 6) * 12;
  const id = (field: string) => `review-${field}-${row.rowId}`;
  const total = rowTotalCents(row);
  // Client report 18 Dec 2026 B3: a « PM » / « Inclus » article shows that word instead of « 0,00 € », until a price
  // is typed on it.
  const mention = rowMention(row);
  const mentionText = mention ? lineMentionText(mention, locale) : null;
  const openUnitList = () => {
    const input = document.getElementById(id('unit')) as (HTMLInputElement & { showPicker?: () => void }) | null;
    if (!input) return;
    input.focus();
    input.select();
    try {
      input.showPicker?.();
    } catch {
      // Older browsers: the focused field still offers the list while typing.
    }
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!editable || !event.altKey) return;
    if (event.key === 'ArrowUp' && !props.isFirst) {
      event.preventDefault();
      props.onAction(row.rowId, { type: 'up' });
    } else if (event.key === 'ArrowDown' && !props.isLast) {
      event.preventDefault();
      props.onAction(row.rowId, { type: 'down' });
    }
  }

  const caption = (field: string, text: string) =>
    compact ? (
      <Label htmlFor={id(field)} className="text-xs font-medium text-muted-foreground">
        {text}
      </Label>
    ) : null;

  const numberInput = (
    <input
      id={id('number')}
      className={cn(inputClass, 'font-mono text-xs', row.kind === 'section' && 'font-semibold')}
      value={row.number ?? ''}
      placeholder={props.autoNumber ?? ''}
      maxLength={40}
      disabled={disabled}
      aria-label={t('numberOf', { n })}
      onChange={(event) => props.onEdit(row.rowId, { number: event.target.value || null }, `${row.rowId}:number`)}
      data-testid={`review-row-number-${row.rowId}`}
    />
  );
  const description = compact ? (
    <textarea
      id={id('description')}
      className={cn(inputClass, 'h-12 resize-none py-1 leading-tight', row.kind === 'section' && 'font-semibold', row.hidden && 'line-through')}
      value={row.description}
      maxLength={4000}
      disabled={disabled}
      aria-label={t('descriptionOf', { n })}
      aria-invalid={props.invalid}
      onChange={(event) => props.onEdit(row.rowId, { description: event.target.value }, `${row.rowId}:description`)}
      onSelect={(event) => props.onCaret(row.rowId, event.currentTarget.selectionStart)}
      data-testid={`review-row-desc-${row.rowId}`}
    />
  ) : (
    // v3 I15: one line of text per row; the full text shows on hover and while editing.
    <input
      id={id('description')}
      className={cn(inputClass, 'h-8', row.kind === 'section' && 'font-semibold', row.hidden && 'line-through')}
      value={row.description}
      title={row.description}
      maxLength={4000}
      disabled={disabled}
      aria-label={t('descriptionOf', { n })}
      aria-invalid={props.invalid}
      onChange={(event) => props.onEdit(row.rowId, { description: event.target.value }, `${row.rowId}:description`)}
      onSelect={(event) => props.onCaret(row.rowId, event.currentTarget.selectionStart ?? 0)}
      data-testid={`review-row-desc-${row.rowId}`}
    />
  );
  const unit = (
    <input
      id={id('unit')}
      className={inputClass}
      value={row.unit ?? ''}
      list={UNIT_DATALIST_ID}
      maxLength={20}
      disabled={disabled || !item}
      aria-label={t('unitOf', { n })}
      onChange={(event) => props.onEdit(row.rowId, { unit: event.target.value || null }, `${row.rowId}:unit`)}
      data-testid={`review-row-unit-${row.rowId}`}
    />
  );
  const quantity = item ? (
    <NumberCell
      id={id('qty')}
      className={cn(inputClass, 'text-right tabular-nums')}
      value={row.quantity}
      locale={locale}
      format={(value, current) => formatDecimalInput(value, current, 3)}
      parse={parseQuantityInput}
      disabled={disabled}
      aria-label={t('qtyOf', { n })}
      aria-invalid={props.missingQuantity || props.invalid}
      onCommit={(value) => props.onEdit(row.rowId, { quantity: value }, `${row.rowId}:quantity`)}
      data-testid={`review-row-qty-${row.rowId}`}
    />
  ) : null;
  const price = item ? (
    <NumberCell
      id={id('price')}
      className={cn(inputClass, 'text-right tabular-nums')}
      value={mention ? null : row.unitPriceExcludingTax}
      placeholder={mentionText ?? undefined}
      locale={locale}
      format={formatCentsInput}
      parse={parseEuroInputToCents}
      disabled={disabled}
      aria-label={t('priceOf', { n })}
      onCommit={(value) => props.onEdit(row.rowId, { unitPriceExcludingTax: value }, `${row.rowId}:price`)}
      data-testid={`review-row-price-${row.rowId}`}
    />
  ) : null;
  const vat = item ? (
    <NumberCell
      id={id('vat')}
      className={cn(inputClass, 'text-right tabular-nums')}
      value={row.vatRate}
      placeholder={props.defaultVat}
      locale={locale}
      format={(value, current) => formatDecimalInput(value, current, 2)}
      parse={parseVatInput}
      disabled={disabled}
      aria-label={t('vatOf', { n })}
      onCommit={(value) => props.onEdit(row.rowId, { vatRate: value }, `${row.rowId}:vat`)}
      data-testid={`review-row-vat-${row.rowId}`}
    />
  ) : null;

  const totalCell = item ? (
    <span
      className={cn('block truncate text-right text-sm font-semibold tabular-nums', total === null && !mentionText && 'font-normal text-muted-foreground')}
      data-testid={`review-row-total-${row.rowId}`}
      data-mention={mention ?? undefined}
    >
      {mentionText ?? (total === null ? '—' : formatCents(locale, total))}
    </span>
  ) : null;

  // Client report I9: an article without its quantity is never shown as « Vérifié ».
  const verified = Boolean(row.verified) && row.issues.length > 0 && !props.missingQuantity;
  const option = item && Boolean(row.option) && !row.hidden;
  const issues: ReactNode =
    row.issues.length > 0 || props.missingQuantity || row.hidden || option ? (
      <div className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap" data-testid={`review-row-issues-${row.rowId}`}>
        {row.hidden ? (
          <span className={cn('truncate rounded px-1.5 text-xs font-medium', deleted ? 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-100' : 'bg-muted text-foreground/80')}>
            {row.hiddenReason ? t(`hiddenReason_${row.hiddenReason}`) : t('hiddenBadge')}
          </span>
        ) : null}
        {deleted && editable ? (
          <button type="button" className="shrink-0 rounded border border-red-300 px-1.5 text-xs font-medium text-foreground hover:bg-background" onClick={() => props.onAction(row.rowId, { type: 'restore' })} data-testid={`review-row-restore-${row.rowId}`}>
            {lineDeletionText(locale, 'restore')}
          </button>
        ) : null}
        {option ? (
          <span className="inline-flex items-center gap-1 rounded bg-sky-100 px-1.5 text-xs font-medium text-sky-900 dark:bg-sky-900/60 dark:text-sky-100" title={t('optionHint')} data-testid={`review-row-option-${row.rowId}`}>
            {t('optionBadge')}
          </span>
        ) : null}
        {verified && !row.hidden ? (
          <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 text-xs font-medium text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100" data-testid={`review-row-verified-${row.rowId}`}>
            <CheckCircle2Icon className="size-3" aria-hidden />
            {t('verifiedBadge')}
          </span>
        ) : null}
        {props.missingQuantity && !row.hidden ? (
          <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 text-xs font-medium text-rose-900 dark:bg-rose-900/60 dark:text-rose-100">
            <AlertTriangleIcon className="size-3" aria-hidden />
            {t('missingQuantity')}
          </span>
        ) : null}
        {row.hidden
          ? null
          : row.issues
              .filter((code) => !(props.missingQuantity && code === 'qty_unparsed'))
              .map((code) => (
                <span
                  key={code}
                  className={cn(
                    'inline-flex min-w-0 items-center gap-1 rounded px-1.5 text-xs font-medium',
                    verified ? 'bg-muted text-foreground/80 line-through' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100'
                  )}
                >
                  <AlertTriangleIcon className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{code === 'unit_unknown' && row.unit ? t('unitHint', { unit: row.unit }) : translate(locale, `tenders.issues.${code}`)}</span>
                </span>
              ))}
        {!row.hidden && !verified && row.issues.includes('unit_unknown') && editable && item ? (
          <button type="button" className="shrink-0 rounded border border-amber-400 px-1.5 text-xs font-medium text-amber-900 hover:bg-amber-50 dark:text-amber-100" onClick={openUnitList} data-testid={`review-row-choose-unit-${row.rowId}`}>
            {t('chooseUnit')}
          </button>
        ) : null}
        {!row.hidden && row.issues.length > 0 && !props.missingQuantity && editable && !compact ? (
          <button
            type="button"
            className="shrink-0 rounded px-1.5 text-xs font-medium text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => props.onAction(row.rowId, { type: verified ? 'unverify' : 'verify' })}
            data-testid={`review-row-verify-${row.rowId}`}
          >
            {verified ? t('unmarkVerified') : t('markVerified')}
          </button>
        ) : null}
      </div>
    ) : null;

  const handle = props.draggable ? (
    <button
      type="button"
      className="flex size-8 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-muted active:cursor-grabbing"
      aria-label={t('dragOf', { n })}
      {...attributes}
      {...listeners}
    >
      <GripVerticalIcon className="size-4" aria-hidden />
    </button>
  ) : (
    <span className="size-8 shrink-0" aria-hidden />
  );

  const checkbox = editable && (!row.hidden || deleted) ? (
    <input
      type="checkbox"
      className="size-4 accent-primary"
      checked={props.checked}
      aria-label={lineDeletionText(locale, 'select', { n: row.number ?? n })}
      onChange={(event) => props.onToggle(row.rowId, event.target.checked)}
      onClick={(event) => event.stopPropagation()}
      data-testid={`review-row-select-${row.rowId}`}
    />
  ) : (
    <span className="size-4 shrink-0" aria-hidden />
  );
  const lotButton = row.kind === 'section' && editable && props.deletion && (!row.hidden || deleted) ? <LotDeletionButton deletion={props.deletion} row={row} /> : null;

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t('actionsOf', { n })} data-testid={`review-row-menu-${row.rowId}`}>
          <MoreHorizontalIcon className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => props.onAction(row.rowId, { type: 'locate' })} data-testid="review-action-locate">
          <LocateIcon aria-hidden />
          {t('viewInOriginal')}
        </DropdownMenuItem>
        {editable ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">{t('changeKind')}</DropdownMenuLabel>
            {EDITABLE_KINDS.map((kind) => (
              <DropdownMenuItem key={kind} disabled={row.kind === kind || row.hidden} onSelect={() => props.onAction(row.rowId, { type: 'kind', kind })} data-testid={`review-action-kind-${kind}`}>
                {translate(locale, `quoteStructure.kind.${kind}`)}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={row.hidden} onSelect={() => props.onAction(row.rowId, { type: 'split' })} data-testid="review-action-split">
              <ScissorsIcon aria-hidden />
              {t('split')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!props.canMerge} onSelect={() => props.onAction(row.rowId, { type: 'merge' })} data-testid="review-action-merge">
              <MergeIcon aria-hidden />
              {t('merge')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={props.isFirst} onSelect={() => props.onAction(row.rowId, { type: 'up' })} data-testid="review-action-up">
              <ArrowUpIcon aria-hidden />
              {t('moveUp')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={props.isLast} onSelect={() => props.onAction(row.rowId, { type: 'down' })} data-testid="review-action-down">
              <ArrowDownIcon aria-hidden />
              {t('moveDown')}
            </DropdownMenuItem>
            {item && !row.hidden ? (
              <DropdownMenuItem onSelect={() => props.onAction(row.rowId, { type: row.option ? 'unoption' : 'option' })} data-testid="review-action-option">
                {row.option ? t('unmarkOption') : t('markOption')}
              </DropdownMenuItem>
            ) : null}
            {row.issues.length > 0 && !row.hidden && !props.missingQuantity ? (
              <DropdownMenuItem onSelect={() => props.onAction(row.rowId, { type: verified ? 'unverify' : 'verify' })} data-testid="review-action-verify">
                <CheckCircle2Icon aria-hidden />
                {verified ? t('unmarkVerified') : t('markVerified')}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            {row.hidden ? (
              <DropdownMenuItem onSelect={() => props.onAction(row.rowId, { type: 'restore' })} data-testid="review-action-restore">
                <EyeIcon aria-hidden />
                {t('restore')}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => props.onAction(row.rowId, { type: 'hide' })} data-testid="review-action-hide">
                <EyeOffIcon aria-hidden />
                {t('hide')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => props.onAction(row.rowId, { type: 'reset' })} data-testid="review-action-reset">
              <RotateCcwIcon aria-hidden />
              {t('reset')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => props.onAction(row.rowId, { type: 'remove' })} data-testid="review-action-remove">
              <Trash2Icon aria-hidden />
              {t('remove')}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const style = {
    position: 'absolute' as const,
    left: 0,
    right: 0,
    top: props.top,
    height: props.height,
    transform: CSS.Translate.toString(transform),
    transition,
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      role="row"
      aria-rowindex={index + 2}
      aria-selected={props.selected}
      style={style}
      className={cn(
        'border-b bg-card px-1',
        props.selected && 'bg-sky-50 ring-1 ring-sky-300 ring-inset dark:bg-sky-950/40',
        row.hidden && !deleted && 'opacity-60',
        // Client report 24 Dec 2026 §3: struck red text on a light red background, everywhere in the line.
        deleted && `${DELETED_ROW_CLASS} no-underline [&_input]:text-red-700 [&_input]:line-through [&_input]:opacity-100 dark:[&_input]:text-red-300`,
        props.invalid && 'bg-rose-50 dark:bg-rose-950/30'
      )}
      onFocusCapture={() => props.onSelect(row.rowId)}
      onClick={() => props.onSelect(row.rowId)}
      onKeyDown={onKeyDown}
      data-testid={`review-row-${row.rowId}`}
      data-row-id={row.rowId}
      data-kind={row.kind}
      data-hidden={row.hidden ? 'true' : undefined}
    >
      {compact ? (
        <div role="gridcell" className="flex h-full flex-col gap-1.5 py-2">
          <div className="flex items-center gap-1.5">
            {checkbox}
            {handle}
            <div className="w-20">{numberInput}</div>
            <span className="flex-1 truncate text-xs text-muted-foreground">{translate(locale, `quoteStructure.kind.${row.kind}`)}</span>
            {lotButton}
            {menu}
          </div>
          <div style={{ paddingLeft: indent }}>{description}</div>
          {item ? (
            <div className="grid grid-cols-4 gap-1.5">
              <div className="space-y-0.5">
                {caption('unit', t('colUnit'))}
                {unit}
              </div>
              <div className="space-y-0.5">
                {caption('qty', t('colQty'))}
                {quantity}
              </div>
              <div className="space-y-0.5">
                {caption('price', t('colPrice'))}
                {price}
              </div>
              <div className="space-y-0.5">
                {caption('vat', t('colVat'))}
                {vat}
              </div>
            </div>
          ) : null}
          {issues}
        </div>
      ) : (
        <div className={cn('grid h-full items-start gap-1.5 py-1.5', GRID_COLUMNS)}>
          <div role="gridcell" className="flex h-8 items-center justify-center">{checkbox}</div>
          <div role="gridcell">{handle}</div>
          <div role="gridcell">{numberInput}</div>
          <div role="gridcell" className="min-w-0 space-y-1" style={{ paddingLeft: indent }}>
            {description}
            {issues}
          </div>
          {lotButton ? (
            <div role="gridcell" className="col-span-5 flex h-8 items-center justify-end">
              {lotButton}
            </div>
          ) : (
            <>
              <div role="gridcell">{item ? unit : null}</div>
              <div role="gridcell">{quantity}</div>
              <div role="gridcell">{price}</div>
              <div role="gridcell">{vat}</div>
              <div role="gridcell" className="pt-1.5">{totalCell}</div>
            </>
          )}
          <div role="gridcell">{menu}</div>
        </div>
      )}
    </div>
  );
});

/** The paragraphs of an introduction together: their number and first words; « Afficher » gives the lines back. */
function NoteGroupRow({ group, top, open, rowIndex, editable, deletion, locale, onToggle }: { group: NoteGroup<EditorRow>; top: number; open: boolean; rowIndex: number; editable: boolean; deletion: LineDeletion; locale: Locale; onToggle: (id: string) => void }) {
  const shown = group.rows.filter((row) => !row.hidden);
  const text = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.respond.${key}`, vars);
  const title = text(group.introductory ? 'introGroup' : 'textGroup', { count: paragraphCount(group) });
  return (
    <div role="row" aria-rowindex={rowIndex} className="absolute inset-x-0 border-b bg-muted/40 px-1" style={{ top, height: REVIEW_GROUP_HEIGHT }} data-testid={`review-note-group-${group.id}`}>
      <div role="gridcell" className="flex h-full items-center gap-2 px-1 text-sm">
        {editable ? (
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-primary"
            aria-label={lineDeletionText(locale, 'select', { n: title })}
            checked={shown.every((row) => deletion.selected.has(row.rowId))}
            onChange={(event) => shown.forEach((row) => deletion.toggle(row.rowId, event.target.checked))}
          />
        ) : null}
        <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 rounded py-1 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-expanded={open} onClick={() => onToggle(group.id)}>
          {open ? <ChevronDownIcon className="size-4 shrink-0" aria-hidden /> : <ChevronRightIcon className="size-4 shrink-0" aria-hidden />}
          <span className="shrink-0 font-semibold">{title}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{open ? '' : shown[0]?.description}</span>
          <span className="shrink-0 underline underline-offset-2">{text(open ? 'hideGroup' : 'showGroup')}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * M04/F2: virtualised editor of the tender lines (only the rows in view + 8 are rendered, so 2,000 lines scroll
 * smoothly). Every change produces a new full row list through `onChange` (the workspace keeps undo/redo and
 * autosaves). Keyboard: Alt+↑/↓ moves the focused line; drag & drop uses the grip (also keyboard-operable).
 */
export function RowsEditor({
  rows,
  editable,
  compact,
  locale,
  issuesOnly,
  selectedRowId,
  invalidRowIds,
  missingRowIds,
  sessionRowIds,
  onChange,
  onSelect,
  onReset,
  onLocate,
  newRowId,
  deletion,
  defaultVatRate,
}: {
  rows: EditorRow[];
  editable: boolean;
  compact: boolean;
  locale: Locale;
  issuesOnly: boolean;
  selectedRowId: string | null;
  invalidRowIds: ReadonlySet<string>;
  missingRowIds: ReadonlySet<string>;
  sessionRowIds: ReadonlySet<string>;
  onChange: (next: EditorRow[], group?: string | null) => void;
  onSelect: (rowId: string) => void;
  onReset: (rowId: string) => void;
  onLocate: (rowId: string) => void;
  newRowId: () => string;
  deletion: LineDeletion;
  /** VAT of the offer (shown in grey on the articles without their own rate). */
  defaultVatRate: number;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenders.review.ui.${key}`, vars);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const carets = useRef(new Map<string, number>());

  // The column headings sit (sticky) inside the scrolling area, above the rows: row positions start below them.
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setViewport(element.clientHeight);
      setHeaderHeight(headerRef.current?.offsetHeight ?? 0);
    });
    observer.observe(element);
    if (headerRef.current) observer.observe(headerRef.current);
    return () => observer.disconnect();
  }, [compact]);

  // Client report 28 Dec 2026: the introductory paragraphs are folded into one line (not while showing only the alerts).
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = useCallback(
    (id: string) =>
      setOpenGroups((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    []
  );
  const entriesOf = useCallback(
    (list: readonly EditorRow[]): Array<NoteEntry<EditorRow>> =>
      issuesOnly
        ? list.filter((row) => !row.hidden && ((row.issues.length > 0 && !row.verified) || missingRowIds.has(row.rowId))).map((row) => ({ type: 'row', row }))
        : groupNotes(list).flatMap((entry) => (entry.type === 'group' && openGroups.has(entry.group.id) ? [entry, ...entry.group.rows.map((row) => ({ type: 'row' as const, row }))] : [entry])),
    [issuesOnly, missingRowIds, openGroups]
  );
  const display = useMemo(() => entriesOf(rows), [entriesOf, rows]);
  const positions = useMemo(() => new Map(rows.map((row, index) => [row.rowId, index])), [rows]);
  const autoNumberOf = useMemo(() => autoNumbers(rows), [rows]);
  // v3 I15: rows are one line high; a row with alerts gets a second line (offsets[i] = top of display row i).
  const heightOf = useCallback(
    (row: EditorRow) => (compact ? reviewCardHeight : reviewRowHeight)(row, missingRowIds.has(row.rowId)),
    [compact, missingRowIds]
  );
  const entryHeight = useCallback((entry: NoteEntry<EditorRow>) => (entry.type === 'group' ? REVIEW_GROUP_HEIGHT : heightOf(entry.row)), [heightOf]);
  const offsets = useMemo(() => {
    const tops = new Array<number>(display.length + 1);
    tops[0] = 0;
    display.forEach((entry, index) => {
      tops[index + 1] = tops[index] + entryHeight(entry);
    });
    return tops;
  }, [display, entryHeight]);
  const totalHeight = offsets[display.length] ?? 0;
  const rowsScrollTop = Math.max(0, scrollTop - headerHeight);
  const firstAt = (top: number) => {
    let low = 0;
    let high = display.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (offsets[middle + 1] <= top) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const start = Math.max(0, firstAt(rowsScrollTop) - OVERSCAN);
  const end = Math.min(display.length, firstAt(rowsScrollTop + viewport) + 1 + OVERSCAN);
  const windowEntries = display.slice(start, end);
  const draggable = editable && !issuesOnly;

  /** Keeps a moved row inside the viewport (so it stays rendered and keeps the focus). */
  const reveal = useCallback(
    (rowId: string, list: EditorRow[]) => {
      const element = scrollRef.current;
      const shown = entriesOf(list);
      const index = shown.findIndex((entry) => entry.type === 'row' && entry.row.rowId === rowId);
      if (!element || index < 0) return;
      let top = 0;
      for (let position = 0; position < index; position += 1) top += entryHeight(shown[position]);
      const height = entryHeight(shown[index]);
      const visibleTop = element.scrollTop;
      const visibleHeight = element.clientHeight - headerHeight;
      if (top < visibleTop) element.scrollTop = top;
      else if (top + height > visibleTop + visibleHeight) element.scrollTop = top + height - visibleHeight;
    },
    [entriesOf, entryHeight, headerHeight]
  );

  const onEdit = useCallback((rowId: string, patch: Partial<EditorRow>, group: string) => onChange(updateRow(rows, rowId, patch), group), [onChange, rows]);

  const onAction = useCallback(
    (rowId: string, action: RowAction) => {
      const current = rows;
      switch (action.type) {
        case 'kind':
          return onChange(setRowKind(current, rowId, action.kind));
        case 'split': {
          const row = current.find((value) => value.rowId === rowId);
          const at = row ? splitPoint(row.description, carets.current.get(rowId)) : null;
          const next = at === null ? null : splitRow(current, rowId, at, newRowId());
          return next ? onChange(next) : undefined;
        }
        case 'merge': {
          const next = mergeWithNext(current, rowId, sessionRowIds);
          return next ? onChange(next) : undefined;
        }
        case 'up':
        case 'down': {
          const next = moveRow(current, rowId, action.type === 'up' ? -1 : 1);
          reveal(rowId, next);
          return onChange(next);
        }
        case 'hide':
          return onChange(updateRow(current, rowId, { hidden: true }));
        case 'restore':
          return onChange(updateRow(current, rowId, { hidden: false, hiddenReason: null }));
        case 'verify':
          return onChange(updateRow(current, rowId, { verified: true }));
        case 'unverify':
          return onChange(updateRow(current, rowId, { verified: false }));
        case 'option':
          return onChange(updateRow(current, rowId, { option: true }));
        case 'unoption':
          return onChange(updateRow(current, rowId, { option: false }));
        case 'remove':
          return onChange(removeRow(current, rowId, sessionRowIds));
        case 'reset':
          return onReset(rowId);
        case 'locate':
          return onLocate(rowId);
      }
    },
    [newRowId, onChange, onLocate, onReset, reveal, rows, sessionRowIds]
  );

  const onCaret = useCallback((rowId: string, caret: number) => carets.current.set(rowId, caret), []);
  const toggleRef = useRef(deletion.toggle);
  useEffect(() => {
    toggleRef.current = deletion.toggle;
  });
  const onToggle = useCallback((rowId: string, on: boolean) => toggleRef.current(rowId, on), []);
  const defaultVat = formatDecimalInput(defaultVatRate, locale, 2);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  function onDragEnd(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    const from = positions.get(String(event.active.id));
    const to = positions.get(String(event.over.id));
    if (from === undefined || to === undefined) return;
    onChange(moveRowTo(rows, from, to));
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="review-rows">
      {/* When the lines pane is narrow, the table keeps readable columns and scrolls sideways instead. */}
      <HorizontalScrollArea
        rootClassName="min-h-0 flex-1"
        className="h-full overflow-auto overscroll-contain"
        contentClassName={compact ? undefined : 'min-w-[850px]'}
        arrowsAt="top"
        labels={{ left: t('scrollLeft'), right: t('scrollRight') }}
        viewportRef={scrollRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        data-testid="review-rows-scroll"
      >
      {/* The grid role sits inside the scroll area: its arrow buttons may not be children of a grid. */}
      <div role="grid" aria-rowcount={display.length + 1} aria-label={t('lines')}>
      {compact ? null : (
        <div ref={headerRef} role="row" aria-rowindex={1} className={cn('sticky top-0 z-10 grid gap-1.5 border-b bg-muted px-1 py-2 text-xs font-semibold whitespace-nowrap text-foreground/80', GRID_COLUMNS)}>
          <span role="columnheader" className="flex justify-center">
            {editable ? (
              <input
                type="checkbox"
                className="size-4 accent-primary"
                aria-label={lineDeletionText(locale, 'selectAll')}
                checked={deletion.selected.size > 0 && rows.every((row) => (row.hidden && !isDeletedRow(row)) || deletion.selected.has(row.rowId))}
                onChange={(event) => deletion.toggleAll(event.target.checked)}
                data-testid="review-select-all"
              />
            ) : null}
          </span>
          <span role="columnheader" aria-hidden />
          <span role="columnheader">{t('colNumber')}</span>
          <span role="columnheader">{t('colDescription')}</span>
          <span role="columnheader">{t('colUnit')}</span>
          <span role="columnheader" className="text-right">
            {t('colQty')}
          </span>
          <span role="columnheader" className="text-right">
            {t('colPrice')}
          </span>
          <span role="columnheader" className="text-right">
            {t('colVat')}
          </span>
          <span role="columnheader" className="text-right">
            {t('colTotal')}
          </span>
          <span role="columnheader" className="sr-only">
            {t('colActions')}
          </span>
        </div>
      )}
      <div className="relative">
        {display.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">{issuesOnly ? t('noIssues') : t('empty')}</p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={onDragEnd}
            accessibility={{
              ...sortableAccessibility(locale, (id) => {
                const index = positions.get(String(id));
                const row = index === undefined ? null : rows[index];
                return row ? `${row.number ? `${row.number} ` : ''}${row.description.slice(0, 60)}` : String(id);
              }),
              // M04/T6: dnd-kit's live region (role=status) and instructions may not be children of role=grid
              // (axe aria-required-children): they are rendered in <body>. The editor only renders client-side.
              container: typeof document === 'undefined' ? undefined : document.body,
            }}
          >
            <SortableContext items={windowEntries.flatMap((entry) => (entry.type === 'row' ? [entry.row.rowId] : []))} strategy={verticalListSortingStrategy}>
              <div style={{ height: totalHeight + 48, position: 'relative' }}>
                {windowEntries.map((entry, offset) => {
                  const displayIndex = start + offset;
                  if (entry.type === 'group') {
                    return (
                      <NoteGroupRow
                        key={`group-${entry.group.id}`}
                        group={entry.group}
                        top={offsets[displayIndex]}
                        open={openGroups.has(entry.group.id)}
                        rowIndex={displayIndex + 2}
                        editable={editable}
                        deletion={deletion}
                        locale={locale}
                        onToggle={toggleGroup}
                      />
                    );
                  }
                  const row = entry.row;
                  const index = positions.get(row.rowId) ?? displayIndex;
                  return (
                    <ReviewRow
                      key={row.rowId}
                      row={row}
                      index={index}
                      top={offsets[displayIndex]}
                      height={heightOf(row)}
                      compact={compact}
                      editable={editable}
                      draggable={draggable}
                      locale={locale}
                      selected={row.rowId === selectedRowId}
                      invalid={invalidRowIds.has(row.rowId)}
                      missingQuantity={missingRowIds.has(row.rowId)}
                      autoNumber={autoNumberOf.get(row.rowId) ?? null}
                      canMerge={canMergeWithNext(rows, row.rowId)}
                      isFirst={index === 0}
                      isLast={index === rows.length - 1}
                      onEdit={onEdit}
                      onAction={onAction}
                      onSelect={onSelect}
                      onCaret={onCaret}
                      checked={deletion.selected.has(row.rowId)}
                      onToggle={onToggle}
                      deletion={row.kind === 'section' ? deletion : null}
                      defaultVat={defaultVat}
                    />
                  );
                })}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
      </div>
      </HorizontalScrollArea>
    </div>
  );
}
