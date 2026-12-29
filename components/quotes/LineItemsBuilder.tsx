'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { BoxesIcon, HeadingIcon, PackageIcon, PencilLineIcon, PlusIcon, SearchIcon, StickyNoteIcon, TagsIcon, WrenchIcon, XIcon } from 'lucide-react';

import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import CatalogueMatchDialog from '@/components/quotes/CatalogueMatchDialog';
import LineItemRow, { type CatalogueItemOption, type QuoteLineItem } from '@/components/quotes/LineItemRow';
import { LINE_CONTROLS_OFFSET, SortableLine, type InsertKind } from '@/components/quotes/SortableLine';
import { RequiredMark } from '@/components/ui/required-mark';
import { translate } from '@/lib/i18n/messages';
import { isStructuredLineList } from '@/lib/quote-calculations';
import {
  lineCellClass,
  lineGridClass,
  lineLevels,
  type LineCell,
  adjacentPriceIndex,
  applyOrder,
  dragOrder,
  editorSubtotals,
  hasPriceCell,
  insertAt,
  movedBlock,
  newNoteLine,
  newSectionLine,
  stepOrder,
} from '@/lib/quotes/structured-editor';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { HorizontalScrollArea } from '@/components/ui/horizontal-scroll-area';
import { UnitDatalist } from '@/components/ui/unit-datalist';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { useDebounced } from '@/hooks/useDebounced';
import { matchesSearch } from '@/lib/contacts/record-options';
import { noAutofill } from '@/lib/no-autofill';

interface CatalogueApiResponse {
  success: boolean;
  message?: string;
  data?: CatalogueItemOption[];
}

interface LineItemsBuilderProps {
  lineItems: QuoteLineItem[];
  onChange: (items: QuoteLineItem[]) => void;
  mode?: 'quote' | 'invoice';
  /** M02/F5: VAT rate for new blank lines (company default on new documents). Default 17. */
  defaultVatRate?: number;
  /** After a refused save: the lines without a designation are shown in red. */
  highlightMissing?: boolean;
}

const EMPTY_ROW: QuoteLineItem = {
  productId: null,
  productImageUrl: null,
  name: '',
  quantity: 1,
  baseUnitPriceExcludingTax: 0,
  unitPriceExcludingTax: 0,
  discountPercentage: 0,
  vatRate: 17,
  lineType: 'custom',
};

/** « Ligne personnalisée » first: the request of the client report 27 Dec 2026. */
const INSERT_KINDS: Record<'quote' | 'invoice', readonly InsertKind[]> = {
  quote: ['custom', 'product', 'section', 'note'],
  invoice: ['custom', 'product', 'free_text'],
};

/** A stable key per line: the lines have no id of their own, and an index would follow the place, not the line. */
type LineKeys = { next: number; keys: string[] };

function keysFor(length: number, current: LineKeys = { next: 0, keys: [] }): LineKeys {
  const keys = current.keys.slice(0, length);
  let next = current.next;
  while (keys.length < length) keys.push(`line-${next++}`);
  return { next, keys };
}

const RIGHT_ALIGNED_CELLS = new Set<LineCell>(['unitPrice', 'discountPercent', 'discountAmount', 'vat', 'totalExclTax', 'totalInclTax']);

export default function LineItemsBuilder({ lineItems, onChange, mode = 'quote', defaultVatRate, highlightMissing = false }: LineItemsBuilderProps) {
  const { locale } = useLocale();
  const t = {
    en: {
      loadError: 'Failed to load products/services',
      product: 'Designation',
      typeProduct: 'Product',
      typeService: 'Service',
      discount: 'Discount %',
      discountAmount: 'Discount HT',
      qty: 'Qty',
      unitPrice: 'Unit HT',
      vat: 'VAT %',
      totalExclTax: 'Total HT',
      totalInclTax: 'Total TTC',
      scrollLeft: 'Show previous columns',
      scrollRight: 'Show more columns',
      noItemsTitle: 'No items yet',
      noItemsSubtitle: 'Add a custom line, or a product / service from the catalogue.',
      addProductService: 'Add product / service',
      addFreeTextLine: 'Add free text',
      addCustomLine: 'Custom line',
      pickerTitle: 'Add product / service',
      pickerSearch: 'Search...',
      pickerEmpty: 'No products found',
      pickerAddBlank: 'Custom line',
      pickerClose: 'Close',
    },
    fr: {
      loadError: 'Impossible de charger les produits/services',
      product: 'Désignation',
      typeProduct: 'Produit',
      typeService: 'Service',
      discount: 'Remise %',
      discountAmount: 'Remise HT',
      qty: 'Qt\u00e9',
      unitPrice: 'Unit. HT',
      vat: 'TVA %',
      totalExclTax: 'Total HT',
      totalInclTax: 'Total TTC',
      scrollLeft: 'Afficher les colonnes précédentes',
      scrollRight: 'Afficher plus de colonnes',
      noItemsTitle: 'Aucune ligne',
      noItemsSubtitle: 'Ajoutez une ligne personnalisée, ou un produit / service du catalogue.',
      addProductService: 'Ajouter un produit / service',
      addFreeTextLine: 'Ajouter un texte libre',
      addCustomLine: 'Ligne personnalisée',
      pickerTitle: 'Ajouter un produit / service',
      pickerSearch: 'Rechercher...',
      pickerEmpty: 'Aucun produit trouv\u00e9',
      pickerAddBlank: 'Ligne personnalis\u00e9e',
      pickerClose: 'Fermer',
    },
  }[locale];

  const [products, setProducts] = useState<CatalogueItemOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const linesRef = useRef<HTMLDivElement | null>(null);
  const s = (key: string) => translate(locale, `quoteStructure.${key}`);
  const headerLabel = (name: LineCell): string =>
    ({
      number: s('editor.number'),
      product: t.product,
      unit: s('editor.unit'),
      quantity: t.qty,
      unitPrice: t.unitPrice,
      discountPercent: t.discount,
      discountAmount: t.discountAmount,
      vat: t.vat,
      totalExclTax: t.totalExclTax,
      totalInclTax: t.totalInclTax,
      remove: '',
    })[name];

  // M04/F3 (M04-D32): number/unit columns, subtotals and price-to-price Tab only for structured quotes.
  const structured = useMemo(() => isStructuredLineList(lineItems), [lineItems]);
  const subtotals = useMemo(() => (structured ? editorSubtotals(lineItems) : new Map<number, number>()), [lineItems, structured]);
  const hasItems = useMemo(() => lineItems.some((line) => hasPriceCell(line)), [lineItems]);

  const focusPrice = useCallback(
    (index: number, backwards: boolean): boolean => {
      const target = adjacentPriceIndex(lineItems, index, backwards ? -1 : 1);
      if (target === null) return false;
      const input = linesRef.current?.querySelector<HTMLInputElement>(`[data-price-index="${target}"]`);
      if (!input) return false;
      input.focus();
      return true;
    },
    [lineItems]
  );

  const [lineKeys, setLineKeys] = useState<LineKeys>(() => keysFor(lineItems.length));
  // Lines loaded or replaced by the parent (a quote opened in edit mode): one key per line again.
  if (lineKeys.keys.length !== lineItems.length) setLineKeys(keysFor(lineItems.length, lineKeys));
  const keys = lineKeys.keys.length === lineItems.length ? lineKeys.keys : keysFor(lineItems.length, lineKeys).keys;

  /** Where the catalogue picker inserts the chosen item. */
  const [pickerAt, setPickerAt] = useState<number | null>(null);
  /** The new line whose designation takes the focus once it is on screen. */
  const focusLineRef = useRef<number | null>(null);
  const menuChoiceRef = useRef<{ focusLine: number | null } | null>(null);

  function focusLine(index: number) {
    const field = linesRef.current?.querySelector<HTMLElement>(`[data-line-row="${index}"] [data-line-name]`);
    field?.focus();
    field?.scrollIntoView({ block: 'nearest' });
  }

  useEffect(() => {
    if (focusLineRef.current === null) return;
    focusLine(focusLineRef.current);
    focusLineRef.current = null;
  }, [lineItems]);

  function insertRow(row: QuoteLineItem, at: number, focus: boolean) {
    if (focus) focusLineRef.current = at;
    setLineKeys({ next: lineKeys.next + 1, keys: insertAt(keys, at, `line-${lineKeys.next}`) });
    onChange(insertAt(lineItems, at, row));
  }

  function openPicker(at: number) {
    setPickerAt(at);
    setPickerOpen(true);
  }

  function closePicker() {
    setPickerOpen(false);
    setPickerSearch('');
    setPickerAt(null);
  }

  /** A new line of the given kind before the position `at` (the end by default). */
  function insertLine(kind: InsertKind, at: number = lineItems.length) {
    if (kind === 'product') {
      openPicker(at);
      return;
    }
    const row: QuoteLineItem =
      kind === 'section'
        ? newSectionLine()
        : kind === 'note'
          ? newNoteLine()
          : kind === 'free_text'
            ? { ...EMPTY_ROW, lineType: 'free_text', vatRate: 0 }
            : { ...EMPTY_ROW, lineType: 'custom', vatRate: defaultVatRate ?? EMPTY_ROW.vatRate };
    insertRow(row, at, true);
  }

  function reorder(order: number[] | null) {
    if (!order) return;
    setLineKeys({ next: lineKeys.next, keys: applyOrder(keys, order) });
    onChange(applyOrder(lineItems, order));
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const dndId = useId();
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const draggedIndex = draggedKey === null ? -1 : keys.indexOf(draggedKey);
  const draggedBlock = draggedIndex === -1 ? null : movedBlock(lineItems, draggedIndex);
  const lineLabelOf = (index: number) => lineItems[index]?.number?.trim() || String(index + 1);

  function handleDragEnd(event: DragEndEvent) {
    setDraggedKey(null);
    if (!event.over) return;
    reorder(dragOrder(lineItems, keys.indexOf(String(event.active.id)), keys.indexOf(String(event.over.id))));
  }

  // Client report 28 Dec 2026 UX-24: searched among the whole catalogue, not among its first 100 items.
  const productSearch = useDebounced(pickerSearch.trim());
  const productRequest = useRef(0);
  const loadProducts = useCallback(async () => {
    const request = ++productRequest.current;
    setError(null);
    try {
      const response = await fetch(`/api/catalogue?page=1&limit=100&sortBy=name&sortOrder=asc${productSearch ? `&search=${encodeURIComponent(productSearch)}` : ''}`, { cache: 'no-store' });
      const payload = (await response.json()) as CatalogueApiResponse;
      if (!response.ok || !payload.success) {
        throw new Error(localizeServerMessage(payload.message || t.loadError));
      }

      // What a search finds is added: the lines of the quote read their item in this list too.
      const found = payload.data ?? [];
      setProducts((current) => [...found, ...current.filter((item) => !found.some((entry) => entry._id === item._id))]);
    } catch (fetchError) {
      if (request !== productRequest.current) return;
      setError(fetchError instanceof Error ? fetchError.message : t.loadError);
    }
  }, [productSearch, t.loadError]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const updateRow = useCallback(
    (index: number, patch: Partial<QuoteLineItem>) => {
      onChange(lineItems.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
    },
    [lineItems, onChange]
  );

  function removeRow(index: number) {
    setLineKeys({ next: lineKeys.next, keys: keys.filter((_, idx) => idx !== index) });
    onChange(lineItems.filter((_, idx) => idx !== index));
  }

  function addProductRow(product: CatalogueItemOption) {
    const newRow: QuoteLineItem = {
      lineType: 'catalog',
      productId: product._id,
      productImageUrl:
        product.attachmentUrl && /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(product.attachmentUrl)
          ? product.attachmentUrl
          : null,
      name: product.name,
      quantity: 1,
      baseUnitPriceExcludingTax: product.priceExcludingTax,
      unitPriceExcludingTax: product.priceExcludingTax,
      discountPercentage: 0,
      vatRate: product.vatRate,
      // Client report 16 Dec 2026: the line takes the catalogue item's unit.
      unit: product.unit?.trim() || null,
    };
    insertRow(newRow, pickerAt ?? lineItems.length, false);
    closePicker();
  }

  const filteredProducts = useMemo(() => {
    const found = pickerSearch.trim() ? products.filter((product) => matchesSearch(pickerSearch, product.name, product.description)) : products;
    return [...found].sort((a, b) => a.name.localeCompare(b.name));
  }, [products, pickerSearch]);

  return (
    <>
      {/* ── Product picker modal ─────────────────────────────── */}
      {pickerOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/40"
            onClick={closePicker}
          />
          {/* Panel — always centred, capped to available visual viewport */}
          <div
            className="relative z-10 flex w-full max-w-md flex-col rounded-2xl border border-border bg-background shadow-xl"
            style={{ maxHeight: 'min(calc(var(--app-viewport-height, 100dvh) - 32px), 560px)' }}
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-border/70 px-4 py-3">
              <h3 className="font-heading text-base font-semibold">{t.pickerTitle}</h3>
              <button
                type="button"
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                onClick={closePicker}
                aria-label={t.pickerClose}
              >
                <XIcon className="size-4" />
              </button>
            </div>

            {/* Search — stays pinned below header, always visible */}
            <div className="relative shrink-0 px-4 py-2.5">
              <SearchIcon className="pointer-events-none absolute left-7 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder={t.pickerSearch}
                {...noAutofill('catalogue')}
                className="pl-9"
              />
            </div>

            {/* Product list — scrollable middle section */}
            <div className="relative min-h-0 flex-1 overflow-y-auto px-4 pb-2">
              {error ? <ErrorMessage message={error} /> : null}
              {filteredProducts.length === 0 && !error ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{t.pickerEmpty}</p>
              ) : (
                <div className="space-y-1">
                  {filteredProducts.map((product) => (
                    <button
                      key={product._id}
                      type="button"
                      className="flex w-full items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 text-left hover:border-border hover:bg-muted/60 active:bg-muted"
                      onClick={() => addProductRow(product)}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
                        {product.type === 'product' ? <PackageIcon className="size-4" /> : <WrenchIcon className="size-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{product.name}</p>
                        <p className="text-xs text-muted-foreground">{product.type === 'product' ? t.typeProduct : t.typeService}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Footer: add blank — always visible, pinned above keyboard */}
            {mode === 'quote' ? (
              <div className="shrink-0 border-t border-border/70 px-4 py-3">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    const at = pickerAt ?? lineItems.length;
                    closePicker();
                    insertLine('custom', at);
                  }}
                >
                  <PencilLineIcon className="size-4" />
                  {t.pickerAddBlank}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <section className="space-y-3">
        {/* v3 I23: unit suggestions (forfait, m², ml…) for every line's unit field. */}
        <UnitDatalist locale={locale === 'fr' ? 'fr' : 'en'} />
        {error && !pickerOpen ? <ErrorMessage message={error} /> : null}

        {/* Test report C7: from md up each line is a two-level grid that fits the page width (no sideways scroll,
            Total TTC always visible), on one row from xl (client report 17 Dec 2026, R3). The header uses the same grid and the same side
            padding as a line (px-2.5 + 1 px border, client report 16 Dec 2026), so each label sits over its cell. The
            narrower gaps leave room for the order controls at 1280 px. */}
        <HorizontalScrollArea
          arrowsAt="top"
          labels={{ left: t.scrollLeft, right: t.scrollRight }}
          className="overflow-x-visible md:overflow-x-auto md:pb-1"
          contentClassName="space-y-3"
        >
        {/* The same left offset as the lines, whose order controls sit there. */}
        <div className={LINE_CONTROLS_OFFSET}>
        <div
          className={`hidden items-center gap-x-2 gap-y-1 rounded-md border border-dashed border-border/70 bg-secondary/30 px-2.5 xl:gap-x-1.5 py-1.5 text-xs font-semibold uppercase text-muted-foreground md:grid ${lineGridClass(structured)}`}
          data-testid="quote-lines-header"
        >
          {lineLevels(structured).flat().map((name) => (
            <span key={name} title={headerLabel(name) || undefined} className={`truncate ${lineCellClass(name, structured)} ${RIGHT_ALIGNED_CELLS.has(name) ? 'text-right' : ''}`}>
              {headerLabel(name)}
              {name === 'product' ? <RequiredMark /> : null}
            </span>
          ))}
        </div>
        </div>

        {lineItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/80 bg-linear-to-b from-background to-secondary/20 px-4 py-6 text-sm text-muted-foreground">
            <div className="flex items-center gap-2 text-foreground/90">
              <BoxesIcon className="size-4" />
              <span className="font-medium">{t.noItemsTitle}</span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{t.noItemsSubtitle}</p>
          </div>
        ) : (
          <DndContext
            id={dndId}
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragStart={(event) => setDraggedKey(String(event.active.id))}
            onDragCancel={() => setDraggedKey(null)}
            onDragEnd={handleDragEnd}
            accessibility={sortableAccessibility(locale, (id) => translate(locale, 'quoteStructure.editor.lineName', { line: lineLabelOf(keys.indexOf(String(id))) }))}
          >
            <SortableContext items={keys} strategy={verticalListSortingStrategy}>
              <div ref={linesRef} className="space-y-3 pb-3">
                {lineItems.map((row, index) => (
                  <SortableLine
                    key={keys[index]}
                    id={keys[index]}
                    index={index}
                    lineLabel={lineLabelOf(index)}
                    locale={locale}
                    canMoveUp={stepOrder(lineItems, index, -1) !== null}
                    canMoveDown={stepOrder(lineItems, index, 1) !== null}
                    moving={draggedBlock !== null && index >= draggedBlock[0] && index < draggedBlock[1]}
                    insertKinds={INSERT_KINDS[mode]}
                    onMove={(at, delta) => reorder(stepOrder(lineItems, at, delta))}
                    onInsert={(kind, at) => {
                      menuChoiceRef.current = { focusLine: kind === 'product' ? null : at };
                      insertLine(kind, at);
                    }}
                    onMenuClosed={() => {
                      const choice = menuChoiceRef.current;
                      menuChoiceRef.current = null;
                      if (!choice) return false;
                      if (choice.focusLine !== null) focusLine(choice.focusLine);
                      return true;
                    }}
                  >
                    <LineItemRow
                      index={index}
                      row={row}
                      products={products}
                      onChange={updateRow}
                      onDelete={removeRow}
                      structured={structured}
                      subtotalCents={subtotals.get(index)}
                      onPriceTab={structured ? focusPrice : undefined}
                      highlightMissing={highlightMissing}
                    />
                  </SortableLine>
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
        </HorizontalScrollArea>

        {/* Client report 27 Dec 2026: « Ligne personnalisée » is one click away, on quotes as on invoices. */}
        <div className="grid grid-cols-1 gap-2 pt-1 sm:flex sm:flex-wrap md:pt-0">
          <Button type="button" data-testid="line-add-custom" className="h-10 w-full gap-2 text-sm font-semibold sm:w-auto" onClick={() => insertLine('custom')}>
            <PencilLineIcon className="size-4" />
            {t.addCustomLine}
          </Button>
          <Button type="button" variant="outline" data-testid="line-add-product" className="h-10 w-full gap-2 border-primary/40 text-sm font-semibold text-primary hover:bg-primary/10 hover:text-primary sm:w-auto" onClick={() => openPicker(lineItems.length)}>
            <PlusIcon className="size-4" />
            {t.addProductService}
          </Button>
          {mode === 'invoice' ? (
            <Button type="button" variant="outline" data-testid="line-add-free-text" className="h-10 w-full gap-2 sm:w-auto" onClick={() => insertLine('free_text')}>
              <PlusIcon className="size-4" />
              {t.addFreeTextLine}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" data-testid="quote-add-section" className="h-10 w-full gap-2 sm:w-auto" onClick={() => insertLine('section')}>
                <HeadingIcon className="size-4" />
                {s('editor.addSection')}
              </Button>
              <Button type="button" variant="outline" data-testid="quote-add-note" className="h-10 w-full gap-2 sm:w-auto" onClick={() => insertLine('note')}>
                <StickyNoteIcon className="size-4" />
                {s('editor.addNote')}
              </Button>
              {hasItems ? (
                <Button type="button" variant="outline" data-testid="quote-apply-catalogue" className="h-10 w-full gap-2 sm:w-auto" onClick={() => setCatalogueOpen(true)}>
                  <TagsIcon className="size-4" />
                  {s('catalogue.open')}
                </Button>
              ) : null}
            </>
          )}
        </div>
        {structured ? <p className="text-xs text-muted-foreground">{s('editor.tabHint')}</p> : null}
      </section>

      {catalogueOpen ? (
        <CatalogueMatchDialog
          lineItems={lineItems}
          onClose={() => setCatalogueOpen(false)}
          onApply={(next) => {
            onChange(next);
            setCatalogueOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
