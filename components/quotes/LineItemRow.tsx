'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { Trash2Icon } from 'lucide-react';

import { computeQuoteLine, deriveUnitPriceFromDiscount, lineMentionOf, lineMentionText } from '@/lib/quote-calculations';
import { translate } from '@/lib/i18n/messages';
import { lineCellClass, lineGridClass, lineKind, sectionNumberPatch, type LineCell, type StructuredLineFields } from '@/lib/quotes/structured-editor';
import { formatCentsInput, formatDecimalInput, parseEuroInputToCents, parseQuantityInput } from '@/lib/tenders/review-editor';
import { useLocale } from '@/components/providers/locale-provider';
import { useAdaptiveDropdownPosition } from '@/hooks/use-adaptive-dropdown-position';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { isImageAttachment, Thumbnail } from '@/components/ui/thumbnail';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UNIT_DATALIST_ID } from '@/components/ui/unit-datalist';
import { noAutofill } from '@/lib/no-autofill';

export interface CatalogueItemOption {
  _id: string;
  name: string;
  type: 'product' | 'service';
  priceExcludingTax: number;
  vatRate: number;
  /** Client report 16 Dec 2026: the item's unit, copied onto the line (none → the line keeps its own). */
  unit?: string | null;
  attachmentUrl?: string | null;
  attachmentMimeType?: string | null;
  description?: string | null;
}

export interface QuoteLineItem extends StructuredLineFields {
  productId: string | null;
  productImageUrl?: string | null;
  name: string;
  quantity: number;
  baseUnitPriceExcludingTax: number;
  unitPriceExcludingTax: number;
  discountPercentage: number;
  vatRate: number;
  lineType?: 'catalog' | 'custom' | 'free_text' | 'item';
}

interface LineItemRowProps {
  row: QuoteLineItem;
  index: number;
  products: CatalogueItemOption[];
  onChange: (index: number, patch: Partial<QuoteLineItem>) => void;
  onDelete: (index: number) => void;
  /** M04/F3: show the N° and unit columns (the quote uses the M04 structure). */
  structured?: boolean;
  /** M04/F3: section subtotal / stored subtotal amount in cents excl. VAT; undefined when there is nothing to add up. */
  subtotalCents?: number;
  /** M04/F3: Tab / Shift+Tab on a price cell; returns true when it moved the focus itself. */
  onPriceTab?: (index: number, backwards: boolean) => boolean;
  /**
   * Client report 17 Dec 2026 (B3): the quote's overall discount (%). A line without its own discount shows it, greyed,
   * in the "Remise %" column so every discounted line reads "3,00 %" like the tender. It is applied once, on the total.
   */
  inheritedDiscountPercent?: number;
}


function getEffectiveBaseUnitPrice(row: QuoteLineItem): number {
  const base = row.baseUnitPriceExcludingTax;
  if (Number.isFinite(base) && base > 0) {
    return Math.round(base);
  }

  const unit = Number.isFinite(row.unitPriceExcludingTax) ? row.unitPriceExcludingTax : 0;
  return Math.max(0, Math.round(unit));
}

function isValidQuantity(text: string): boolean {
  const parsed = parseQuantityInput(text);
  return typeof parsed === 'number' && parsed > 0;
}

export default function LineItemRow({ row, index, products, onChange, onDelete, structured = false, subtotalCents, onPriceTab, inheritedDiscountPercent = 0 }: LineItemRowProps) {
  const { locale } = useLocale();
  const t = {
    en: {
      product: 'Product',
      discount: 'Discount %',
      discountAmount: 'Discount HT',
      qty: 'Qty',
      unitPrice: 'Unit price excl. VAT',
      vatRate: 'VAT %',
      totalExclTax: 'Total HT',
      totalInclTax: 'Total TTC',
      removeLine: 'Delete line',
      searchPlaceholder: 'Search product/service',
      noMatches: 'No matches',
      freeTextLabel: 'Free text block',
      freeTextPlaceholder: 'Type a section title, comment, or explanation...',
    },
    fr: {
      product: 'Produit',
      discount: 'Remise %',
      discountAmount: 'Remise HT',
      qty: 'Qt\u00e9',
      unitPrice: 'Prix unitaire HT',
      vatRate: 'TVA %',
      totalExclTax: 'Total HT',
      totalInclTax: 'Total TTC',
      removeLine: 'Supprimer la ligne',
      searchPlaceholder: 'Rechercher un produit/service',
      noMatches: 'Aucun r\u00e9sultat',
      freeTextLabel: 'Bloc de texte libre',
      freeTextPlaceholder: 'Saisissez un titre de section, un commentaire ou une explication...',
    },
  }[locale];

  const isFreeTextRow = row.lineType === 'free_text';
  const isCatalogRow = row.lineType === 'catalog';
  const kind = lineKind(row);
  const lineLabel = row.number?.trim() || String(index + 1);
  const cell = (name: LineCell) => lineCellClass(name, structured);
  const s = (key: string, values?: Record<string, string | number>) => translate(locale, `quoteStructure.editor.${key}`, values);

  const [search, setSearch] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const productFieldRef = useRef<HTMLDivElement | null>(null);
  const dropdown = useAdaptiveDropdownPosition(productFieldRef, {
    open: isOpen,
    preferredMaxHeight: 240,
    gap: 4,
    // The lines table scrolls sideways (LineItemsBuilder): a list placed in it would be cut off.
    strategy: 'fixed',
  });

  const [isEditingDiscount, setIsEditingDiscount] = useState(false);
  const [discountInputDraft, setDiscountInputDraft] = useState('0');
  const [isEditingDiscountAmount, setIsEditingDiscountAmount] = useState(false);
  const [discountAmountInputDraft, setDiscountAmountInputDraft] = useState('0.00');
  const [isEditingUnitPrice, setIsEditingUnitPrice] = useState(false);
  const [unitPriceInputDraft, setUnitPriceInputDraft] = useState('0.00');
  const [isEditingQuantity, setIsEditingQuantity] = useState(false);
  const [quantityInputDraft, setQuantityInputDraft] = useState('');

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) {
      return products;
    }

    return products.filter((item) => item.name.toLowerCase().includes(term));
  }, [products, search]);

  const computed = computeQuoteLine({
    quantity: row.quantity,
    unitPriceExcludingTax: row.unitPriceExcludingTax,
    baseUnitPriceExcludingTax: row.baseUnitPriceExcludingTax,
    discountPercentage: row.discountPercentage,
    vatRate: row.vatRate,
  });

  const lineMention = lineMentionOf({ kind: row.kind, mention: row.mention, unitPriceExcludingTax: row.unitPriceExcludingTax, baseUnitPriceExcludingTax: row.baseUnitPriceExcludingTax });

  const discountInputValue = isEditingDiscount
    ? discountInputDraft
    : formatDecimalInput(Number(computed.discountPercentage.toFixed(2)), locale, 2);
  // B3: no own line discount → show the quote's overall discount, greyed (informative; applied once on the total).
  const showsInheritedDiscount =
    !isEditingDiscount && inheritedDiscountPercent > 0 && computed.discountPercentage === 0 && computed.totalExcludingTax > 0;
  const inheritedDiscountLabel = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(inheritedDiscountPercent);
  const discountAmountInputValue = isEditingDiscountAmount
    ? discountAmountInputDraft
    : formatCentsInput(computed.discountAmountExcludingTax, locale);
  const unitPriceInputValue = isEditingUnitPrice
    ? unitPriceInputDraft
    : formatCentsInput(getEffectiveBaseUnitPrice(row), locale);
  // M04/F3: quantities accept a comma or a dot and up to 3 decimals ("12,5"); legacy integers print unchanged.
  const quantityInputValue = isEditingQuantity ? quantityInputDraft : formatDecimalInput(row.quantity, locale, 3);
  const quantityInvalid = isEditingQuantity && !isValidQuantity(quantityInputDraft);
  const priceInvalid = isEditingUnitPrice && typeof parseEuroInputToCents(unitPriceInputDraft) !== 'number' && unitPriceInputDraft.trim() !== '';

  useEffect(() => {
    function handleOutside(event: PointerEvent) {
      if (!productFieldRef.current) {
        return;
      }

      if (!productFieldRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  function handleProductSelect(product: CatalogueItemOption) {
    onChange(index, {
      lineType: 'catalog',
      productId: product._id,
      productImageUrl: isImageAttachment(product.attachmentUrl, product.attachmentMimeType) ? product.attachmentUrl ?? null : null,
      name: product.name,
      baseUnitPriceExcludingTax: product.priceExcludingTax,
      unitPriceExcludingTax: product.priceExcludingTax,
      discountPercentage: 0,
      vatRate: product.vatRate,
      ...(product.unit?.trim() ? { unit: product.unit.trim() } : {}),
    });
    setSearch(product.name);
    setIsOpen(false);
  }

  function handleDiscountChange(value: string) {
    const base = getEffectiveBaseUnitPrice(row);
    // Accepts "2,5" as well as "2.5" (French decimal comma).
    const discount = Math.min(100, Math.max(0, Number(value.trim().replace(',', '.')) || 0));

    onChange(index, {
      baseUnitPriceExcludingTax: base,
      discountPercentage: discount,
      unitPriceExcludingTax: deriveUnitPriceFromDiscount(base, discount),
    });
  }

  function handleDiscountAmountChange(value: string) {
    const base = getEffectiveBaseUnitPrice(row);
    const qty = Number(row.quantity) > 0 ? Number(row.quantity) : 1;
    const maxDiscountAmount = base * qty;
    // Accepts "12,50" as well as "12.50" (French decimal comma).
    const requested = parseEuroInputToCents(value) ?? 0;
    const clamped = Math.min(maxDiscountAmount, Math.max(0, requested));
    const discountPercent = maxDiscountAmount > 0 ? (clamped / maxDiscountAmount) * 100 : 0;

    onChange(index, {
      baseUnitPriceExcludingTax: base,
      discountPercentage: discountPercent,
      unitPriceExcludingTax: deriveUnitPriceFromDiscount(base, discountPercent),
    });
  }

  function handleUnitPriceChange(value: string) {
    const parsed = parseEuroInputToCents(value);
    if (parsed === undefined) {
      return;
    }
    const normalizedBasePrice = Math.max(0, parsed ?? 0);
    const currentDiscount = Math.min(100, Math.max(0, Number(row.discountPercentage) || 0));

    onChange(index, {
      // Keep the current discount when base price changes, and recompute negotiated unit price.
      baseUnitPriceExcludingTax: normalizedBasePrice,
      unitPriceExcludingTax: deriveUnitPriceFromDiscount(normalizedBasePrice, currentDiscount),
      discountPercentage: currentDiscount,
    });
  }

  if (kind === 'section' || kind === 'subtotal') {
    const isSection = kind === 'section';
    return (
      <div
        data-testid={`quote-line-${index}`}
        data-kind={kind}
        className="rounded-xl border border-border/70 bg-secondary/40 p-3 md:p-3.5"
        style={isSection ? { marginLeft: `${Math.min(6, row.level ?? 0) * 12}px` } : undefined}
      >
        <div className="grid grid-cols-[1fr_auto] items-center gap-2 md:grid-cols-[0.6fr_4fr_1.4fr_auto]">
          {isSection ? (
            <>
              <Input
                data-testid="quote-line-number"
                aria-label={s('numberLabel', { line: index + 1 })}
                value={row.number ?? ''}
                maxLength={40}
                placeholder={s('number')}
                className="col-span-2 font-semibold md:col-span-1"
                onChange={(event) => onChange(index, sectionNumberPatch(event.target.value))}
              />
              <Input
                data-testid="quote-line-name"
                aria-label={s('sectionLabel', { line: lineLabel })}
                value={row.name}
                maxLength={4000}
                placeholder={s('sectionPlaceholder')}
                className="font-semibold"
                onChange={(event) => onChange(index, { name: event.target.value, productId: null, productImageUrl: null })}
              />
            </>
          ) : (
            <p className="font-medium italic md:col-span-2">
              {row.name?.trim() || translate(locale, row.number ? 'quoteStructure.subtotalOf' : 'quoteStructure.subtotal', { number: row.number ?? '' })}
            </p>
          )}
          {/* Client report 16 Dec 2026: no "0,00 €" on a section that has no article yet. */}
          <div className="col-span-2 flex items-center justify-between gap-2 md:col-span-1 md:justify-end" data-testid={`quote-line-subtotal-${index}`}>
            {subtotalCents === undefined ? null : (
              <>
                <span className="text-xs text-muted-foreground md:sr-only">{s('sectionSubtotal')}</span>
                <PriceDisplay cents={subtotalCents} className="whitespace-nowrap text-sm font-semibold" />
              </>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={s('removeLine', { line: lineLabel })}
            className="col-span-2 h-9 w-full shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive md:col-span-1 md:w-9"
            onClick={() => onDelete(index)}
          >
            <Trash2Icon className="size-4" />
            <span className="ml-1.5 md:hidden">{t.removeLine}</span>
          </Button>
        </div>
      </div>
    );
  }

  if (kind === 'note') {
    return (
      <div data-testid={`quote-line-${index}`} data-kind={kind} className="rounded-xl border border-dashed border-border/70 bg-background p-3 md:p-3.5">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_auto] md:items-start">
          <textarea
            data-testid="quote-line-name"
            aria-label={s('noteLabel', { line: lineLabel })}
            className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm italic outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            placeholder={s('notePlaceholder')}
            maxLength={4000}
            value={row.name}
            onChange={(event) => onChange(index, { name: event.target.value, productId: null, productImageUrl: null })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={s('removeLine', { line: lineLabel })}
            className="h-9 w-full shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive md:w-9"
            onClick={() => onDelete(index)}
          >
            <Trash2Icon className="size-4" />
            <span className="ml-1.5 md:hidden">{t.removeLine}</span>
          </Button>
        </div>
      </div>
    );
  }

  if (isFreeTextRow) {
    return (
      <div className="rounded-xl border border-border/70 bg-linear-to-b from-background to-secondary/25 p-3 md:p-3.5">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_auto] md:items-start">
          <div>
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t.freeTextLabel}</p>
            <textarea
              className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              placeholder={t.freeTextPlaceholder}
              value={row.name}
              onChange={(event) => onChange(index, { name: event.target.value, productId: null, productImageUrl: null, lineType: 'free_text' })}
            />
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-full shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive md:w-9"
            onClick={() => onDelete(index)}
          >
            <Trash2Icon className="size-4" />
            <span className="ml-1.5 md:hidden">{t.removeLine}</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid={structured ? `quote-line-${index}` : undefined} data-kind={structured ? kind : undefined} className="rounded-xl border border-border/70 bg-linear-to-b from-background to-secondary/25 p-3 md:p-3.5">
      <div className={`grid grid-cols-3 items-center gap-x-2 gap-y-2 ${lineGridClass(structured)} md:gap-2`}>
        {structured ? (
          <div className={cell('number')}>
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden" aria-hidden="true">{s('number')}</p>
            <Input
              data-testid="quote-line-number"
              aria-label={s('numberLabel', { line: index + 1 })}
              value={row.number ?? ''}
              maxLength={40}
              onChange={(event) => onChange(index, { number: event.target.value.trim() === '' ? null : event.target.value })}
            />
          </div>
        ) : null}
        {/* Product — full width on mobile (2 of 3 columns next to the N° in a structured quote) */}
        <div ref={productFieldRef} className={`relative ${structured ? 'col-span-2' : 'col-span-3'} ${cell('product')}`}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.product}</p>
          <div className="relative">
            {row.productImageUrl ? (
              <Thumbnail
                src={row.productImageUrl}
                alt={row.name || t.product}
                knownImage
                className="absolute left-2 top-1/2 z-10 size-5 -translate-y-1/2 rounded"
              />
            ) : null}
            <Input
              data-testid="quote-line-name"
              value={search || row.name}
              onFocus={() => setIsOpen(isCatalogRow)}
              onChange={(event) => {
                const next = event.target.value;
                setSearch(next);
                if (isCatalogRow) {
                  onChange(index, { name: next, productId: null, productImageUrl: null, lineType: 'catalog' });
                  setIsOpen(true);
                  return;
                }

                onChange(index, { name: next, productId: null, productImageUrl: null, lineType: 'custom' });
              }}
              placeholder={t.searchPlaceholder}
              {...noAutofill(`line-${index}`)}
              className={`${row.productImageUrl ? 'pl-9' : ''} ${row.productId ? 'border-emerald-500/50 ring-1 ring-emerald-500/20' : ''}`}
            />
          </div>
          {isCatalogRow && isOpen ? (
            <div
              className="absolute inset-x-0 z-50 flex flex-col overflow-hidden rounded-md border border-border bg-background p-1 shadow-lg"
              style={dropdown.style}
            >
              <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
                {filtered.length === 0 ? (
                  <p className="px-2 py-1 text-xs text-muted-foreground">{t.noMatches}</p>
                ) : (
                  filtered.slice(0, 8).map((product) => (
                    <button
                      key={product._id}
                      type="button"
                      className="w-full rounded px-2 py-1 text-left text-sm hover:bg-muted"
                      onMouseDown={(event) => {
                        event.preventDefault();
                      }}
                      onClick={() => handleProductSelect(product)}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Thumbnail
                          src={product.attachmentUrl}
                          mimeType={product.attachmentMimeType}
                          alt={product.name}
                          className="size-6 rounded"
                        />
                        <span className="font-medium">{product.name}</span>
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </div>

        {/* Test report C6: the unit on every line, structured or not. */}
        <div className={cell('unit')}>
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden" aria-hidden="true">{s('unit')}</p>
            <Input
              data-testid="quote-line-unit"
              aria-label={s('unitLabel', { line: lineLabel })}
              value={row.unit ?? ''}
              maxLength={20}
              list={UNIT_DATALIST_ID}
              onChange={(event) => onChange(index, { unit: event.target.value.trim() === '' ? null : event.target.value })}
            />
        </div>

        <div className={cell('quantity')}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.qty}</p>
          <Input
            data-testid="quote-line-qty"
            inputMode="decimal"
            aria-label={`${t.qty} ${lineLabel}`}
            aria-invalid={quantityInvalid || undefined}
            title={quantityInvalid ? s('quantityInvalid') : undefined}
            className={quantityInvalid ? 'border-destructive' : undefined}
            value={quantityInputValue}
            onFocus={() => {
              setIsEditingQuantity(true);
              setQuantityInputDraft(quantityInputValue);
            }}
            onChange={(event) => {
              const next = event.target.value;
              setIsEditingQuantity(true);
              setQuantityInputDraft(next);
              const parsed = parseQuantityInput(next);
              if (typeof parsed === 'number' && parsed > 0) {
                onChange(index, { quantity: parsed });
              }
            }}
            onBlur={() => setIsEditingQuantity(false)}
          />
        </div>

        <div data-testid={`quote-line-price-${index}`} className={cell('unitPrice')}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.unitPrice}</p>
          <Input
            data-testid="quote-line-unit-price"
            data-price-index={index}
            inputMode="decimal"
            aria-label={`${t.unitPrice} ${lineLabel}`}
            aria-invalid={priceInvalid || undefined}
            title={priceInvalid ? s('priceInvalid') : undefined}
            className={`text-right ${priceInvalid ? 'border-destructive' : ''}`}
            value={unitPriceInputValue}
            onFocus={(event) => {
              setIsEditingUnitPrice(true);
              setUnitPriceInputDraft(unitPriceInputValue);
              if (structured) event.currentTarget.select();
            }}
            onChange={(event) => {
              setIsEditingUnitPrice(true);
              setUnitPriceInputDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || !onPriceTab) return;
              if (onPriceTab(index, event.shiftKey)) event.preventDefault();
            }}
            onBlur={() => {
              setIsEditingUnitPrice(false);
              handleUnitPriceChange(unitPriceInputDraft);
            }}
          />
        </div>

        <div className={cell('discountPercent')}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.discount}</p>
          <Input
            data-testid="quote-line-discount-pct"
            aria-label={`${t.discount} ${lineLabel}`}
            inputMode="decimal"
            className={`text-right ${showsInheritedDiscount ? 'italic text-muted-foreground' : ''}`}
            title={showsInheritedDiscount ? (locale === 'fr' ? 'Remise globale du devis' : 'Overall quote discount') : undefined}
            data-inherited-discount={showsInheritedDiscount ? 'true' : undefined}
            value={showsInheritedDiscount ? inheritedDiscountLabel : discountInputValue}
            onFocus={() => {
              setIsEditingDiscount(true);
              setDiscountInputDraft(discountInputValue);
            }}
            onChange={(event) => setDiscountInputDraft(event.target.value)}
            onBlur={() => {
              setIsEditingDiscount(false);
              handleDiscountChange(discountInputDraft);
            }}
          />
        </div>

        <div className={cell('discountAmount')}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.discountAmount}</p>
          <Input
            aria-label={`${t.discountAmount} ${lineLabel}`}
            inputMode="decimal"
            className={`text-right ${computed.discountAmountExcludingTax > 0 ? 'text-destructive' : ''}`}
            value={discountAmountInputValue}
            onFocus={() => {
              setIsEditingDiscountAmount(true);
              setDiscountAmountInputDraft(discountAmountInputValue);
            }}
            onChange={(event) => setDiscountAmountInputDraft(event.target.value)}
            onBlur={() => {
              setIsEditingDiscountAmount(false);
              handleDiscountAmountChange(discountAmountInputDraft);
            }}
          />
        </div>

        <div className={cell('vat')}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.vatRate}</p>
          <Input
            data-testid="quote-line-vat"
            aria-label={`${t.vatRate} ${lineLabel}`}
            type="number"
            min={0}
            max={100}
            step="0.1"
            className="text-right"
            value={row.vatRate}
            onChange={(event) => onChange(index, { vatRate: Number(event.target.value) || 0 })}
          />
        </div>

        <div className={cell('totalExclTax')}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.totalExclTax}</p>
          <div className="flex h-9 items-center justify-end">
            {/* Client report 18 Dec 2026 B3: a « PM » / « Inclus » article shows that word until a price is typed. */}
            {lineMention ? (
              <span className="whitespace-nowrap rounded-md border border-border/70 bg-secondary/40 px-2 py-0.5 text-xs font-semibold" data-testid="quote-line-mention">{lineMentionText(lineMention, locale)}</span>
            ) : (
              <PriceDisplay cents={computed.totalExcludingTax} className="whitespace-nowrap text-sm font-semibold" />
            )}
          </div>
        </div>

        <div className={cell('totalInclTax')}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">{t.totalInclTax}</p>
          <div className="flex h-9 items-center justify-end">
            <PriceDisplay cents={computed.totalIncludingTax} className="whitespace-nowrap text-sm font-semibold" />
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={structured ? s('removeLine', { line: lineLabel }) : undefined}
          className={`col-span-3 h-9 w-full shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive md:w-9 md:justify-self-end ${cell('remove')}`}
          onClick={() => onDelete(index)}
        >
          <Trash2Icon className="size-4" />
          <span className="ml-1.5 md:hidden">{t.removeLine}</span>
        </Button>
      </div>
    </div>
  );
}
